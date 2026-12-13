#!/usr/bin/env python3
"""
Automated PPAP Excel Document Extraction Module (100% Local — No External AI APIs)

Recursively scans a local root folder for .xlsx / .xlsm workbooks, identifies
worksheets by name AND cell content, categorizes them into standard PPAP categories,
extracts each worksheet into its own standalone Excel file preserving formatting,
merged cells, column widths, formulas, and embedded images, and generates a full
extraction manifest (JSON, CSV) and Markdown report.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import warnings
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

SKIP_DIRS = {"extracted_ppap", "outputs", "node_modules", ".venv", ".git", "dist", "__pycache__"}

CATEGORIES = [
    "Design Record",
    "Process Flow",
    "PFMEA",
    "Control Plan",
    "MSA",
    "SPC",
    "Inspection Reports",
    "Other",
]


@dataclass
class SheetExtractionRecord:
    source_file: str
    source_rel_path: str
    sheet_name: str
    category: str
    subcategory: str
    output_file: str
    pdf_file: str
    status: str  # extracted | manual_review | error
    row_count: int
    col_count: int
    image_count: int
    merged_count: int
    formula_count: int
    notes: str


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r"[^\w\-. ]+", "_", name.strip())
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._")
    return cleaned or "Sheet"


def pick_folder_dialog() -> Optional[str]:
    """Opens native folder picker on macOS (osascript) or Tkinter fallback."""
    if sys.platform == "darwin":
        try:
            res = subprocess.run(
                [
                    "osascript",
                    "-e",
                    'POSIX path of (choose folder with prompt "Select PPAP Root Folder to Extract")',
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            return res.stdout.strip()
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        folder = filedialog.askdirectory(title="Select PPAP Root Folder")
        root.destroy()
        return folder or None
    except Exception:
        return None


def sample_sheet_text(ws, max_rows: int = 40, max_cols: int = 20) -> str:
    chunks: List[str] = []
    for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row or 1, max_rows), max_col=min(ws.max_column or 1, max_cols), values_only=True):
        for val in row:
            if val is not None:
                s = str(val).strip()
                if s:
                    chunks.append(s)
    return " ".join(chunks[:200]).lower()


def classify_sheet(sheet_name: str, content_sample: str, image_count: int) -> Tuple[str, str, bool]:
    """
    Classifies a worksheet using BOTH its actual name and cell content.
    Returns (category, subcategory, needs_manual_review).
    """
    name = sheet_name.strip().lower()

    # 0. Check PPAP Index FIRST (because INDEX lists "Process Flow Diagram", "Control Plan", etc. in its checklist!)
    if "index" in name or "ppap index" in content_sample:
        return ("Other", "PPAP Index", False)

    # 1. Design Record
    if "design record" in name or "balloon" in name or "drawing" in name:
        return ("Design Record", "Design Record", False)
    if image_count > 0 and len(content_sample.strip()) < 80 and ("design" in name or "drg" in name):
        return ("Design Record", "Design Record", False)

    # 2. Process Flow
    if "process flow" in name or "pfd" in name or "process flow diagram" in content_sample:
        return ("Process Flow", "Process Flow Diagram", False)

    # 3. PFMEA
    if "pfmea" in name or "fmea" in name or "failure mode and effects" in content_sample:
        return ("PFMEA", "Process FMEA", False)

    # 4. Control Plan
    if "control plan" in name or name == "cp" or "control plan no" in content_sample:
        return ("Control Plan", "Control Plan", False)

    # 5. MSA
    if "msa" in name or "grr" in name or "gage repeatability" in content_sample or "gauge repeatability" in content_sample:
        return ("MSA", "Gage R&R / MSA", False)

    # 6. SPC
    if "spc" in name or "statistical process control" in content_sample or "cpk=" in content_sample or "initial process" in name:
        return ("SPC", "SPC / Initial Process Study", False)

    # 7. Inspection Reports
    if (
        "dimensional" in name
        or "inspection" in name
        or "pdi" in name
        or "layout" in name
        or "dimensional result" in content_sample
        or "baloon no" in content_sample
    ):
        return ("Inspection Reports", "Dimensional Result / Inspection", False)

    # 8. Known PPAP Supporting Docs -> Other (no review needed unless unknown)
    if "index" in name or "ppap index" in content_sample:
        return ("Other", "PPAP Index", False)
    if "psw" in name or "part submission warrant" in content_sample:
        return ("Other", "PSW", False)
    if "checking aid" in name or "list of checking aids" in content_sample:
        return ("Other", "Checking Aid", False)
    if "lab" in name or "qualified laboratory" in content_sample:
        return ("Other", "Qualified Lab Documents", False)
    if "pack" in name or "packing standard" in content_sample:
        return ("Other", "Packaging Standard", False)
    if "material" in name or "mtc" in name or "test report" in name:
        return ("Other", "Material / Test Report", False)

    # Unknown sheet -> flag for manual review
    return ("Other", "Unknown", True)


def count_formulas(ws) -> int:
    cnt = 0
    for row in ws.iter_rows(values_only=True):
        for val in row:
            if isinstance(val, str) and val.startswith("="):
                cnt += 1
    return cnt


def convert_to_pdf_libreoffice(xlsx_path: Path, out_dir: Path) -> str:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        return ""
    try:
        subprocess.run(
            [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(out_dir), str(xlsx_path)],
            capture_output=True,
            check=True,
            timeout=60,
        )
        pdf_path = out_dir / (xlsx_path.stem + ".pdf")
        return str(pdf_path) if pdf_path.exists() else ""
    except Exception:
        return ""


def extract_single_sheet_preserve(src_path: Path, target_sheet_name: str, dest_path: Path) -> Tuple[bool, str]:
    """
    Preserves formatting, merged cells, column widths, row heights, formulas,
    print setup, and embedded images by loading a fresh copy of the source workbook
    and removing all worksheets except the target sheet.
    Never modifies the source file.
    """
    try:
        wb = openpyxl.load_workbook(src_path, data_only=False, keep_vba=False)
        for name in list(wb.sheetnames):
            if name != target_sheet_name:
                del wb[name]
        wb.active = 0
        wb.save(dest_path)
        wb.close()
        return (True, "")
    except Exception as exc:
        return (False, str(exc))


def scan_excel_files(root_dir: Path) -> List[Path]:
    found: List[Path] = []
    for dirpath, dirnames, filenames in os.walk(root_dir):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for fn in sorted(filenames):
            if fn.startswith("~$"):
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext in (".xlsx", ".xlsm"):
                found.append(Path(dirpath) / fn)
    return sorted(found)


def run_extraction(input_dir: Path, output_dir: Path, export_pdf: bool = False) -> Dict:
    excel_files = scan_excel_files(input_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    records: List[SheetExtractionRecord] = []
    workbook_summaries: List[Dict] = []

    for src_path in excel_files:
        rel_path = str(src_path.relative_to(input_dir))
        wb_folder_name = sanitize_filename(src_path.stem)
        wb_out_dir = output_dir / wb_folder_name
        wb_out_dir.mkdir(parents=True, exist_ok=True)

        wb_summary = {
            "source_file": src_path.name,
            "source_rel_path": rel_path,
            "output_folder": str(wb_out_dir),
            "sheet_count": 0,
            "extracted": 0,
            "manual_review": 0,
            "errors": 0,
        }

        try:
            inspect_wb = openpyxl.load_workbook(src_path, data_only=False, keep_vba=False)
        except Exception as exc:
            records.append(
                SheetExtractionRecord(
                    source_file=src_path.name,
                    source_rel_path=rel_path,
                    sheet_name="<WORKBOOK_LOAD_ERROR>",
                    category="Other",
                    subcategory="Error",
                    output_file="",
                    pdf_file="",
                    status="error",
                    row_count=0,
                    col_count=0,
                    image_count=0,
                    merged_count=0,
                    formula_count=0,
                    notes=f"Failed to open workbook: {exc}",
                )
            )
            wb_summary["errors"] += 1
            workbook_summaries.append(wb_summary)
            continue

        seen_filenames: Dict[str, int] = {}
        wb_summary["sheet_count"] = len(inspect_wb.sheetnames)

        for sheet_name in inspect_wb.sheetnames:
            ws = inspect_wb[sheet_name]
            img_count = len(getattr(ws, "_images", []))
            merged_count = len(ws.merged_cells.ranges)
            row_count = ws.max_row or 0
            col_count = ws.max_column or 0
            formula_count = count_formulas(ws)
            content_sample = sample_sheet_text(ws)

            category, subcategory, needs_review = classify_sheet(sheet_name, content_sample, img_count)
            cat_slug = sanitize_filename(category)
            sheet_slug = sanitize_filename(sheet_name)
            base_out_name = f"{cat_slug}__{sheet_slug}"

            # Handle duplicate sheet names safely
            count = seen_filenames.get(base_out_name.lower(), 0) + 1
            seen_filenames[base_out_name.lower()] = count
            final_name = f"{base_out_name}_{count}.xlsx" if count > 1 else f"{base_out_name}.xlsx"
            dest_path = wb_out_dir / final_name

            ok, err = extract_single_sheet_preserve(src_path, sheet_name, dest_path)
            pdf_out = ""
            if ok and export_pdf:
                pdf_out = convert_to_pdf_libreoffice(dest_path, wb_out_dir)

            if not ok:
                status = "error"
                notes = f"Extraction error: {err}"
                wb_summary["errors"] += 1
            elif needs_review:
                status = "manual_review"
                notes = "Unknown sheet category — flagged for manual review."
                wb_summary["manual_review"] += 1
            else:
                status = "extracted"
                notes = subcategory
                wb_summary["extracted"] += 1

            records.append(
                SheetExtractionRecord(
                    source_file=src_path.name,
                    source_rel_path=rel_path,
                    sheet_name=sheet_name,
                    category=category,
                    subcategory=subcategory,
                    output_file=str(dest_path.relative_to(output_dir)) if ok else "",
                    pdf_file=str(Path(pdf_out).relative_to(output_dir)) if pdf_out else "",
                    status=status,
                    row_count=row_count,
                    col_count=col_count,
                    image_count=img_count,
                    merged_count=merged_count,
                    formula_count=formula_count,
                    notes=notes,
                )
            )

        inspect_wb.close()
        workbook_summaries.append(wb_summary)

    # Write extraction_manifest.json
    manifest_data = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "input_dir": str(input_dir),
        "output_dir": str(output_dir),
        "total_workbooks": len(excel_files),
        "total_sheets": len(records),
        "extracted_count": sum(1 for r in records if r.status == "extracted"),
        "manual_review_count": sum(1 for r in records if r.status == "manual_review"),
        "error_count": sum(1 for r in records if r.status == "error"),
        "workbooks": workbook_summaries,
        "sheets": [asdict(r) for r in records],
    }
    (output_dir / "extraction_manifest.json").write_text(
        json.dumps(manifest_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # Write extraction_manifest.csv
    csv_path = output_dir / "extraction_manifest.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=[
                "source_file",
                "sheet_name",
                "category",
                "subcategory",
                "output_file",
                "status",
                "row_count",
                "col_count",
                "image_count",
                "merged_count",
                "formula_count",
                "notes",
            ],
        )
        writer.writeheader()
        for r in records:
            row_dict = asdict(r)
            writer.writerow({k: row_dict[k] for k in writer.fieldnames})

    # Write EXTRACTION_REPORT.md
    cat_counts: Dict[str, int] = {c: 0 for c in CATEGORIES}
    for r in records:
        cat_counts[r.category] = cat_counts.get(r.category, 0) + 1

    flagged = [r for r in records if r.status in ("manual_review", "error")]
    md_lines = [
        "# PPAP Excel Document Extraction Report",
        "",
        f"- **Generated At:** `{manifest_data['generated_at']}`",
        f"- **Source Root Folder:** `{input_dir}`",
        f"- **Output Directory:** `{output_dir}`",
        f"- **Workbooks Scanned:** {manifest_data['total_workbooks']}",
        f"- **Total Sheets Extracted:** {manifest_data['extracted_count']} / {manifest_data['total_sheets']}",
        f"- **Flagged for Manual Review:** {manifest_data['manual_review_count']}",
        f"- **Errors:** {manifest_data['error_count']}",
        "",
        "## Category Breakdown",
        "",
        "| Category | Sheets |",
        "|---|---:|",
    ]
    for cat in CATEGORIES:
        md_lines.append(f"| {cat} | {cat_counts.get(cat, 0)} |")

    md_lines += [
        "",
        "## Workbooks Processed",
        "",
        "| Source Workbook | Sheets | Extracted | Review | Errors | Output Folder |",
        "|---|---:|---:|---:|---:|---|",
    ]
    for ws_sum in workbook_summaries:
        md_lines.append(
            f"| `{ws_sum['source_file']}` | {ws_sum['sheet_count']} | {ws_sum['extracted']} | "
            f"{ws_sum['manual_review']} | {ws_sum['errors']} | `{Path(ws_sum['output_folder']).name}/` |"
        )

    if flagged:
        md_lines += [
            "",
            "## Flagged Sheets (Manual Review / Errors)",
            "",
            "| Source Workbook | Sheet Name | Status | Notes |",
            "|---|---|---|---|",
        ]
        for r in flagged:
            md_lines.append(f"| `{r.source_file}` | `{r.sheet_name}` | **{r.status}** | {r.notes} |")

    (output_dir / "EXTRACTION_REPORT.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return manifest_data


def main():
    parser = argparse.ArgumentParser(description="Automated PPAP Excel Document Extraction (Local)")
    parser.add_argument("--input-dir", type=str, help="Root folder containing PPAP Excel files")
    parser.add_argument("--output-dir", type=str, help="Output folder (default: <input-dir>/extracted_ppap)")
    parser.add_argument("--pick-folder", action="store_true", help="Open native OS folder picker")
    parser.add_argument("--pdf", action="store_true", help="Also convert extracted sheets to PDF via LibreOffice")
    args = parser.parse_args()

    input_path_str = args.input_dir
    if args.pick_folder or not input_path_str:
        picked = pick_folder_dialog() if args.pick_folder else None
        input_path_str = picked or "/Users/razinshk/Projects/Ppap_WM_Industries"

    input_dir = Path(input_path_str).expanduser().resolve()
    if not input_dir.exists():
        print(f"ERROR: Input directory does not exist: {input_dir}", file=sys.stderr)
        sys.exit(1)

    output_dir = (
        Path(args.output_dir).expanduser().resolve()
        if args.output_dir
        else input_dir / "extracted_ppap"
    )

    summary = run_extraction(input_dir, output_dir, export_pdf=args.pdf)
    print(
        f"Extraction complete: {summary['total_workbooks']} workbooks, "
        f"{summary['extracted_count']}/{summary['total_sheets']} sheets extracted, "
        f"{summary['manual_review_count']} manual review, {summary['error_count']} errors."
    )
    print(f"Manifest: {output_dir / 'extraction_manifest.json'}")
    print(f"Report:   {output_dir / 'EXTRACTION_REPORT.md'}")


if __name__ == "__main__":
    main()
