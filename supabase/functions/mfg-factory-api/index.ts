import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const DEFAULT_CLERK_ISSUER = "https://thankful-moccasin-6989.clerk.accounts.dev";
const WM_COMPANY_KEY = "wm_industries";
const WM_INDUSTRIES_EMAILS = new Set([
  "razinshk3133@gmail.com",
  "razinshaikh3133@gmail.com",
  "majid@wmindustriesindia.co.in",
]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

let cachedJwks: { keys: (JsonWebKey & { kid?: string })[] } | null = null;
let cachedJwksAt = 0;

function base64UrlToBytes(b64url: string): Uint8Array {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verifyClerkJwt(authHeader: string | null): Promise<{ sub: string }> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Missing Clerk Authorization Bearer token");
  }
  const issuer = Deno.env.get("CLERK_ISSUER") || DEFAULT_CLERK_ISSUER;
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");

  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));

  if (header.alg !== "RS256") throw new Error("Unsupported JWT algorithm");
  if (payload.iss !== issuer) throw new Error("Invalid token issuer");
  if (!payload.sub || typeof payload.sub !== "string") throw new Error("Missing token subject");

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === "number" && payload.exp < nowSec - 15) {
    throw new Error("Session token expired");
  }

  if (!cachedJwks || Date.now() - cachedJwksAt > 10 * 60 * 1000) {
    const jwksRes = await fetch(`${issuer}/.well-known/jwks.json`);
    if (!jwksRes.ok) throw new Error("Failed to fetch Clerk JWKS");
    cachedJwks = await jwksRes.json();
    cachedJwksAt = Date.now();
  }

  const jwk =
    cachedJwks?.keys?.find((k) => !header.kid || k.kid === header.kid) ||
    cachedJwks?.keys?.[0];
  if (!jwk) throw new Error("No matching JWK found");

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sigBytes = base64UrlToBytes(parts[2]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sigBytes, signedData);
  if (!valid) throw new Error("Invalid JWT signature");

  return { sub: payload.sub };
}

function deriveCompanyKey(email: string): string {
  const norm = email.trim().toLowerCase();
  if (!norm || WM_INDUSTRIES_EMAILS.has(norm)) return WM_COMPANY_KEY;
  return `user:${norm}`;
}

function jsonResp(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { sub: clerkUserId } = await verifyClerkJwt(req.headers.get("Authorization"));

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    // Look up existing access record
    const { data: userRow, error: userErr } = await db
      .from("ppap_user_access")
      .select("email, approved")
      .eq("clerk_user_id", clerkUserId)
      .maybeSingle();
    if (userErr) throw userErr;

    const candidateEmail = String(userRow?.email || body.email || "").trim().toLowerCase();

    // Check if this email was invited as an active company worker
    let workerRow: any = null;
    if (candidateEmail) {
      const { data: wData } = await db
        .from("mfg_workers")
        .select("*")
        .ilike("email", candidateEmail)
        .eq("active", true)
        .limit(1)
        .maybeSingle();
      workerRow = wData || null;
    }

    // If this is an invited active worker, auto-approve their ppap_user_access record
    if (workerRow && (!userRow || !userRow.approved)) {
      await db.from("ppap_user_access").upsert(
        {
          clerk_user_id: clerkUserId,
          email: candidateEmail,
          full_name: workerRow.worker_name || String(body.fullName || ""),
          approved: true,
          approved_at: new Date().toISOString(),
        },
        { onConflict: "clerk_user_id" }
      );
    }

    const isApproved = Boolean(userRow?.approved || workerRow);
    const verifiedEmail = String(userRow?.email || (workerRow ? candidateEmail : "")).trim().toLowerCase();

    if (action === "who_am_i") {
      if (!isApproved || !verifiedEmail) {
        return jsonResp({ approved: false, role: "guest", companyKey: "", worker: null });
      }
      const resolvedKey = workerRow ? workerRow.company_key : deriveCompanyKey(verifiedEmail);
      const resolvedRole = workerRow ? String(workerRow.role || "operator") : "owner";
      return jsonResp({
        approved: true,
        role: resolvedRole,
        companyKey: resolvedKey,
        worker: workerRow,
      });
    }

    if (!isApproved || !verifiedEmail) {
      return jsonResp({ error: "Forbidden: Account not approved for workspace access." }, 403);
    }

    const userRole = workerRow ? String(workerRow.role || "operator") : "owner";
    const companyKey = workerRow ? workerRow.company_key : deriveCompanyKey(verifiedEmail);

    const OPERATOR_ALLOWED = new Set([
      "fetch_state",
      "update_slot_status",
      "log_worker_time",
      "get_focus_policy",
      "report_focus_telemetry",
      "get_part_reference",
    ]);
    if (userRole === "operator" && !OPERATOR_ALLOWED.has(action)) {
      return jsonResp({ error: "Forbidden: Operator accounts can only access Shop-Floor Timer actions." }, 403);
    }

    if (action === "fetch_state") {
      const [mRes, poRes, woRes, slotRes, logRes, benchRes, workerRes, iqcRes] = await Promise.all([
        db.from("mfg_machines").select("*").eq("company_key", companyKey).order("machine_code"),
        db.from("mfg_purchase_orders").select("*").eq("company_key", companyKey).order("created_at", { ascending: false }),
        db.from("mfg_work_orders").select("*").eq("company_key", companyKey).order("created_at", { ascending: false }),
        db.from("mfg_schedule_slots").select("*").eq("company_key", companyKey).order("planned_start"),
        db.from("mfg_worker_time_logs").select("*").eq("company_key", companyKey).order("logged_at", { ascending: false }).limit(50),
        db.from("mfg_time_benchmarks").select("*").eq("company_key", companyKey).order("updated_at", { ascending: false }),
        db.from("mfg_workers").select("*").eq("company_key", companyKey).order("worker_name"),
        db.from("mfg_raw_material_inspections").select("*").eq("company_key", companyKey).order("received_date", { ascending: false }).order("created_at", { ascending: false }).limit(100),
      ]);
      return jsonResp({
        machines: mRes.data || [],
        purchaseOrders: poRes.data || [],
        workOrders: woRes.data || [],
        scheduleSlots: slotRes.data || [],
        workerLogs: logRes.data || [],
        benchmarks: benchRes.data || [],
        workers: workerRes.data || [],
        rawMaterialLots: iqcRes.data || [],
      });
    }

    if (action === "add_machine") {
      const m = body.machine || {};
      const { data, error } = await db
        .from("mfg_machines")
        .insert({
          company_key: companyKey,
          machine_code: String(m.machine_code || "").trim(),
          machine_name: String(m.machine_name || "").trim(),
          machine_type: String(m.machine_type || "CNC Turning"),
          capabilities: m.capabilities || {},
          shift_hours_per_day: Number(m.shift_hours_per_day) || 16,
          efficiency_pct: Number(m.efficiency_pct) || 88,
          hourly_rate: Number(m.hourly_rate) || 850,
          status: m.status || "idle",
          next_pm_date: m.next_pm_date || null,
        })
        .select("*")
        .single();
      if (error) throw error;
      return jsonResp({ machine: data });
    }

    if (action === "update_machine") {
      const id = String(body.id || "");
      const patch = body.patch || {};
      const allowed: Record<string, unknown> = {};
      for (const k of [
        "machine_code",
        "machine_name",
        "machine_type",
        "shift_hours_per_day",
        "efficiency_pct",
        "hourly_rate",
        "status",
        "next_pm_date",
      ]) {
        if (patch[k] !== undefined) allowed[k] = patch[k];
      }
      const { error } = await db
        .from("mfg_machines")
        .update(allowed)
        .eq("id", id)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "delete_machine") {
      const id = String(body.id || "");
      const { error } = await db
        .from("mfg_machines")
        .delete()
        .eq("id", id)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "seed_starter_machines") {
      const starters = [
        { company_key: companyKey, machine_code: "CNC-01", machine_name: "CNC Turning Center 1", machine_type: "CNC Turning", capabilities: { maxChuckMm: 300, accuracyMm: 0.01 }, shift_hours_per_day: 16, efficiency_pct: 88, hourly_rate: 850, status: "idle" },
        { company_key: companyKey, machine_code: "CNC-02", machine_name: "CNC Turning Center 2", machine_type: "CNC Turning", capabilities: { maxChuckMm: 300, accuracyMm: 0.01 }, shift_hours_per_day: 16, efficiency_pct: 92, hourly_rate: 900, status: "idle" },
        { company_key: companyKey, machine_code: "HMC-01", machine_name: "HMC Horizontal Milling 1", machine_type: "HMC Milling", capabilities: { axes: 4, accuracyMm: 0.01 }, shift_hours_per_day: 16, efficiency_pct: 86, hourly_rate: 1200, status: "idle" },
        { company_key: companyKey, machine_code: "VMC-01", machine_name: "VMC Drilling & Tapping 1", machine_type: "VMC / Drilling", capabilities: { axes: 3, accuracyMm: 0.02 }, shift_hours_per_day: 16, efficiency_pct: 90, hourly_rate: 750, status: "idle" },
        { company_key: companyKey, machine_code: "HT-OUT", machine_name: "Induction Hardening (Outsource)", machine_type: "Heat Treatment", capabilities: { outsourced: true }, shift_hours_per_day: 24, efficiency_pct: 95, hourly_rate: 0, status: "idle" },
      ];
      const { error } = await db.from("mfg_machines").insert(starters);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "confirm_po") {
      const cleanPo = String(body.poNumber || "").trim();
      const cleanCustomer = String(body.customerName || "").trim();
      const cleanPart = String(body.partNo || "").trim();
      if (!cleanPo) return jsonResp({ error: "PO Number is required." }, 400);
      if (!cleanCustomer) return jsonResp({ error: "Customer Name is required." }, 400);
      if (!cleanPart) return jsonResp({ error: "Part Number is required." }, 400);

      const { data: dupRows, error: dupErr } = await db
        .from("mfg_purchase_orders")
        .select("id")
        .eq("company_key", companyKey)
        .ilike("po_number", cleanPo)
        .limit(1);
      if (dupErr) throw dupErr;
      if (dupRows && dupRows.length > 0) {
        return jsonResp(
          { error: `PO number "${cleanPo}" already exists. Use a unique PO number or edit the existing PO.` },
          409
        );
      }

      const { data: poData, error: poErr } = await db
        .from("mfg_purchase_orders")
        .insert({
          company_key: companyKey,
          po_number: cleanPo,
          customer_name: cleanCustomer,
          part_no: cleanPart,
          part_name: String(body.partName || "").trim(),
          quantity: Math.max(1, Math.round(Number(body.quantity) || 1)),
          material_spec: String(body.materialSpec || ""),
          material_lead_days: Math.max(0, Number(body.materialLeadDays) || 0),
          outsource_days: Math.max(0, Number(body.outsourceDays) || 0),
          promised_ship_date: body.promisedShipDate || null,
          priority: body.priority || "normal",
          status: "scheduled",
          notes: String(body.notes || ""),
        })
        .select("*")
        .single();
      if (poErr) throw poErr;

      const woNum = `WO-${cleanPo.replace(/[^A-Z0-9]/gi, "").slice(-6) || Date.now().toString().slice(-5)}`;
      const ops = Array.isArray(body.ops) ? body.ops : [];
      const { data: woData, error: woErr } = await db
        .from("mfg_work_orders")
        .insert({
          company_key: companyKey,
          po_id: poData.id,
          wo_number: woNum,
          part_no: cleanPart,
          batch_qty: Math.max(1, Math.round(Number(body.quantity) || 1)),
          pfd_steps: ops.map((o: any) => ({
            opNo: o.opNo,
            operationName: o.operationName,
            machineCode: o.machineCode || "",
          })),
          status: "planned",
        })
        .select("*")
        .single();
      if (woErr) throw woErr;

      if (ops.length > 0) {
        const slotRows = ops.map((o: any) => ({
          company_key: companyKey,
          work_order_id: woData.id,
          machine_id: o.machineId || null,
          assigned_worker: String(o.assignedWorker || "").trim(),
          op_no: String(o.opNo || ""),
          operation_name: String(o.operationName || ""),
          est_setup_mins: Number(o.estSetupMins) || 30,
          est_cycle_mins_per_pc: Number(o.estCycleMinsPerPc) || 5,
          planned_start: o.plannedStart,
          planned_end: o.plannedEnd,
          status: "scheduled",
          routing_reason: String(o.routingReason || ""),
        }));
        const { error: slotErr } = await db.from("mfg_schedule_slots").insert(slotRows);
        if (slotErr) throw slotErr;
      }

      return jsonResp({ po: poData, wo: woData });
    }

    if (action === "assign_slot") {
      const slotId = String(body.slotId || "");
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.machineId !== undefined) patch.machine_id = body.machineId || null;
      if (body.assignedWorker !== undefined) patch.assigned_worker = String(body.assignedWorker || "").trim();
      if (body.workerInstructions !== undefined) patch.worker_instructions = String(body.workerInstructions || "").trim();
      if (body.opNo !== undefined) patch.op_no = String(body.opNo || "").trim();
      if (body.operationName !== undefined) patch.operation_name = String(body.operationName || "").trim();
      if (body.plannedStart !== undefined) patch.planned_start = body.plannedStart;
      if (body.plannedEnd !== undefined) patch.planned_end = body.plannedEnd;
      if (body.estSetupMins !== undefined) patch.est_setup_mins = Math.max(0, Number(body.estSetupMins) || 0);
      if (body.estCycleMinsPerPc !== undefined) patch.est_cycle_mins_per_pc = Math.max(0.1, Number(body.estCycleMinsPerPc) || 1);
      if (body.status !== undefined) patch.status = String(body.status || "scheduled");
      if (body.routingReason !== undefined) patch.routing_reason = String(body.routingReason || "");
      const { error } = await db
        .from("mfg_schedule_slots")
        .update(patch)
        .eq("id", slotId)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "add_worker") {
      const w = body.worker || {};
      const cleanName = String(w.worker_name || "").trim();
      const cleanEmail = String(w.email || "").trim().toLowerCase();
      if (!cleanName || !cleanEmail) {
        return jsonResp({ error: "Worker Name and Email are required." }, 400);
      }
      const { data, error } = await db
        .from("mfg_workers")
        .insert({
          company_key: companyKey,
          worker_name: cleanName,
          email: cleanEmail,
          role: String(w.role || "operator"),
          primary_machine_code: String(w.primary_machine_code || "").trim(),
          active: w.active !== false,
        })
        .select("*")
        .single();
      if (error) throw error;
      return jsonResp({ worker: data });
    }

    if (action === "update_worker") {
      const id = String(body.id || "");
      const patch = body.patch || {};
      const allowed: Record<string, unknown> = {};
      for (const k of ["worker_name", "email", "role", "primary_machine_code", "active"]) {
        if (patch[k] !== undefined) {
          allowed[k] = k === "email" ? String(patch[k]).trim().toLowerCase() : patch[k];
        }
      }
      const { error } = await db
        .from("mfg_workers")
        .update(allowed)
        .eq("id", id)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "delete_worker") {
      const id = String(body.id || "");
      const { error } = await db
        .from("mfg_workers")
        .delete()
        .eq("id", id)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "update_po") {
      const poId = String(body.poId || "");
      const patch = body.patch || {};
      const allowed: Record<string, unknown> = {};
      for (const k of ["status", "priority", "quantity", "promised_ship_date", "customer_name"]) {
        if (patch[k] !== undefined) allowed[k] = patch[k];
      }
      const { error } = await db
        .from("mfg_purchase_orders")
        .update(allowed)
        .eq("id", poId)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "delete_po") {
      const poId = String(body.poId || "");
      const { data: wos } = await db
        .from("mfg_work_orders")
        .select("id")
        .eq("po_id", poId)
        .eq("company_key", companyKey);
      const woIds = (wos || []).map((w: any) => w.id);
      if (woIds.length > 0) {
        const { data: slots } = await db
          .from("mfg_schedule_slots")
          .select("id")
          .in("work_order_id", woIds)
          .eq("company_key", companyKey);
        const slotIds = (slots || []).map((s: any) => s.id);
        if (slotIds.length > 0) {
          await db.from("mfg_worker_time_logs").delete().in("schedule_slot_id", slotIds).eq("company_key", companyKey);
          await db.from("mfg_schedule_slots").delete().in("id", slotIds).eq("company_key", companyKey);
        }
        await db.from("mfg_work_orders").delete().in("id", woIds).eq("company_key", companyKey);
      }
      const { error } = await db
        .from("mfg_purchase_orders")
        .delete()
        .eq("id", poId)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "update_slot_status") {
      const slotId = String(body.slotId || "");
      const status = String(body.status || "scheduled");
      const patch: Record<string, unknown> = {
        status,
        updated_at: new Date().toISOString(),
      };
      if (status === "setup" || status === "running") patch.actual_start = new Date().toISOString();
      if (status === "completed") patch.actual_end = new Date().toISOString();

      // Auto-stamp assigned_worker if an operator starts a job that had no worker assigned yet
      const actingWorkerName = String(workerRow?.worker_name || body.workerName || "").trim();
      if (actingWorkerName) {
        const { data: curSlot } = await db
          .from("mfg_schedule_slots")
          .select("assigned_worker")
          .eq("id", slotId)
          .eq("company_key", companyKey)
          .maybeSingle();
        if (curSlot && !String(curSlot.assigned_worker || "").trim()) {
          patch.assigned_worker = actingWorkerName;
        }
      }

      const { error } = await db
        .from("mfg_schedule_slots")
        .update(patch)
        .eq("id", slotId)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "reroute_slot") {
      const { error } = await db
        .from("mfg_schedule_slots")
        .update({
          machine_id: body.newMachineId || null,
          planned_start: body.newStart,
          planned_end: body.newEnd,
          routing_reason: String(body.reason || ""),
          updated_at: new Date().toISOString(),
        })
        .eq("id", String(body.slotId || ""))
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "apply_what_if") {
      const changes = Array.isArray(body.changes) ? body.changes : [];
      const affectedPos = Array.isArray(body.affectedPos) ? body.affectedPos : [];
      await Promise.all(
        changes.map((c: any) =>
          db
            .from("mfg_schedule_slots")
            .update({
              machine_id: c.newMachineId || null,
              planned_start: c.newStart,
              planned_end: c.newEnd,
              routing_reason: String(c.routingReason || ""),
              updated_at: new Date().toISOString(),
            })
            .eq("id", String(c.slotId || ""))
            .eq("company_key", companyKey)
        )
      );
      await Promise.all(
        affectedPos.map((p: any) =>
          db
            .from("mfg_purchase_orders")
            .update({ promised_ship_date: p.newShipDate })
            .eq("id", String(p.poId || ""))
            .eq("company_key", companyKey)
        )
      );
      return jsonResp({ ok: true });
    }

    if (action === "log_worker_time") {
      const slot = body.slot || {};
      const { error: logErr } = await db.from("mfg_worker_time_logs").insert({
        company_key: companyKey,
        schedule_slot_id: slot.id,
        worker_name: String(body.workerName || "Operator"),
        worker_expected_setup_mins: Number(body.workerExpectedSetupMins) || 0,
        worker_expected_cycle_mins: Number(body.workerExpectedCycleMins) || 0,
        actual_setup_mins: Number(body.actualSetupMins) || 0,
        actual_cycle_mins: Number(body.actualCycleMins) || 0,
        good_qty: Math.max(0, Math.round(Number(body.goodQty) || 0)),
        scrap_qty: Math.max(0, Math.round(Number(body.scrapQty) || 0)),
        downtime_mins: Math.max(0, Number(body.downtimeMins) || 0),
        downtime_reason: String(body.downtimeReason || ""),
        notes: String(body.notes || ""),
        ctq_logs: Array.isArray(body.ctqLogs) ? body.ctqLogs : [],
        scrap_reasons: body.scrapReasons && typeof body.scrapReasons === "object" ? body.scrapReasons : {},
        first_piece_approved: Boolean(body.firstPieceApproved),
        insert_changes: Math.max(0, Math.round(Number(body.insertChanges) || 0)),
      });
      if (logErr) throw logErr;

      const slotPatch: Record<string, unknown> = {
        status: body.markCompleted ? "completed" : "running",
        actual_start: slot.actual_start || new Date().toISOString(),
        actual_end: body.markCompleted ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      };
      const actingName = String(workerRow?.worker_name || body.workerName || "").trim();
      if (actingName && !String(slot.assigned_worker || "").trim()) {
        slotPatch.assigned_worker = actingName;
      }
      await db
        .from("mfg_schedule_slots")
        .update(slotPatch)
        .eq("id", slot.id)
        .eq("company_key", companyKey);

      const { data: existing } = await db
        .from("mfg_time_benchmarks")
        .select("*")
        .eq("company_key", companyKey)
        .eq("operation_type", String(slot.operation_name || ""))
        .limit(1)
        .maybeSingle();

      const measuredSetup =
        Number(body.actualSetupMins) > 0 ? Number(body.actualSetupMins) : Number(body.workerExpectedSetupMins) || 25;
      const measuredCycle =
        Number(body.actualCycleMins) > 0 ? Number(body.actualCycleMins) : Number(body.workerExpectedCycleMins) || 5;

      if (existing) {
        const n = (existing.sample_count || 1) + 1;
        const nextSetup = +(((existing.avg_setup_mins * (n - 1)) + measuredSetup) / n).toFixed(1);
        const nextCycle = +(((existing.avg_cycle_mins * (n - 1)) + measuredCycle) / n).toFixed(2);
        await db
          .from("mfg_time_benchmarks")
          .update({
            avg_setup_mins: nextSetup,
            avg_cycle_mins: nextCycle,
            sample_count: n,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id)
          .eq("company_key", companyKey);
      } else {
        await db.from("mfg_time_benchmarks").insert({
          company_key: companyKey,
          part_family: String(body.partFamily || "General CNC"),
          operation_type: String(slot.operation_name || "CNC Op"),
          machine_type: String(body.machineType || "CNC Turning"),
          material_grade: String(body.materialGrade || ""),
          avg_setup_mins: measuredSetup,
          avg_cycle_mins: measuredCycle,
          sample_count: 1,
        });
      }
      return jsonResp({ ok: true });
    }

    if (action === "list_rfqs") {
      const { data, error } = await db
        .from("mfg_rfqs")
        .select("*")
        .eq("company_key", companyKey)
        .order("updated_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return jsonResp({ rfqs: data || [] });
    }

    if (action === "save_rfq") {
      const r = body.record || {};
      const row = {
        company_key: companyKey,
        quote_no: String(r.quote_no || "RFQ"),
        revision: Number(r.revision) || 0,
        status: String(r.status || "draft"),
        customer_name: String(r.customer_name || ""),
        part_no: String(r.part_no || ""),
        part_name: String(r.part_name || ""),
        material: String(r.material || ""),
        rfq_qty: Math.max(1, Math.round(Number(r.rfq_qty) || 1)),
        currency: r.currency === "USD" ? "USD" : "INR",
        unit_price: Number(r.unit_price) || 0,
        total_price: Number(r.total_price) || 0,
        nre_total: Number(r.nre_total) || 0,
        est_ship_date: r.est_ship_date || null,
        payload: r.payload || {},
        updated_at: new Date().toISOString(),
      };
      if (r.id) {
        const { data, error } = await db
          .from("mfg_rfqs")
          .update(row)
          .eq("id", String(r.id))
          .eq("company_key", companyKey)
          .select("*")
          .single();
        if (error) throw error;
        return jsonResp({ rfq: data });
      }
      const { data, error } = await db.from("mfg_rfqs").insert(row).select("*").single();
      if (error) throw error;
      return jsonResp({ rfq: data });
    }

    if (action === "update_rfq_status") {
      const { error } = await db
        .from("mfg_rfqs")
        .update({ status: String(body.status || "draft"), updated_at: new Date().toISOString() })
        .eq("id", String(body.id || ""))
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    if (action === "delete_rfq") {
      const { error } = await db
        .from("mfg_rfqs")
        .delete()
        .eq("id", String(body.id || ""))
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    const DEFAULT_FOCUS_POLICY = {
      company_key: companyKey,
      enabled: true,
      shift_start: "08:00",
      shift_end: "17:00",
      work_days: [1, 2, 3, 4, 5, 6],
      social_grace_minutes: 10,
      strict_phone_only: false,
      allow_whatsapp: true,
      blocked_packages: [
        "com.instagram.android",
        "com.google.android.youtube",
        "com.facebook.katana",
        "com.facebook.orca",
        "com.zhiliaoapp.musically",
        "com.snapchat.android",
        "com.twitter.android",
        "com.reddit.frontpage",
      ],
    };

    if (action === "get_focus_policy") {
      const { data, error } = await db
        .from("mfg_focus_policies")
        .select("*")
        .eq("company_key", companyKey)
        .maybeSingle();
      if (error) throw error;
      return jsonResp({ policy: data || DEFAULT_FOCUS_POLICY });
    }

    if (action === "save_focus_policy") {
      const p = body.policy || {};
      const row = {
        company_key: companyKey,
        enabled: p.enabled !== false,
        shift_start: String(p.shift_start || "08:00"),
        shift_end: String(p.shift_end || "17:00"),
        work_days: Array.isArray(p.work_days) ? p.work_days.map(Number) : [1, 2, 3, 4, 5, 6],
        social_grace_minutes: Math.max(0, Math.min(120, Math.round(Number(p.social_grace_minutes ?? 10)))),
        strict_phone_only: Boolean(p.strict_phone_only),
        allow_whatsapp: p.allow_whatsapp !== false,
        blocked_packages: Array.isArray(p.blocked_packages)
          ? p.blocked_packages.map(String)
          : DEFAULT_FOCUS_POLICY.blocked_packages,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await db
        .from("mfg_focus_policies")
        .upsert(row, { onConflict: "company_key" })
        .select("*")
        .single();
      if (error) throw error;
      return jsonResp({ policy: data });
    }

    if (action === "report_focus_telemetry") {
      const t = body.telemetry || {};
      const todayIso = new Date().toISOString().slice(0, 10);
      const workerName =
        String(t.worker_name || workerRow?.worker_name || verifiedEmail.split("@")[0] || "Operator");
      const row = {
        company_key: companyKey,
        worker_email: verifiedEmail,
        worker_name: workerName,
        log_date: String(t.log_date || todayIso),
        social_minutes_today: Math.max(0, Number(t.social_minutes_today) || 0),
        paused_now: Boolean(t.paused_now),
        guard_active: t.guard_active !== false,
        tamper_alert: Boolean(t.tamper_alert),
        tamper_reason: String(t.tamper_reason || ""),
        package_breakdown: t.package_breakdown && typeof t.package_breakdown === "object" ? t.package_breakdown : {},
        device_model: String(t.device_model || ""),
        last_sync_at: new Date().toISOString(),
      };
      const { data, error } = await db
        .from("mfg_worker_focus_logs")
        .upsert(row, { onConflict: "company_key,worker_email,log_date" })
        .select("*")
        .single();
      if (error) throw error;
      return jsonResp({ log: data });
    }

    if (action === "fetch_focus_overview") {
      const [polRes, logsRes] = await Promise.all([
        db.from("mfg_focus_policies").select("*").eq("company_key", companyKey).maybeSingle(),
        db
          .from("mfg_worker_focus_logs")
          .select("*")
          .eq("company_key", companyKey)
          .order("log_date", { ascending: false })
          .order("last_sync_at", { ascending: false })
          .limit(100),
      ]);
      if (polRes.error) throw polRes.error;
      if (logsRes.error) throw logsRes.error;
      return jsonResp({
        policy: polRes.data || DEFAULT_FOCUS_POLICY,
        logs: logsRes.data || [],
      });
    }

    if (action === "get_part_reference") {
      const partNo = String(body.partNo || "").trim();
      if (!partNo) {
        return jsonResp({ drawing: null, imageUrl: "", balloons: [] });
      }
      const { data: drw, error: drwErr } = await db
        .from("ppap_drawings")
        .select("id, part_no, part_name, drawing_rev, material, rendered_image_path, ballooned_image_path, updated_at")
        .ilike("part_no", partNo)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (drwErr) throw drwErr;
      if (!drw) {
        return jsonResp({ drawing: null, imageUrl: "", balloons: [] });
      }

      const { data: bRows } = await db
        .from("ppap_balloons")
        .select("balloon_no, parameter, specification, min_val, max_val, measuring_method, ctq, operation_no, operation_name, is_visual")
        .eq("drawing_id", drw.id)
        .order("sort_order", { ascending: true });

      let imageUrl = "";
      const imgPath = String(drw.ballooned_image_path || drw.rendered_image_path || "").trim();
      if (imgPath) {
        if (imgPath.startsWith("http://") || imgPath.startsWith("https://") || imgPath.startsWith("data:")) {
          imageUrl = imgPath;
        } else {
          const { data: signed } = await db.storage
            .from("ppap-drawings")
            .createSignedUrl(imgPath, 3600);
          imageUrl = signed?.signedUrl || "";
        }
      }

      return jsonResp({
        drawing: drw,
        imageUrl,
        balloons: bRows || [],
      });
    }

    if (action === "save_raw_material_inspection") {
      const r = body.lot || {};
      const cleanGrn = String(r.grn_number || "").trim();
      if (!cleanGrn) return jsonResp({ error: "GRN Number is required." }, 400);
      const row = {
        company_key: companyKey,
        grn_number: cleanGrn,
        heat_lot_no: String(r.heat_lot_no || "").trim(),
        supplier_name: String(r.supplier_name || "").trim(),
        po_id: r.po_id || null,
        po_number: String(r.po_number || "").trim(),
        part_no: String(r.part_no || "").trim(),
        material_grade: String(r.material_grade || "").trim(),
        received_qty: Math.max(0, Math.round(Number(r.received_qty) || 0)),
        accepted_qty: Math.max(0, Math.round(Number(r.accepted_qty) || 0)),
        rejected_qty: Math.max(0, Math.round(Number(r.rejected_qty) || 0)),
        received_date: r.received_date || new Date().toISOString().slice(0, 10),
        mtc_verified: Boolean(r.mtc_verified),
        mtc_ref_no: String(r.mtc_ref_no || "").trim(),
        chemical_ok: Boolean(r.chemical_ok),
        hardness_spec: String(r.hardness_spec || "").trim(),
        hardness_actual: String(r.hardness_actual || "").trim(),
        visual_ok: Boolean(r.visual_ok),
        dimensional_ok: Boolean(r.dimensional_ok),
        dimensional_checks: Array.isArray(r.dimensional_checks) ? r.dimensional_checks : [],
        status: String(r.status || "pending"),
        inspector_name: String(r.inspector_name || "").trim(),
        remarks: String(r.remarks || "").trim(),
        inspected_at: new Date().toISOString(),
      };
      if (r.id) {
        const { data, error } = await db
          .from("mfg_raw_material_inspections")
          .update(row)
          .eq("id", String(r.id))
          .eq("company_key", companyKey)
          .select("*")
          .single();
        if (error) throw error;
        return jsonResp({ lot: data });
      }
      const { data, error } = await db
        .from("mfg_raw_material_inspections")
        .insert(row)
        .select("*")
        .single();
      if (error) throw error;
      return jsonResp({ lot: data });
    }

    if (action === "delete_raw_material_inspection") {
      const id = String(body.id || "");
      const { error } = await db
        .from("mfg_raw_material_inspections")
        .delete()
        .eq("id", id)
        .eq("company_key", companyKey);
      if (error) throw error;
      return jsonResp({ ok: true });
    }

    return jsonResp({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return jsonResp({ error: err instanceof Error ? err.message : String(err) }, 401);
  }
});
