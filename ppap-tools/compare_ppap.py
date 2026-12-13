#!/usr/bin/env python3
"""
PPAP Output vs. Manual Reference Comparison CLI

Compares any AI-generated PPAP Excel output (e.g. in outputs/) against a manually
created reference PPAP workbook (e.g. in /Users/razinshk/Projects/Ppap_WM_Industries).
"""

from __future__ import annotations

import argparse
import warnings
from pathlib import Path
from typing import Dict, List, Optional

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")


def find_sheet(wb, keywords: List[str]):
    for name in wb.sheetnames:
        low = name.strip().lower()
        if any(k in low for k in keywords):
            return wb[name]
    return None


def parse_dimensional_result(ws) -> List[Dict[str, str]]:
    items: List[Dict[str, str]] = []
    if ws is None:
        return items
    for r in range(12, (ws.max_row or 12) + 1):
        b_no = ws.cell(r, 2).value
        if b_no is None:
            continue
        b_str = str(b_no).strip()
        if not b_str or b_str.lower().startswith(("prepared", "inspected", "supplier remarks")):
            continue
        param = str(ws.cell(r, 3).value or "").strip()
        spec = str(ws.cell(r, 4).value or "").strip()
        min_v = str(ws.cell(r, 5).value or "").strip()
        max_v = str(ws.cell(r, 6).value or "").strip()
        method = str(ws.cell(r, 7).value or "").strip()
        ctq = str(ws.cell(r, 8).value or "").strip()
        items.append(
            {
                "balloon": b_str,
                "parameter": param.replace("\n", " "),
                "spec": spec,
                "min": min_v,
                "max": max_v,
                "method": method,
                "ctq": ctq,
            }
        )
    return items


def parse_process_flow(ws) -> List[Dict[str, str]]:
    ops: List[Dict[str, str]] = []
    if ws is None:
        return ops
    for r in range(7, (ws.max_row or 7) + 1):
        step = ws.cell(r, 1).value
        if step is not None and str(step).strip().isdigit():
            desc = str(ws.cell(r, 8).value or ws.cell(r, 2).value or "").strip()
            ops.append({"step": str(step).strip(), "operation": desc})
    return ops


def compare_workbooks(generated_path: Path, manual_path: Path):
    gen_wb = openpyxl.load_workbook(generated_path, data_only=True)
    man_wb = openpyxl.load_workbook(manual_path, data_only=True)

    print(f"=== PPAP COMPARISON ===")
    print(f"Generated: {generated_path.name}  ({len(gen_wb.sheetnames)} sheets: {gen_wb.sheetnames})")
    print(f"Manual:    {manual_path.name}  ({len(man_wb.sheetnames)} sheets: {man_wb.sheetnames})")
    print()

    gen_dim = parse_dimensional_result(find_sheet(gen_wb, ["dimensional"]))
    man_dim = parse_dimensional_result(find_sheet(man_wb, ["dimensional"]))

    gen_num = [x for x in gen_dim if x["balloon"].isdigit()]
    man_num = [x for x in man_dim if x["balloon"].isdigit()]
    print(f"--- Dimensional Result ---")
    print(f"Generated numbered balloons: {len(gen_num)} | Manual numbered balloons: {len(man_num)}")
    print(f"Generated CTQs: {sum(1 for x in gen_num if x['ctq'])} | Manual CTQs: {sum(1 for x in man_num if x['ctq'])}")

    print("\nSide-by-side (first 25 numbered balloons):")
    print(f"{'No':>3} | {'GENERATED (Param / Spec / Gage / CTQ)':48s} | {'MANUAL (Param / Spec / Gage / CTQ)'}")
    print("-" * 108)
    max_len = max(len(gen_num), len(man_num))
    for i in range(min(max_len, 35)):
        g = gen_num[i] if i < len(gen_num) else None
        m = man_num[i] if i < len(man_num) else None
        g_txt = f"{g['parameter'][:18]} | {g['spec'][:14]} | {g['method'][:12]} | {g['ctq']}" if g else "-"
        m_txt = f"{m['parameter'][:18]} | {m['spec'][:14]} | {m['method'][:12]} | {m['ctq']}" if m else "-"
        print(f"{i+1:>3} | {g_txt:48s} | {m_txt}")

    gen_pfd = parse_process_flow(find_sheet(gen_wb, ["process flow"]))
    man_pfd = parse_process_flow(find_sheet(man_wb, ["process flow"]))
    print(f"\n--- Process Flow ---")
    print(f"Generated ops: {len(gen_pfd)} | Manual ops: {len(man_pfd)}")
    for op in gen_pfd:
        print(f"  GEN Op {op['step']}: {op['operation']}")
    for op in man_pfd:
        print(f"  MAN Op {op['step']}: {op['operation']}")


def main():
    parser = argparse.ArgumentParser(description="Compare generated PPAP Excel against manual reference PPAP")
    parser.add_argument("generated", type=str, help="Path to generated Excel file")
    parser.add_argument("manual", type=str, help="Path to manual reference PPAP Excel file")
    args = parser.parse_args()
    compare_workbooks(Path(args.generated).expanduser().resolve(), Path(args.manual).expanduser().resolve())


if __name__ == "__main__":
    main()
