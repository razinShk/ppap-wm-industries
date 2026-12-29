# Pre-Production Readiness Checklist — WM Industries Manufacturing OS & PPAP

> Living tracker of every security, workflow, and production-readiness item remaining before onboarding paying external customers.

---

## P0 — Launch Blockers (Must Complete Before External Customers)

- [x] **1. Enforce Real Multi-Tenant Security (Lock Down `mfg_*` RLS)**
  - **Completed:** Deployed Clerk-JWT-verified `mfg-factory-api` Edge Function that derives `company_key` exclusively server-side from the verified user's `ppap_user_access` record, routed `factoryOsApi.ts` through it, and dropped all permissive `USING (true)` policies on all 7 `mfg_*` tables (`anon` now has 0 direct access).

- [ ] **2. Enforce Real Multi-Tenant Security on `ppap_*` Tables**
  - **Issue:** `ppap_drawings`, `ppap_balloons`, `ppap_instruments`, `ppap_fmea_library`, `ppap_tooling_library`, `ppap_process_flows`, and `ppap_plant_settings` still have permissive `USING (true)` policies.
  - **Fix:** Migrate `ppap_*` reads/writes to a Clerk-JWT-verified Edge Function (or Clerk→Supabase JWT template) and lock down `anon` RLS policies.

- [ ] **3. Switch Clerk from Development to Production Mode**
  - **Issue:** App currently uses Clerk Development keys (`pk_test_...`), which carry strict rate limits and show development warnings.
  - **Requires from Owner:** A custom domain you own (e.g. `app.wmindustriesindia.co.in`) with DNS access.
  - **Action:** Run `npx -y clerk@latest deploy --mode agent --domain <your-domain>`, configure DNS records, and update GitHub Actions / host `VITE_CLERK_PUBLISHABLE_KEY` to `pk_live_...`.

---

## P1 — Closing the End-to-End Customer Loop

- [ ] **4. External Customer Quote Portal & Online Approval**
  - Generate a secure, shareable customer link (`/quote/<token>`) from **RFQ Quote Agent** so the customer can view the Quote PDF, DFM summary, price breaks, and verified ship date — and click **Approve & Submit PO** (entering their PO number & uploading their PO PDF).

- [ ] **5. RFQ → PO → Auto-Seed PPAP Workspace + Drawing Storage**
  - Save uploaded RFQ drawings in Supabase Storage (`drawings` bucket) and attach `drawing_url` to `mfg_rfqs` & `mfg_purchase_orders`.
  - Add 1-click **Launch PPAP from PO** so Part No., Customer, Material, Drawing, and PFD operations auto-populate into the PPAP tabs without re-uploading.

- [ ] **6. Dispatch Pack, Delivery Challan & Customer Acceptance**
  - Add a **Dispatch & Delivery** workflow on completed POs: generate a branded **Packing Slip / Delivery Challan / Tax Invoice PDF** bundled with **Final PDI + Material MTC + PPAP**, mark `Dispatched`, and record customer delivery acceptance.

- [ ] **7. Shop-Floor Inward MTC Gate & Live CTQ → SPC/PDI Loop**
  - Add **Op 10 Inward Material Gate** (attach Supplier MTC PDF + heat number before releasing WO to shop floor).
  - Persist every operator's hourly CTQ gauge reading to `mfg_quality_checks` so **Cp/Cpk** and **Final PDI / Dimensional Result** populate automatically from real production measurements.

---

## P2 — Operational Polish & Scale

- [ ] **8. Outsource Job-Work Tracking (Induction Hardening / Plating)**
  - Track Vendor Challan (`Sent → Returned → HRC Verified`) between machining operations.

- [ ] **9. Material & Outsource Rate Master + Dynamic FX**
  - Replace default material/FX baselines with a company-editable **Steel Grade & Outsource Rate Card** inside Knowledge Base / Factory OS.

- [ ] **10. Unique DB Constraint on PO Numbers**
  - After deduplicating any legacy test `PO-265511` entry, add `CREATE UNIQUE INDEX idx_mfg_po_unique ON public.mfg_purchase_orders (company_key, lower(po_number));` to enforce uniqueness at the Postgres level as well as the API layer.

- [ ] **11. Automated End-to-End Smoke Tests (Playwright)**
  - Cover: Sign-in → RFQ Upload/Save/Rev → Convert to PO → Gantt & Co-Pilot → Shop-Floor Timer Start/Run/Complete → Delete PO.

---

## Recently Completed (Already Shipped)
- [x] Deleted stuck `QA-TEST-PO-001` (×2) and `QA-TEST-RFQ-001` (`WO-RFQ001`) test records in Supabase.
- [x] Shop-Floor Timer strict guards (cannot complete without starting; `Good + Scrap <= batchQty`; removed hardcoded `"Rakesh K."`, `25`, `"65.14"`, `"Cross Bore Ø65.1"`).
- [x] Duplicate PO number rejection + inline validation banner + PO status edit & confirmed delete.
- [x] Gantt sub-hour minute formatting (`25m` instead of `0h`), non-overlapping stacked lanes, Sunday/PM blackouts, and GPT-4.1 Timetable Planning Co-Pilot.
- [x] RFQ delete confirmation, Draft→Won confirmation guard, `localStorage` draft persistence, consistent Unit + Grand Total display, and audit log trail.
- [x] URL hash tab persistence (`#rfq_quote`, `#factory_os`, etc.) and Admin Dashboard 8h idle session cap.
- [x] Mobile-first Shop-Floor Execution Station (`ShopFloorStation.tsx`) with sticky bottom footer nav, collapsible Right Shift-Queue Panel Opener, persistent sleep-safe timer, Pass/Fail CTQ history + QA Hold, and PIN-locked Shop-Floor Kiosk Mode.
- [x] Owner Job Dispatch & Worker Assignment Board (override auto-assigned machines + assign workers per job), Company Workers registry (`mfg_workers`), server-enforced Operator RBAC in `mfg-factory-api`, and direct Worker Login Portal (`WorkerPortalView.tsx`).
