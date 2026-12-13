# AI-Powered PPAP Automation Software — Inspiration Analysis & Complete Product Blueprint

> **Reference Video Analyzed:** [Pre6 PPAP : Automatic PPAP Generation, powered by AI_v1](https://youtu.be/5PPBVCwqkQ0?si=Rb55PXlfo2Vzyc2f) (by Rishi Kedia / Pre6 AI, 5m 11s)  
> **Reference PPAP Workbook Analyzed:** `Ppap Base Eye 155X240X65 MC G.xlsx` (WM Industries → Customer: Hidromas, Part: `84101158 - BASE EYE Ø155 x 240 x Ø65 (MC)`, Rev `00`)  
> **Reference Engineering Drawing Analyzed:** `DesignDrawing/84101158-BASE EYE Ø155 x 240 x Ø65 (MC) REV 00 EDITED.pdf`

---

## 1. Analysis of the Inspiration Video (`Pre6 PPAP v1`)

**Pre6 PPAP** is a browser-based, agentic AI workspace built for Quality and New Product Development (NPD) teams in manufacturing plants. Its core promise is compressing PPAP documentation from **days/weeks of manual Excel work down to minutes**, while maintaining strict traceability across documents.

### 1.1 Core Workflow & Capabilities Observed in Pre6 PPAP

1. **5-Step Guided Workflow with Step Gating**
   - Enforces a structured sequence from Process Flow Diagram (PFD) / Chat upload → Drawing Annotation → PFMEA → Control Plan → Export.
   - Built-in step gating prevents skipping ahead before required data integrity checks pass.
2. **AI-Powered Process Flow Extraction**
   - Accepts PFD uploads (XLSX, PDF, scanned PDFs, or even hand-drawn PFDs).
   - Automatically extracts operation step numbers, operation names, machine/station assignments, and process categories.
3. **Zero-Click Metadata Extraction**
   - Automatically parses Part Name, Part Number, Customer Name, Drawing Number, Revision, Date, and Traceability Status from title blocks.
4. **Interactive Visual Drawing Annotation (Ballooning Canvas)**
   - Browser canvas supporting PDF, PNG, JPG, and TIFF.
   - Color-coded dimension balloons mapped per manufacturing operation.
   - Real-time coverage tracking with warnings for unmapped dimensions.
5. **AI-Generated PFMEA**
   - Cross-references annotated dimensions against an organization's **FMEA Library** to draft: Failure Modes, Effects (Next/Customer/End User), Causes, Severity (SEV), Occurrence (OCC), Detection (DET), Prevention/Detection Controls, Recommended Actions, and auto-calculated **RPN**.
6. **Automatic Control Plan Cascade**
   - Auto-generates the Control Plan from approved PFMEA entries, enriched with nominal dimensions, tolerances, special characteristics, and control/evaluation methods.
   - Maintains end-to-end traceability: `Drawing Balloon ↔ PFMEA ↔ Control Plan`.
7. **Organization-Wide Knowledge Bases**
   - **FMEA Library:** Shared failure mode reference data indexed by dimension/feature type.
   - **Operations Library:** Reusable operation profiles (machine configs, control methods, standard failure modes).
   - Compounding organizational memory: one engineer's imports/edits improve future PPAPs for the entire plant.
8. **Smart XLSX Import & Customizable Template Export**
   - **Import:** AI detects column mappings from arbitrary customer/supplier Excel formats (handling merged cells, varying header names, and trailing reference tables).
   - **Export:** Upload any customer-specific PFMEA or Control Plan `.xlsx` template; AI maps header rows, metadata cells, non-contiguous ranges, multi-row-per-item layouts, and preserves Excel formulas.
9. **Inline Editing, Coverage Tracking & Special Characteristics Parity**
   - Every generated row is inline-editable with live RPN recalculation.
   - Re-generation from source data preserves manual edits on untouched rows.
   - Character Designators (Critical / Safety / Form-Fit-Function) stay synchronized between PFMEA and Control Plan, with high-RPN threshold alerts.

---

## 2. Gap Analysis: Pre6 PPAP v1 vs. Your Complete Real-World PPAP

Inspecting your actual reference workbook (`Ppap Base Eye 155X240X65 MC G.xlsx` for **WM Industries / Hidromas**) reveals a critical insight: **Pre6 PPAP v1 focuses primarily on PFD → Ballooned Drawing → PFMEA → Control Plan**, whereas your actual **AIAG Submission Level 3 PPAP** requires **14 interconnected worksheets**:

| # | Sheet in Your Reference Excel | Key Contents Observed in `84101158` | Automated in Pre6 v1? | Opportunity in Your App |
|---|---|---|---|---|
| 1 | `INDEX` | Submission Level-3 checklist (18 AIAG elements: Applicable / NA) | Partial | **Auto-generate** from customer profile & part type |
| 2 | `Design Record` | Engineering drawing (`image1.png`) with hand-drawn blue balloons `1–16` | Yes (Canvas) | **Auto-balloon** via vector PDF + Vision AI + export stamped PDF/PNG |
| 3 | `Process Flow` | Ops `10`–`60` with AIAG symbols (Receipt, Manufacture, Store, Inspection) | Yes | **Auto-extract & standardize** with product/process characteristics |
| 4 | `PFMEA` | Ops `10–30`, Man/Machine/Method causes, SEV/OCC/DET, `RPN > 100` rule | Yes | **Auto-generate + smart RPN & action triggers** |
| 5 | `Control Plan` | Includes **Tooling/Insert (`CNMG 1.2`, `TNMG 0.4`), RPM (`450`), Feed (`0.2`), Insert Change Freq (`80`)** | Partial | **Enrich with machining/tooling library** per material (`SAE 1030/1035`) |
| 6 | `Dimensional Result` | Balloons `1–16` + visual checks `A1–A3`, Min/Max, Gage + Least Count (`LC: 0.01`), 5-pc supplier & customer obs | No (separate) | **Auto-generate sheet** with Min/Max from general tolerances + gage selection |
| 7 | `SPC ` | 50-piece study (`ID Ø154.5+0.1`), Bore Gauge (`LC: 0.001`), Histogram, Cp/Cpk | No | **Auto-compute** Cp/Cpk, X-bar/R, Histogram from CSV/CMM upload |
| 8 | `MSA 1`, `MSA 2`, `MSA 3` | Gage R&R (10 parts × 3 appraisers × 3 trials), %GRR, %PV, `ndc` | No | **Auto-compute** AIAG 4th Ed. Gage R&R & pass/fail flags |
| 9 | `Qualified Lab Documents` | Lab name (`NEW SANGAMESH INSTRUMENT PVT LTD`), NABL scope, cert validity | No | **Auto-attach & expiry-check** lab certificates |
| 10 | `CHECKING AID` | 7 instruments (Vernier, Height Gauge, Bore Gauge, Thread Plug Gauge), IDs, LC, **Calibration & Due Dates** | No | **Auto-link** from Control Plan gages + **flag expired calibrations** |
| 11 | `Packaging ` | Hidromas packing spec: Wooden Box, Plastic Cover, Protection Cap, `54 pcs`, Castrol DWX32 rust oil | No | **Auto-populate** from customer/part-weight/thread rules |
| 12 | `PSW` | Part Submission Warrant: `8.51 kg`, Checking Aid `WMI/CA/01`, `MACHINING`, Level 3 sign-off | No | **Zero-click auto-fill** from all upstream sheets |

---

## 3. Target Product Vision: "Complete PPAP in Minutes"

**Input:**
1. **2D Engineering Drawing** (PDF / CAD-exported PDF / scanned image) — e.g., `84101158-BASE EYE Ø155 x 240 x Ø65 (MC) REV 00 EDITED.pdf`
2. **Process Flow** (uploaded XLSX/PDF, text/chat description, or selected from Plant Routing Templates)
3. *(Optional)* **Inspection Readings / CMM CSV** & **Customer Excel Template**

**Output:**
A **complete, audit-ready, multi-tab PPAP Excel workbook** (matching customer formats like Hidromas, Tata, Mahindra, Bosch, etc.) + **ballooned drawing PDF**, with 100% cross-sheet traceability.

---

## 4. Detailed System Architecture

```mermaid
flowchart LR
    A["Inputs: 2D Drawing PDF + Process Flow + Customer Template"] --> B["Stage 1: Multi-Modal Extraction Engine"]
    B --> C["Stage 2: Auto-Ballooning & Feature Graph"]
    C --> D["Stage 3: Knowledge-Grounded PPAP Generator"]
    D --> E["Stage 4: Metrology, SPC & MSA Engine"]
    E --> F["Stage 5: Compliance Auditor & Template Exporter"]
    F --> G["Outputs: Complete Multi-Tab PPAP .xlsx + Ballooned PDF"]
```

### 4.1 Stage 1 — Multi-Modal Drawing & PFD Extraction
- **Hybrid PDF Parser (Vector + Vision AI):**
  - If the drawing PDF is vector-based (CAD export), extract exact text strings, coordinates, tolerances, and GD&T symbols deterministically using `PyMuPDF` / `pdfplumber`, then use a Vision-Language Model (VLM) to associate each dimension with its view (Top, Front, Section, Detail `"X"`) and geometric feature.
  - If scanned/raster, run high-DPI tiling + VLM OCR to extract dimensions, tolerances, surface finish (`3.2/`, `2.5/`), and GD&T frames (`⊥ 0.10 A`).
- **Title Block & Notes Parser:**
  - Extracts Part No (`84101158`), Part Name (`BASE EYE Ø155 x 240 x Ø65 (MC)`), Material (`SAE 1030/1035`), Weight (`8.51 Kg`), Revision (`00`), Date (`29-10-2025`), Customer (`HIDROMAS`).
  - **General Tolerance Rule Extraction:** Reads notes like *"UNLESS OTHERWISE SPECIFIED ALL TOLERANCE FOR DISTANCE: ±0.25, ANGLE: ±0.5°"* and *"Chamfers not indicated 1x45°"* so untoleranced dimensions (`240`, `95`, `108`, `48`, `153`, `13`) automatically get calculated `Min` / `Max` limits (`239.75 / 240.25`) instead of `-`.

### 4.2 Stage 2 — Auto-Ballooning & Operation Mapping
- **Automatic Balloon Placement:** Places numbered balloons (`1, 2, 3...`) cleanly near each extracted dimension without overlapping geometry, while allowing drag-and-drop adjustment in a browser canvas.
- **Visual & Note Balloons (`A1, A2, A3...`):** Automatically creates non-dimensional check items from drawing notes (e.g., *Free of burrs*, *No sharp edges*, *Rust preventive oil*, *100% visual check*).
- **Operation-to-Feature Mapper:** AI maps each ballooned dimension to a Process Flow operation (e.g., `Ø154.5 +0.1` → `Op 20/30 Turning & Finish Boring`; `M10x1.5` & `Ø11` → `Op 30 Drilling & Tapping`).

### 4.3 Stage 3 — Knowledge-Grounded PFMEA & Control Plan Engine
- **Plant Knowledge Graph (Vector + Relational DB):**
  - **FMEA Library:** Historical failure modes, effects (Next / Customer / End User), 4M causes (Man, Machine, Method, Material), and SEV/OCC/DET baselines indexed by feature type (Bore, Thread, Face, Chamfer, Marking).
  - **Machining & Tooling Library:** Maps `Material + Operation + Tolerance` → Insert/Tooling (`CNMG 1.2`, `TNMG 0.4`), Cutting Speed (`450 RPM`), Feed (`0.2 mm/rev`), Insert Change Frequency (`80 pcs`), and Reaction Plan.
  - **Gage Selection Engine (10:1 Rule):** Automatically assigns the right instrument & least count based on tolerance band:
    - Tight tolerance (`≤ 0.1 mm`, e.g., `Ø154.5 +0.1`, `Ø65.1 +0.1`) → **Bore Gauge (`LC: 0.001`)** + **SPC / MSA candidate**.
    - Medium/General tolerance (`±0.25 mm` to `±1 mm`) → **Digital Vernier / Height Gauge (`LC: 0.01`)**.
    - Threads (`M10x1.5`) → **Thread Plug Gauge (`10 x 1.5 - 6H`)**.

### 4.4 Stage 4 — Metrology, SPC, MSA & Supporting Sheets
- **Dimensional Result Generator:** Pre-populates all `A1..An` and `1..N` rows with Parameter, Nominal, Min, Max, Measuring Method, and Least Count. Supports importing raw 5-piece inspection CSV/Excel or mobile/Bluetooth caliper input, auto-highlighting out-of-spec cells in red.
- **SPC & MSA Calculator:**
  - Ingests 50-piece (SPC) or 10×3×3 (Gage R&R) measurements.
  - Deterministic Python/TypeScript statistical engine computes `X-bar`, `R`, `Cp`, `Cpk`, `Pp`, `Ppk`, `%GRR`, `%PV`, `ndc`, and generates native Excel charts/histograms.
- **Checking Aid & Lab Registry:**
  - Maintains a central **Instrument Calibration Master** and **NABL Lab Master** for the plant.
  - Automatically pulls only the instruments used in the Control Plan into the `CHECKING AID` sheet, and **blocks/warns** if any instrument's calibration due date is expired or within 30 days of expiry.
- **Packaging & PSW Auto-Fill:**
  - Generates `Packaging` rules based on part weight (`8.51 kg` → Wooden Box), surface finish/threads (protection cap + rust preventive oil), and customer standard.
  - Auto-populates `PSW` with zero manual re-typing.

### 4.5 Stage 5 — AI Compliance Auditor & Customer Template Exporter
- **Pre-Submission Audit Rules:**
  - Are 100% of drawing dimensions ballooned and present in `Dimensional Result` and `Control Plan`?
  - Do any PFMEA items have `RPN > 100` without a `Recommended Action` and `Responsibility`?
  - Are Special Characteristics (`CC` / `SC` / `CTQ`) consistent across Drawing, PFMEA, Control Plan, and Dimensional Results?
  - Are all Checking Aid instruments calibrated as of the PSW date?
  - Are `Cpk ≥ 1.33` (or `1.67` for critical) and `%GRR ≤ 10%` met?
- **Template-Preserving Excel Export:**
  - Uses `openpyxl` / `ExcelJS` to inject data into the customer's exact `.xlsx` template (preserving logos, merged cells, conditional formatting, data validation dropdowns, and live Excel formulas).

---

## 5. "What More Can We Do?" — High-Impact Differentiators Beyond Pre6 PPAP v1

1. **ECN / Drawing Revision Diff Engine:** Upload `Rev 00` and `Rev 01` drawings → AI overlays and diffs geometry/dimensions, highlights only changed tolerances, updates affected balloons, and flags impacted PFMEA/Control Plan/Dimensional rows for targeted re-approval.
2. **DFM & Tolerance Stack-Up Advisor (Pre-Machining):** Before generating PPAP, warn engineers about unachievable tolerances, missing datums, or tight `R0.8` / `⊥ 0.10 A` callouts that require special fixturing or grinding.
3. **Shop-Floor First-Piece & In-Process App (Mobile/Tablet):** Generate QR-coded **Setup & In-Process Inspection Sheets** directly from the Control Plan so operators log readings on a tablet, feeding live data back into `Dimensional Result` and `SPC`.
4. **ERP / QMS / CMM Integration:**
   - Parse **CMM reports (PDF/ASCII/Q-DAS)** directly into `Dimensional Result` and `SPC`.
   - Sync part masters, raw material Heat Numbers, and Mill Test Certificates (MTC) from ERP (Tally, SAP, Odoo).
5. **Multi-Customer Format Packs:** One-click switching between **AIAG 4th Edition**, **VDA (German OEMs)**, **AIAG-VDA Harmonized FMEA (AP instead of RPN)**, and Indian OEM formats (Hidromas, Tata Motors, Mahindra, Ashok Leyland, Maruti Suzuki).
6. **Supplier PPAP Portal & Automated Review:** If you also receive PPAPs from sub-suppliers (e.g., forging vendors), run the AI Auditor on *their* submitted Excel/PDFs to auto-reject incomplete packages before QA spends hours reviewing them.
7. **Auto-Generated Work Instructions (SOPs):** Use the ballooned drawing + Control Plan + tooling parameters to generate illustrated **Operator Work Instructions** for each machining step (`Op 20`, `Op 30`, `Op 40`).

---

## 6. Recommended Tech Stack & Implementation Roadmap

### 6.1 Tech Stack
- **Frontend:** Next.js (React + TypeScript), Konva.js or Fabric.js (interactive drawing ballooning canvas), PDF.js, TanStack Table (inline-editable PFMEA/Control Plan grids).
- **Backend & AI Orchestration:** Python (FastAPI) for PDF/CAD parsing (`PyMuPDF`, `pdfplumber`), statistical calculations (`numpy`/`scipy` for SPC/MSA), and Excel template generation (`openpyxl` with formula/style preservation).
- **AI / VLM Layer:** Gemini (`gemini-4-hydrogen` / `gemini-4-neon` via `google-genai` SDK) for multimodal drawing understanding, PFD extraction, FMEA/Control Plan drafting, and structured JSON outputs.
- **Database & Knowledge Base:** PostgreSQL + `pgvector` (storing Plant FMEA Library, Operations Library, Tooling Library, Instrument Calibration Master, and Customer Templates).

### 6.2 Phased MVP Roadmap
- **Phase 1 (Weeks 1–3) — Core Document Pipeline:** Drawing + PFD upload → Auto-extraction + Interactive Ballooning Canvas → AI PFMEA & Control Plan generation → Export to your WM Industries / Hidromas `.xlsx` template.
- **Phase 2 (Weeks 4–6) — Full Level-3 PPAP Package:** Auto-generate `INDEX`, `Design Record` (stamped ballooned image), `Dimensional Result`, `Checking Aid` (with calibration master), `Packaging`, and `PSW`.
- **Phase 3 (Weeks 7–9) — Metrology & Knowledge Loop:** Add `SPC` & `MSA` calculators with CSV/CMM import, AI Compliance Auditor, and self-learning Plant FMEA/Tooling Libraries.
- **Phase 4 (Weeks 10+) — Differentiators:** Drawing Revision Diff (ECN), AIAG-VDA FMEA mode, and Operator Work Instruction generation.
