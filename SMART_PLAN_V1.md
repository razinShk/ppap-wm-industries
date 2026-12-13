# Smart Execution Plan (Draft 1): Auto-Ballooning + Dimensional Result Automation

> **Scope of Draft 1:** Focus 100% on the **foundation** of PPAP — **(1) Auto-Ballooning Engineering Drawings (PDF / PNG)** and **(2) Generating the `Dimensional Result` Excel Sheet** matching your exact Hidromas / WM Industries template (`HID-QA-F-02`).  
> **Why this is the smartest order:** Every downstream PPAP document (`PFMEA`, `Control Plan`, `SPC`, `MSA`, `Checking Aid`, `PSW`) is keyed off **Balloon Numbers + Extracted Dimensions + Tolerances + Measuring Methods**. If Draft 1 hits >95% accuracy on your 34 drawings, every later module becomes a clean downstream projection.

---

## 1. Key Findings from Re-Analyzing Your Real Files

Before designing the pipeline, we inspected all **34 drawings** in `DesignDrawing/` and all **10 example PPAPs** in the project folder:

1. **Drawings are Raster/Flattened PDFs (not pure vector CAD text):**
   - Checking `DesignDrawing/*.pdf` showed `/Font=False, /Image=True` on most files (e.g., `83160090`, `83160097`, `84101158`).
   - **Implication:** A pure PDF text-extractor (`pdfplumber`) will fail. We **must** build a **Vision-First Unified Image Pipeline** that converts PDF pages to high-DPI PNG (300 DPI) and handles `.png`/`.jpg` inputs identically.
2. **You Have 10 Built-In Ground-Truth Test Pairs:**
   - All 10 existing `Ppap *.xlsx` files contain both a **manually ballooned `Design Record` image** and a completed **`Dimensional Result` sheet** (`84101158`, `83160125`, `84102135`, etc.).
   - **Implication:** We don't have to guess accuracy — we can benchmark our AI extractor & auto-ballooner directly against your 10 real PPAPs (precision, recall, tolerance parsing, and gage selection).
3. **Your `Dimensional Result` Sheet Follows One Consistent Schema (`HID-QA-F-02`):**
   - **Header Block:** `Supplier Name`, `Supplier Code`, `Part No`, `Part Name`, `Model No` (Cast P/N from drawing title block), `Drawing Revision No.`, `Qty : 05 No's`, `Date`.
   - **Standard Visual Rows (`A1–A3`, optional `A4`):**
     - `A1`: Packing (rust preventive oil, machined surface protection) → `Visual`
     - `A2`: No rust, handling damages → `Not Allowed` → `Visual`
     - `A3`: No sharp edges and burrs → `Not Allowed` → `Visual`
   - **2-Row Pattern per Balloon (`1..N`):**
     - Row 1: `Baloon No.` | `Parameter` | `Specification (mm)` | `Min` | `Max` | `Measuring Method` | `CTQ` | `5× Supplier Obs` | `5× Customer Obs` | `Remarks`
     - Row 2 (merged/sub-row under `Measuring Method`): Least Count (`LC: 0.01` or `LC: 0.001`).

---

## 2. Smart Architecture for Draft 1

```mermaid
flowchart LR
    A["Input: Drawing (.pdf / .png)"] --> B["1. Pre-Processor\n300 DPI Render + Crop Title Block"]
    B --> C["2. Vision AI Extractor\n(Gemini Multimodal + Bounding Boxes)"]
    C --> D["3. Deterministic Engineering Rules\nGeneral Tol + Min/Max + Gage + LC"]
    D --> E["4. Auto-Balloon Renderer\nCollision-Free Numbered Balloons"]
    D --> F["5. Dimensional Result Exporter\nExact HID-QA-F-02 .xlsx Template"]
    E --> G["Interactive Review Canvas\n(Move / Add / Delete Balloons & Edit Table)"]
    F --> G
```

### Module 1: Auto-Ballooning Engine (`PDF` & `PNG`)
1. **Input Normalization:**
   - `.pdf` → render page 1 at **300 DPI** PNG (`pypdfium2` or `PyMuPDF`).
   - `.png` / `.jpg` → load directly and normalize orientation/resolution.
2. **2-Pass High-Accuracy Vision Extraction (Why 2 passes beats 1):**
   - **Pass A — Full Sheet + Title Block:** Extract `Part Name`, `Part No`, `Cast P/N (Model No)`, `Rev`, `Date`, `Material`, `Weight`, **General Tolerance Note** (e.g., `DISTANCE: ±0.25, ANGLE: ±0.5°`), and **Drawing Notes** (e.g., `Part free of burrs`, `Chamfers 1x45°`).
   - **Pass B — Tiled / High-Res Dimension & GD&T Detection:** Detect every callout with:
     - Normalized bounding box `[ymin, xmin, ymax, xmax]` (0–1000 scale)
     - Raw text (e.g., `Ø 154,5 +0,1 / 0`, `M10x1,5`, `⊥ 0,10 A`, `(240)`, `3,2/`)
     - Feature category (`Inner Diameter`, `Outer Diameter`, `Length / Distance`, `Center Distance`, `Depth`, `Thread`, `GD&T`, `Surface Finish`, `Radius/Chamfer`, `Reference Dim`)
     - Special characteristic symbol if present (`C` Critical, `S` Safety, `F` Form-Fit-Function)
3. **Smart Filtering & Ordering:**
   - Exclude title-block numbers, zone grid numbers (`1–8`, `A–F`), and scale (`1:3`) so they never get ballooned.
   - Sort balloons cleanly in **clockwise / reading order** (or group by view: Main View → Section View → Detail `"X"`).
4. **Collision-Free Balloon Placement:**
   - Place crisp circular numbered balloons (`1, 2, 3...`) with a short leader arrow pointing to each dimension's bounding box, using a lightweight **2D overlap-avoidance solver** so balloons never cover geometry or each other.
   - Export **both** a high-res **Ballooned PNG** and **Ballooned PDF** (ready to embed into `Design Record`).

### Module 2: `Dimensional Result` Excel Generator
1. **Deterministic Tolerance Calculator (No LLM Math!):**
   - Parse raw dimension strings in Python (handling commas like `154,5` → `154.5`, unilateral `+0.1/0`, bilateral `±0.5`, asymmetric `+0.009/-0.021`, reference `(179)`, threads `M10x1.5`).
   - If a dimension has no explicit tolerance and is not a reference/thread/as-forge dim, optionally apply the **Title Block General Tolerance** (e.g., `±0.25`) or mark `-` based on a toggleable config.
   - Compute exact `Min` and `Max` values with clean rounding (avoiding Excel floating-point artifacts like `154.58000000000001`).
2. **Rule-Based Gage & Least Count (`LC`) Mapper (10:1 Rule + WM Industries Standards):**
   - Tolerance band `≤ 0.10 mm` on ID/Bore → `Bore Gauge` (`LC: 0.001`)
   - Tolerance band `≤ 0.20 mm` on OD/Pin → `Micrometer` (`LC: 0.01` or `0.001`)
   - Depth / Step / Center Distance (`C.D.`) → `Height Gauge` or `Depth Vernier` (`LC: 0.01`)
   - General linear / OD / Milling distance → `Vernier Caliper` (`LC: 0.01`)
   - Internal thread (`M10x1.5`, `M106x2`) → `Thread Plug Gauge` (No numeric Min/Max; observation = `OK`)
   - GD&T (`⊥ 0.10 A`, Concentricity, Runout) → `CMM / Dial Indicator with Surface Plate` (`LC: 0.01`)
3. **Template-Exact `.xlsx` Export:**
   - Start from a clean base copy of your actual `HID-QA-F-02` `Dimensional Result` sheet so logos, column widths, borders, fonts, merged cells, and print setup are **100% preserved**.
   - Auto-populate header metadata, `A1–A3` visual rows, and all `1..N` 2-row balloon entries.

### Module 3: Lightweight Human-in-the-Loop Review UI (Web App)
- Even the best Vision AI gets ~90–95% on dense engineering drawings; manufacturing QA requires **100%**.
- A clean browser UI where the engineer can:
  - Upload a PDF/PNG drawing → see **auto-balloons overlaid on the drawing** (left pane) + **editable Dimensional Result table** (right pane).
  - Click any row to highlight its balloon; drag balloons to reposition; click the drawing to add a missed balloon or delete a false one (auto-renumbers `1..N` instantaneously).
  - Click **Export** → downloads:
    1. `Ballooned_<PartNo>.png` (and `.pdf`)
    2. `Dimensional_Result_<PartNo>.xlsx`
    3. `extracted_data_<PartNo>.json` (the clean structured schema that later modules will consume!)

---

## 3. Step-by-Step Build Order (Draft 1 → Future Drafts)

### Draft 1 (Now — Build & Validate on Your 34 Drawings)
| Step | Deliverable | Success Criteria |
|---|---|---|
| **Step 1.1** | Python CLI + Core Engine (`uv` project): PDF/PNG loader → Gemini Vision dimension & bbox extractor → deterministic tolerance & gage calculator | Accurately extracts dimensions & title block from `84101158` (Base Eye) and matches ≥90% of balloons in `Ppap Base Eye 155X240X65 MC G.xlsx` |
| **Step 1.2** | Auto-Balloon Renderer (Pillow / PyMuPDF) + Overlap Avoidance | Clean, readable numbered balloons on `DesignDrawing/*.pdf` without covering numbers or geometry |
| **Step 1.3** | `Dimensional Result` `.xlsx` Template Exporter (`openpyxl`) | Generates ready-to-use `HID-QA-F-02` Excel file with exact 2-row balloon formatting, Min/Max, Measuring Method, and `LC` |
| **Step 1.4** | Batch Runner + Ground-Truth Evaluation | Run across all 34 drawings in `DesignDrawing/` (or selected subset) and score accuracy against your 10 reference PPAPs |
| **Step 1.5** | Interactive Web Review UI (Next.js / FastAPI) | Drag/add/delete balloons + inline edit table + one-click export of Ballooned PDF/PNG + Dimensional Result Excel |

### Draft 2 (Next — After Draft 1 is Verified)
- Add **Process Flow Input** (XLSX/PDF/text) + map Balloons `1..N` to Operations (`Op 10, 20, 30...`).
- Auto-generate **PFMEA** + **Control Plan** using your 10 existing PPAPs as the initial **WM Industries FMEA & Tooling Knowledge Base**.

### Draft 3 (Complete Level-3 PPAP)
- Auto-generate `INDEX`, `CHECKING AID` (with calibration master), `Qualified Lab Documents`, `Packaging`, `PSW`, plus `SPC` / `MSA` calculators and full 14-sheet workbook export.

---

## 4. What We Need to Start Step 1.1 Immediately

1. **Confirm Gemini API Key availability** (or preferred Vision LLM provider) so the Python extraction script can call the vision model on your drawings.
2. **Choose starting mode:**
   - **Option A (Fastest Proof — Recommended):** Build the Python CLI pipeline first (`Step 1.1–1.3`), run it on 3–5 drawings from `DesignDrawing/` (starting with `84101158` so we can compare directly against your real PPAP), tune accuracy, and then wrap it in the interactive Web UI (`Step 1.5`).
   - **Option B:** Build the full Web UI + Python backend together from day one.
