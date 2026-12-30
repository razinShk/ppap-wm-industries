import { WM_COMPANY_KEY } from './supabase';
import { getClerkSessionToken } from './adminTelemetry';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

async function callMfgApi<T = any>(payload: Record<string, any>): Promise<T> {
  const token = await getClerkSessionToken();
  if (!token) {
    throw new Error('Authentication required: please sign in to access Factory OS.');
  }
  const res = await fetch(`${supabaseUrl}/functions/v1/mfg-factory-api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Factory OS API error (${res.status})`);
  }
  return json as T;
}

export interface MfgMachine {
  id: string;
  company_key: string;
  machine_code: string;
  machine_name: string;
  machine_type: string;
  capabilities: Record<string, any>;
  shift_hours_per_day: number;
  efficiency_pct: number;
  hourly_rate: number;
  status: 'idle' | 'running' | 'maintenance' | 'offline';
  next_pm_date?: string | null;
  created_at?: string;
}

export interface MfgPurchaseOrder {
  id: string;
  company_key: string;
  po_number: string;
  customer_name: string;
  part_no: string;
  part_name: string;
  drawing_id?: string | null;
  quantity: number;
  material_spec: string;
  material_lead_days: number;
  outsource_days: number;
  requested_date?: string | null;
  promised_ship_date?: string | null;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'quoted' | 'scheduled' | 'in_production' | 'completed' | 'dispatched';
  notes: string;
  created_at?: string;
}

export interface MfgWorkOrder {
  id: string;
  company_key: string;
  po_id: string;
  wo_number: string;
  part_no: string;
  batch_qty: number;
  completed_qty: number;
  scrap_qty: number;
  pfd_steps: any[];
  status: 'planned' | 'in_progress' | 'completed';
  created_at?: string;
}

export interface MfgWorker {
  id: string;
  company_key: string;
  worker_name: string;
  email: string;
  role: 'operator' | 'supervisor' | 'qa';
  primary_machine_code: string;
  active: boolean;
  created_at?: string;
}

export interface MfgWhoAmI {
  approved: boolean;
  role: 'owner' | 'operator' | 'supervisor' | 'qa' | 'guest';
  companyKey: string;
  worker: MfgWorker | null;
}

export interface MfgScheduleSlot {
  id: string;
  company_key: string;
  work_order_id: string;
  machine_id: string | null;
  assigned_worker?: string;
  worker_instructions?: string;
  op_no: string;
  operation_name: string;
  est_setup_mins: number;
  est_cycle_mins_per_pc: number;
  planned_start: string;
  planned_end: string;
  actual_start?: string | null;
  actual_end?: string | null;
  status: 'scheduled' | 'setup' | 'running' | 'paused' | 'completed';
  routing_reason: string;
}

export interface MfgCtqLogItem {
  id: string;
  at: string;
  atIso?: string;
  pieceNo: number;
  reading: string;
  status: 'PASS' | 'FAIL';
  characteristic: string;
  minSpec?: number | null;
  maxSpec?: number | null;
  isFirstPiece?: boolean;
}

export interface MfgWorkerTimeLog {
  id: string;
  company_key: string;
  schedule_slot_id: string;
  worker_name: string;
  worker_expected_setup_mins?: number | null;
  worker_expected_cycle_mins?: number | null;
  actual_setup_mins?: number | null;
  actual_cycle_mins?: number | null;
  good_qty: number;
  scrap_qty: number;
  downtime_mins: number;
  downtime_reason: string;
  notes: string;
  ctq_logs?: MfgCtqLogItem[];
  scrap_reasons?: Record<string, number>;
  first_piece_approved?: boolean;
  insert_changes?: number;
  logged_at?: string;
}

export interface MfgTimeBenchmark {
  id: string;
  company_key: string;
  part_family: string;
  operation_type: string;
  machine_type: string;
  material_grade: string;
  avg_setup_mins: number;
  avg_cycle_mins: number;
  sample_count: number;
  updated_at?: string;
}

export interface MfgRawDimCheck {
  param: string;
  spec: string;
  actual: string;
  status: 'PASS' | 'FAIL';
}

export interface MfgRawMaterialInspection {
  id: string;
  company_key: string;
  grn_number: string;
  heat_lot_no: string;
  supplier_name: string;
  po_id?: string | null;
  po_number: string;
  part_no: string;
  material_grade: string;
  received_qty: number;
  accepted_qty: number;
  rejected_qty: number;
  received_date: string;
  mtc_verified: boolean;
  mtc_ref_no: string;
  chemical_ok: boolean;
  hardness_spec: string;
  hardness_actual: string;
  visual_ok: boolean;
  dimensional_ok: boolean;
  dimensional_checks: MfgRawDimCheck[];
  status: 'pending' | 'approved' | 'conditional' | 'rejected';
  inspector_name: string;
  remarks: string;
  inspected_at?: string;
}

export interface FactoryOsState {
  machines: MfgMachine[];
  purchaseOrders: MfgPurchaseOrder[];
  workOrders: MfgWorkOrder[];
  scheduleSlots: MfgScheduleSlot[];
  workerLogs: MfgWorkerTimeLog[];
  benchmarks: MfgTimeBenchmark[];
  workers: MfgWorker[];
  rawMaterialLots?: MfgRawMaterialInspection[];
}

export async function fetchMfgWhoAmI(opts: {
  token?: string | null;
  email?: string;
  fullName?: string;
}): Promise<MfgWhoAmI> {
  const token = opts.token || (await getClerkSessionToken());
  if (!token) {
    return { approved: false, role: 'guest', companyKey: '', worker: null };
  }
  const res = await fetch(`${supabaseUrl}/functions/v1/mfg-factory-api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({
      action: 'who_am_i',
      email: opts.email || '',
      fullName: opts.fullName || '',
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { approved: false, role: 'guest', companyKey: '', worker: null };
  }
  return {
    approved: Boolean(json.approved),
    role: json.role || 'owner',
    companyKey: String(json.companyKey || ''),
    worker: (json.worker as MfgWorker) || null,
  };
}

export async function assignScheduleSlot(opts: {
  slotId: string;
  machineId?: string | null;
  assignedWorker?: string;
  workerInstructions?: string;
  opNo?: string;
  operationName?: string;
  plannedStart?: string;
  plannedEnd?: string;
  estSetupMins?: number;
  estCycleMinsPerPc?: number;
  status?: MfgScheduleSlot['status'];
  routingReason?: string;
}): Promise<void> {
  await callMfgApi({ action: 'assign_slot', ...opts });
}

export async function addMfgWorker(
  worker: Omit<MfgWorker, 'id' | 'company_key' | 'created_at'>
): Promise<MfgWorker> {
  const res = await callMfgApi<{ worker: MfgWorker }>({ action: 'add_worker', worker });
  return res.worker;
}

export async function updateMfgWorker(
  id: string,
  patch: Partial<Pick<MfgWorker, 'worker_name' | 'email' | 'role' | 'primary_machine_code' | 'active'>>
): Promise<void> {
  await callMfgApi({ action: 'update_worker', id, patch });
}

export async function deleteMfgWorker(id: string): Promise<void> {
  await callMfgApi({ action: 'delete_worker', id });
}

export async function saveRawMaterialInspection(
  lot: Partial<MfgRawMaterialInspection> & { grn_number: string }
): Promise<MfgRawMaterialInspection> {
  const res = await callMfgApi<{ lot: MfgRawMaterialInspection }>({
    action: 'save_raw_material_inspection',
    lot,
  });
  return res.lot;
}

export async function deleteRawMaterialInspection(id: string): Promise<void> {
  await callMfgApi({ action: 'delete_raw_material_inspection', id });
}

export async function fetchFactoryOsState(_companyKey: string = WM_COMPANY_KEY): Promise<FactoryOsState> {
  return await callMfgApi<FactoryOsState>({ action: 'fetch_state' });
}

export async function addMfgMachine(
  machine: Omit<MfgMachine, 'id' | 'company_key' | 'created_at'>,
  _companyKey: string = WM_COMPANY_KEY
): Promise<MfgMachine> {
  const res = await callMfgApi<{ machine: MfgMachine }>({ action: 'add_machine', machine });
  return res.machine;
}

export async function updateMfgMachine(
  id: string,
  patch: Partial<
    Pick<
      MfgMachine,
      | 'machine_code'
      | 'machine_name'
      | 'machine_type'
      | 'shift_hours_per_day'
      | 'efficiency_pct'
      | 'hourly_rate'
      | 'status'
      | 'next_pm_date'
    >
  >
): Promise<void> {
  await callMfgApi({ action: 'update_machine', id, patch });
}

export async function deleteMfgMachine(id: string): Promise<void> {
  await callMfgApi({ action: 'delete_machine', id });
}

export async function seedStarterMachines(_companyKey: string = WM_COMPANY_KEY): Promise<void> {
  await callMfgApi({ action: 'seed_starter_machines' });
}

export interface PlannedOperationInput {
  opNo: string;
  operationName: string;
  machineType: string;
  estSetupMins: number;
  estCycleMinsPerPc: number;
  overrideMachineId?: string;
  assignedWorker?: string;
}

export interface SimulatedOpSlot {
  opNo: string;
  operationName: string;
  machineType: string;
  recommendedMachine: MfgMachine | null;
  defaultMachine: MfgMachine | null;
  assignedWorker?: string;
  estSetupMins: number;
  estCycleMinsPerPc: number;
  totalHours: number;
  plannedStart: Date;
  plannedEnd: Date;
  defaultEnd: Date;
  hoursSaved: number;
  routingReason: string;
}

export interface OrderAtpSimulation {
  ops: SimulatedOpSlot[];
  materialReadyAt: Date;
  estimatedShipDate: Date;
  defaultShipDate: Date;
  daysSavedByAi: number;
  totalMachiningHours: number;
  confidencePct: number;
  benchmarkSamples: number;
}

export interface MachineCalendarConfig {
  skipSundays?: boolean;
  pmBlockHours?: number;
  overtimeExtraHoursPerDay?: number;
}

function addWorkingHours(
  start: Date,
  hours: number,
  shiftHoursPerDay: number,
  opts?: { skipSundays?: boolean; pmDateIso?: string | null; pmBlockHours?: number }
): Date {
  const safeShift = Math.max(4, Math.min(24, shiftHoursPerDay || 16));
  const skipSundays = opts?.skipSundays ?? true;
  const pmBlock = Math.max(0, opts?.pmBlockHours ?? 4);
  const pmDayKey = opts?.pmDateIso ? opts.pmDateIso.slice(0, 10) : null;

  let remaining = Math.max(0, hours);
  const out = new Date(start.getTime());

  // Advance day-by-day respecting Sundays & PM maintenance blackout hours
  let guard = 0;
  while (remaining > 0.01 && guard < 365) {
    guard += 1;
    if (skipSundays && out.getDay() === 0) {
      out.setDate(out.getDate() + 1);
      out.setHours(8, 0, 0, 0);
      continue;
    }
    const dayKey = out.toISOString().slice(0, 10);
    const availToday = Math.max(2, safeShift - (pmDayKey && dayKey === pmDayKey ? pmBlock : 0));
    if (remaining <= availToday) {
      out.setTime(out.getTime() + remaining * 3600 * 1000);
      remaining = 0;
    } else {
      remaining -= availToday;
      out.setDate(out.getDate() + 1);
      out.setHours(8, 0, 0, 0);
    }
  }
  return out;
}

function machineMatchesType(m: MfgMachine, targetType: string): boolean {
  const mLow = `${m.machine_type} ${m.machine_name}`.toLowerCase();
  const tLow = targetType.toLowerCase();
  if (tLow.includes('hmc') || tLow.includes('cross') || tLow.includes('mill')) {
    return mLow.includes('hmc') || mLow.includes('mill');
  }
  if (tLow.includes('vmc') || tLow.includes('drill') || tLow.includes('tap')) {
    return mLow.includes('vmc') || mLow.includes('drill') || mLow.includes('hmc');
  }
  if (tLow.includes('hard') || tLow.includes('heat') || tLow.includes('outsource')) {
    return mLow.includes('hard') || mLow.includes('heat') || mLow.includes('outsource');
  }
  if (tLow.includes('turn') || tLow.includes('lathe') || tLow.includes('cnc') || tLow.includes('face') || tLow.includes('bore')) {
    return mLow.includes('turn') || mLow.includes('cnc');
  }
  return true;
}

function getMachineFreeAfter(machineId: string, slots: MfgScheduleSlot[], floorTime: Date): Date {
  let latest = floorTime.getTime();
  for (const s of slots) {
    if (s.machine_id !== machineId || s.status === 'completed') continue;
    const endMs = new Date(s.planned_end).getTime();
    if (Number.isFinite(endMs) && endMs > latest) {
      latest = endMs;
    }
  }
  return new Date(latest);
}

/**
 * Finite-Capacity ATP & Dynamic Machine Routing Simulator.
 * Scores capable machines by availability + OEE efficiency and computes exact ship date.
 */
export function simulateOrderAtp(opts: {
  quantity: number;
  materialLeadDays: number;
  outsourceDays: number;
  operations: PlannedOperationInput[];
  machines: MfgMachine[];
  existingSlots: MfgScheduleSlot[];
  benchmarks: MfgTimeBenchmark[];
  useAiFastestRouting: boolean;
  calendar?: MachineCalendarConfig;
}): OrderAtpSimulation {
  const skipSundays = opts.calendar?.skipSundays ?? true;
  const pmBlockHours = opts.calendar?.pmBlockHours ?? 4;
  const overtimeExtra = opts.calendar?.overtimeExtraHoursPerDay ?? 0;
  const now = new Date();
  const materialReadyAt = new Date(now.getTime() + Math.max(0, opts.materialLeadDays) * 86400 * 1000);
  const activeMachines = opts.machines.filter((m) => m.status !== 'offline' && m.status !== 'maintenance');

  let cursor = new Date(materialReadyAt.getTime());
  let defaultCursor = new Date(materialReadyAt.getTime());
  const virtualSlots = [...opts.existingSlots];
  const simulatedOps: SimulatedOpSlot[] = [];
  let totalMachiningHours = 0;
  let benchmarkSamples = 0;

  for (const op of opts.operations) {
    // Apply calibrated worker benchmark if available
    const bench = opts.benchmarks.find(
      (b) =>
        b.operation_type.toLowerCase().includes(op.operationName.toLowerCase().slice(0, 6)) ||
        op.operationName.toLowerCase().includes(b.operation_type.toLowerCase().slice(0, 6))
    );
    const setupMins = bench ? Math.round((op.estSetupMins + bench.avg_setup_mins) / 2) : op.estSetupMins;
    const cycleMins = bench ? +((op.estCycleMinsPerPc + bench.avg_cycle_mins) / 2).toFixed(2) : op.estCycleMinsPerPc;
    if (bench) benchmarkSamples += bench.sample_count || 1;

    const capable = activeMachines.filter((m) => machineMatchesType(m, op.machineType));
    const pool = capable.length > 0 ? capable : activeMachines;
    const defaultMachine = pool[0] || null;

    // Evaluate default machine finish time
    const defEff = Math.max(50, defaultMachine?.efficiency_pct || 85) / 100;
    const defHours = +((setupMins / 60) + ((opts.quantity * cycleMins) / 60) / defEff).toFixed(2);
    const defStart = defaultMachine
      ? getMachineFreeAfter(defaultMachine.id, virtualSlots, defaultCursor)
      : new Date(defaultCursor.getTime());
    const defEnd = addWorkingHours(
      defStart,
      defHours,
      (defaultMachine?.shift_hours_per_day || 16) + overtimeExtra,
      { skipSundays, pmDateIso: defaultMachine?.next_pm_date, pmBlockHours }
    );

    // Evaluate all capable machines to find fastest finish (AI Dynamic Routing)
    let bestMachine = defaultMachine;
    let bestStart = defStart;
    let bestEnd = defEnd;
    let bestHours = defHours;

    const overrideMach = op.overrideMachineId
      ? activeMachines.find((m) => m.id === op.overrideMachineId) || null
      : null;

    if (overrideMach) {
      const eff = Math.max(50, overrideMach.efficiency_pct || 85) / 100;
      const hrs = +((setupMins / 60) + ((opts.quantity * cycleMins) / 60) / eff).toFixed(2);
      bestMachine = overrideMach;
      bestStart = getMachineFreeAfter(overrideMach.id, virtualSlots, cursor);
      bestEnd = addWorkingHours(bestStart, hrs, (overrideMach.shift_hours_per_day || 16) + overtimeExtra, {
        skipSundays,
        pmDateIso: overrideMach.next_pm_date,
        pmBlockHours,
      });
      bestHours = hrs;
    } else if (opts.useAiFastestRouting && pool.length > 1) {
      for (const m of pool) {
        const eff = Math.max(50, m.efficiency_pct || 85) / 100;
        const hrs = +((setupMins / 60) + ((opts.quantity * cycleMins) / 60) / eff).toFixed(2);
        const st = getMachineFreeAfter(m.id, virtualSlots, cursor);
        const en = addWorkingHours(st, hrs, (m.shift_hours_per_day || 16) + overtimeExtra, {
          skipSundays,
          pmDateIso: m.next_pm_date,
          pmBlockHours,
        });
        if (en.getTime() < bestEnd.getTime()) {
          bestMachine = m;
          bestStart = st;
          bestEnd = en;
          bestHours = hrs;
        }
      }
    } else if (defaultMachine) {
      bestStart = getMachineFreeAfter(defaultMachine.id, virtualSlots, cursor);
      bestEnd = addWorkingHours(
        bestStart,
        defHours,
        (defaultMachine.shift_hours_per_day || 16) + overtimeExtra,
        { skipSundays, pmDateIso: defaultMachine.next_pm_date, pmBlockHours }
      );
      bestHours = defHours;
    }

    const hoursSaved = Math.max(0, +((defEnd.getTime() - bestEnd.getTime()) / 3600000).toFixed(1));
    const routingReason = overrideMach
      ? `Owner assigned to ${overrideMach.machine_code}`
      : bestMachine && defaultMachine && bestMachine.id !== defaultMachine.id
        ? `AI rerouted from ${defaultMachine.machine_code} to ${bestMachine.machine_code} (${bestMachine.efficiency_pct}% OEE, saves ${hoursSaved}h)`
        : bestMachine
          ? `Scheduled on ${bestMachine.machine_code} (${bestMachine.efficiency_pct}% OEE)`
          : 'Unassigned (add machine in Machine Master)';

    simulatedOps.push({
      opNo: op.opNo,
      operationName: op.operationName,
      machineType: op.machineType,
      recommendedMachine: bestMachine,
      defaultMachine,
      assignedWorker: op.assignedWorker || '',
      estSetupMins: setupMins,
      estCycleMinsPerPc: cycleMins,
      totalHours: bestHours,
      plannedStart: bestStart,
      plannedEnd: bestEnd,
      defaultEnd: defEnd,
      hoursSaved,
      routingReason,
    });

    if (bestMachine) {
      virtualSlots.push({
        id: `sim-${op.opNo}`,
        company_key: bestMachine.company_key,
        work_order_id: 'sim',
        machine_id: bestMachine.id,
        op_no: op.opNo,
        operation_name: op.operationName,
        est_setup_mins: setupMins,
        est_cycle_mins_per_pc: cycleMins,
        planned_start: bestStart.toISOString(),
        planned_end: bestEnd.toISOString(),
        status: 'scheduled',
        routing_reason: routingReason,
      });
    }

    cursor = new Date(bestEnd.getTime());
    defaultCursor = new Date(defEnd.getTime());
    totalMachiningHours += bestHours;
  }

  // Add outsource/hardening days + 0.5 day Final PDI & Packing buffer
  const extraMs = (Math.max(0, opts.outsourceDays) + 0.5) * 86400 * 1000;
  const estimatedShipDate = new Date(cursor.getTime() + extraMs);
  const defaultShipDate = new Date(defaultCursor.getTime() + extraMs);
  const daysSavedByAi = Math.max(
    0,
    +((defaultShipDate.getTime() - estimatedShipDate.getTime()) / 86400000).toFixed(1)
  );
  const confidencePct = Math.min(98, 78 + Math.min(20, benchmarkSamples * 2));

  return {
    ops: simulatedOps,
    materialReadyAt,
    estimatedShipDate,
    defaultShipDate,
    daysSavedByAi,
    totalMachiningHours: +totalMachiningHours.toFixed(1),
    confidencePct,
    benchmarkSamples,
  };
}

export async function confirmPurchaseOrderAndSchedule(opts: {
  companyKey: string;
  poNumber: string;
  customerName: string;
  partNo: string;
  partName: string;
  quantity: number;
  materialSpec: string;
  materialLeadDays: number;
  outsourceDays: number;
  priority: MfgPurchaseOrder['priority'];
  notes: string;
  simulation: OrderAtpSimulation;
}): Promise<{ po: MfgPurchaseOrder; wo: MfgWorkOrder }> {
  const promisedIso = opts.simulation.estimatedShipDate.toISOString().slice(0, 10);
  return await callMfgApi<{ po: MfgPurchaseOrder; wo: MfgWorkOrder }>({
    action: 'confirm_po',
    poNumber: opts.poNumber,
    customerName: opts.customerName,
    partNo: opts.partNo,
    partName: opts.partName,
    quantity: opts.quantity,
    materialSpec: opts.materialSpec,
    materialLeadDays: opts.materialLeadDays,
    outsourceDays: opts.outsourceDays,
    promisedShipDate: promisedIso,
    priority: opts.priority,
    notes: opts.notes,
    ops: opts.simulation.ops.map((o) => ({
      opNo: o.opNo,
      operationName: o.operationName,
      machineId: o.recommendedMachine?.id || null,
      machineCode: o.recommendedMachine?.machine_code || '',
      assignedWorker: o.assignedWorker || '',
      estSetupMins: o.estSetupMins,
      estCycleMinsPerPc: o.estCycleMinsPerPc,
      plannedStart: o.plannedStart.toISOString(),
      plannedEnd: o.plannedEnd.toISOString(),
      routingReason: o.routingReason,
    })),
  });
}

export async function updatePurchaseOrder(
  poId: string,
  patch: Partial<Pick<MfgPurchaseOrder, 'status' | 'priority' | 'quantity' | 'promised_ship_date' | 'customer_name'>>
): Promise<void> {
  await callMfgApi({ action: 'update_po', poId, patch });
}

export async function deletePurchaseOrder(poId: string): Promise<void> {
  await callMfgApi({ action: 'delete_po', poId });
}

export async function updateScheduleSlotStatus(
  slotId: string,
  status: MfgScheduleSlot['status']
): Promise<void> {
  await callMfgApi({ action: 'update_slot_status', slotId, status });
}

export async function rerouteScheduleSlot(
  slotId: string,
  newMachineId: string,
  newStart: Date,
  newEnd: Date,
  reason: string
): Promise<void> {
  await callMfgApi({
    action: 'reroute_slot',
    slotId,
    newMachineId,
    newStart: newStart.toISOString(),
    newEnd: newEnd.toISOString(),
    reason,
  });
}

export async function logWorkerTimeAndCalibrate(opts: {
  companyKey: string;
  slot: MfgScheduleSlot;
  partFamily: string;
  machineType: string;
  materialGrade: string;
  workerName: string;
  workerExpectedSetupMins: number;
  workerExpectedCycleMins: number;
  actualSetupMins: number;
  actualCycleMins: number;
  goodQty: number;
  scrapQty: number;
  downtimeMins: number;
  downtimeReason: string;
  notes: string;
  ctqLogs?: MfgCtqLogItem[];
  scrapReasons?: Record<string, number>;
  firstPieceApproved?: boolean;
  insertChanges?: number;
  markCompleted: boolean;
}): Promise<void> {
  await callMfgApi({
    action: 'log_worker_time',
    slot: opts.slot,
    partFamily: opts.partFamily,
    machineType: opts.machineType,
    materialGrade: opts.materialGrade,
    workerName: opts.workerName,
    workerExpectedSetupMins: opts.workerExpectedSetupMins,
    workerExpectedCycleMins: opts.workerExpectedCycleMins,
    actualSetupMins: opts.actualSetupMins,
    actualCycleMins: opts.actualCycleMins,
    goodQty: opts.goodQty,
    scrapQty: opts.scrapQty,
    downtimeMins: opts.downtimeMins,
    downtimeReason: opts.downtimeReason,
    notes: opts.notes,
    ctqLogs: opts.ctqLogs || [],
    scrapReasons: opts.scrapReasons || {},
    firstPieceApproved: Boolean(opts.firstPieceApproved),
    insertChanges: opts.insertChanges || 0,
    markCompleted: opts.markCompleted,
  });
}

// ============================================================
// RFQ Quote Persistence & Pipeline (mfg_rfqs)
// ============================================================

export type MfgRfqStatus = 'draft' | 'sent' | 'negotiation' | 'won' | 'lost';

export interface MfgRfqRecord {
  id: string;
  company_key: string;
  quote_no: string;
  revision: number;
  status: MfgRfqStatus;
  customer_name: string;
  part_no: string;
  part_name: string;
  material: string;
  rfq_qty: number;
  currency: 'INR' | 'USD';
  unit_price: number;
  total_price: number;
  nre_total: number;
  est_ship_date?: string | null;
  payload: Record<string, any>;
  created_at?: string;
  updated_at?: string;
}

export async function listMfgRfqs(_companyKey: string = WM_COMPANY_KEY): Promise<MfgRfqRecord[]> {
  const res = await callMfgApi<{ rfqs: MfgRfqRecord[] }>({ action: 'list_rfqs' });
  return res.rfqs || [];
}

export async function saveMfgRfq(
  record: Omit<MfgRfqRecord, 'id' | 'created_at' | 'updated_at'> & { id?: string | null }
): Promise<MfgRfqRecord> {
  const res = await callMfgApi<{ rfq: MfgRfqRecord }>({ action: 'save_rfq', record });
  return res.rfq;
}

export async function updateMfgRfqStatus(id: string, status: MfgRfqStatus): Promise<void> {
  await callMfgApi({ action: 'update_rfq_status', id, status });
}

export async function deleteMfgRfq(id: string): Promise<void> {
  await callMfgApi({ action: 'delete_rfq', id });
}

// ============================================================
// Deterministic What-If & Auto-Ripple Timetable Engine
// ============================================================

export type WhatIfActionType =
  | 'breakdown_ripple'
  | 'reroute_slot'
  | 'overtime'
  | 'rush_po'
  | 'balance_all';

export interface WhatIfAction {
  type: WhatIfActionType;
  machineCode?: string;
  targetMachineCode?: string;
  poNumber?: string;
  slotId?: string;
  hours?: number;
  reason?: string;
}

export interface SlotChangePreview {
  slotId: string;
  opNo: string;
  operationName: string;
  poNumber: string;
  partNo: string;
  oldMachineCode: string;
  newMachineId: string;
  newMachineCode: string;
  oldStart: string;
  oldEnd: string;
  newStart: string;
  newEnd: string;
  deltaHours: number;
  routingReason: string;
}

export interface WhatIfImpactResult {
  actionLabel: string;
  changes: SlotChangePreview[];
  affectedPos: Array<{
    poId: string;
    poNumber: string;
    oldShipDate: string;
    newShipDate: string;
    deltaHours: number;
  }>;
  netHoursSaved: number;
}

function slotDurationHours(slot: MfgScheduleSlot, wo?: MfgWorkOrder, machine?: MfgMachine): number {
  const raw = (new Date(slot.planned_end).getTime() - new Date(slot.planned_start).getTime()) / 3600000;
  if (Number.isFinite(raw) && raw > 0.25) return raw;
  const qty = wo?.batch_qty || 100;
  const eff = Math.max(50, machine?.efficiency_pct || 85) / 100;
  return +((slot.est_setup_mins / 60) + ((qty * slot.est_cycle_mins_per_pc) / 60) / eff).toFixed(2);
}

/**
 * Deterministically simulates a breakdown ripple, machine reroute, overtime boost,
 * PO rush, or full-fleet rebalance without mutating Supabase until the user clicks Apply.
 */
export function simulateWhatIfTimetable(
  state: FactoryOsState,
  action: WhatIfAction,
  calendar?: MachineCalendarConfig
): WhatIfImpactResult {
  const skipSundays = calendar?.skipSundays ?? true;
  const pmBlockHours = calendar?.pmBlockHours ?? 4;

  const activeSlots = state.scheduleSlots
    .filter((s) => s.status !== 'completed')
    .map((s) => ({ ...s }));
  const machinesById = new Map(state.machines.map((m) => [m.id, m]));
  const machinesByCode = new Map(state.machines.map((m) => [m.machine_code.toUpperCase(), m]));
  const woById = new Map(state.workOrders.map((w) => [w.id, w]));
  const poById = new Map(state.purchaseOrders.map((p) => [p.id, p]));

  const originalById = new Map(activeSlots.map((s) => [s.id, { ...s }]));
  const now = new Date();

  const resolveMachine = (code?: string) =>
    code ? machinesByCode.get(code.trim().toUpperCase()) || state.machines.find((m) => m.machine_code.toLowerCase().includes(code.trim().toLowerCase())) : undefined;

  let actionLabel = action.reason || 'Schedule Optimization';

  if (action.type === 'breakdown_ripple') {
    const delayHrs = Math.max(1, Number(action.hours) || 4);
    const targetM = resolveMachine(action.machineCode) || state.machines[0];
    actionLabel = `${targetM?.machine_code || 'Machine'} Breakdown (+${delayHrs}h ripple)`;

    if (targetM) {
      const mSlots = activeSlots
        .filter((s) => s.machine_id === targetM.id)
        .sort((a, b) => new Date(a.planned_start).getTime() - new Date(b.planned_start).getTime());

      // Check if an idle sibling machine can absorb later queued slots
      const sibling = state.machines.find(
        (m) =>
          m.id !== targetM.id &&
          m.machine_type === targetM.machine_type &&
          m.status !== 'offline' &&
          m.status !== 'maintenance'
      );

      let cursor = new Date(Math.max(now.getTime(), mSlots[0] ? new Date(mSlots[0].planned_start).getTime() : now.getTime()) + delayHrs * 3600000);

      for (let i = 0; i < mSlots.length; i++) {
        const s = mSlots[i];
        const wo = woById.get(s.work_order_id);
        const dur = slotDurationHours(s, wo, targetM);
        if (i > 0 && sibling) {
          const sibStart = getMachineFreeAfter(sibling.id, activeSlots.filter((x) => x.id !== s.id), now);
          const sibEnd = addWorkingHours(sibStart, dur, sibling.shift_hours_per_day, {
            skipSundays,
            pmDateIso: sibling.next_pm_date,
            pmBlockHours,
          });
          const curEnd = addWorkingHours(cursor, dur, targetM.shift_hours_per_day, {
            skipSundays,
            pmDateIso: targetM.next_pm_date,
            pmBlockHours,
          });
          if (sibEnd.getTime() < curEnd.getTime()) {
            s.machine_id = sibling.id;
            s.planned_start = sibStart.toISOString();
            s.planned_end = sibEnd.toISOString();
            s.routing_reason = `Auto-rerouted to ${sibling.machine_code} after ${targetM.machine_code} +${delayHrs}h breakdown`;
            continue;
          }
        }
        const st = new Date(Math.max(cursor.getTime(), new Date(s.planned_start).getTime() + delayHrs * 3600000));
        const en = addWorkingHours(st, dur, targetM.shift_hours_per_day, {
          skipSundays,
          pmDateIso: targetM.next_pm_date,
          pmBlockHours,
        });
        s.planned_start = st.toISOString();
        s.planned_end = en.toISOString();
        s.routing_reason = `Rippled +${delayHrs}h due to ${targetM.machine_code} breakdown`;
        cursor = new Date(en.getTime());
      }

      // Ripple downstream ops of affected Work Orders
      const touchedWos = new Set(mSlots.map((s) => s.work_order_id));
      for (const woId of touchedWos) {
        const woSlots = activeSlots
          .filter((s) => s.work_order_id === woId)
          .sort((a, b) => Number(a.op_no) - Number(b.op_no));
        for (let i = 1; i < woSlots.length; i++) {
          const prevEnd = new Date(woSlots[i - 1].planned_end).getTime();
          const curStart = new Date(woSlots[i].planned_start).getTime();
          if (curStart < prevEnd) {
            const m = woSlots[i].machine_id ? machinesById.get(woSlots[i].machine_id!) : undefined;
            const dur = slotDurationHours(woSlots[i], woById.get(woId), m);
            const st = new Date(prevEnd);
            const en = addWorkingHours(st, dur, m?.shift_hours_per_day || 16, {
              skipSundays,
              pmDateIso: m?.next_pm_date,
              pmBlockHours,
            });
            woSlots[i].planned_start = st.toISOString();
            woSlots[i].planned_end = en.toISOString();
            woSlots[i].routing_reason = `Downstream ripple after Op ${woSlots[i - 1].op_no} delay`;
          }
        }
      }
    }
  } else if (action.type === 'overtime') {
    const extraHrs = Math.max(2, Math.min(8, Number(action.hours) || 4));
    const targetM = resolveMachine(action.machineCode);
    actionLabel = targetM
      ? `Add +${extraHrs}h/day Overtime on ${targetM.machine_code}`
      : `Add +${extraHrs}h/day Plant-Wide Overtime`;

    const scopeMachines = targetM ? [targetM] : state.machines;
    for (const m of scopeMachines) {
      const mSlots = activeSlots
        .filter((s) => s.machine_id === m.id)
        .sort((a, b) => new Date(a.planned_start).getTime() - new Date(b.planned_start).getTime());
      let cursor = new Date(now.getTime());
      for (const s of mSlots) {
        const dur = slotDurationHours(s, woById.get(s.work_order_id), m);
        const st = new Date(Math.max(cursor.getTime(), Math.min(now.getTime(), new Date(s.planned_start).getTime())));
        const en = addWorkingHours(st, dur, (m.shift_hours_per_day || 16) + extraHrs, {
          skipSundays,
          pmDateIso: m.next_pm_date,
          pmBlockHours,
        });
        s.planned_start = st.toISOString();
        s.planned_end = en.toISOString();
        s.routing_reason = `Accelerated with +${extraHrs}h/day overtime on ${m.machine_code}`;
        cursor = new Date(en.getTime());
      }
    }
  } else if (action.type === 'reroute_slot') {
    const slot =
      activeSlots.find((s) => s.id === action.slotId) ||
      activeSlots.find((s) => {
        const curM = s.machine_id ? machinesById.get(s.machine_id) : undefined;
        return action.machineCode && curM?.machine_code.toUpperCase() === action.machineCode.toUpperCase();
      });
    const destM =
      resolveMachine(action.targetMachineCode) ||
      state.machines.find(
        (m) =>
          slot &&
          m.id !== slot.machine_id &&
          m.status !== 'offline' &&
          m.status !== 'maintenance' &&
          machineMatchesType(m, slot.operation_name)
      );
    actionLabel = `Reroute Op ${slot?.op_no || ''} → ${destM?.machine_code || 'Idle Machine'}`;
    if (slot && destM) {
      const dur = slotDurationHours(slot, woById.get(slot.work_order_id), destM);
      const st = getMachineFreeAfter(destM.id, activeSlots.filter((x) => x.id !== slot.id), now);
      const en = addWorkingHours(st, dur, destM.shift_hours_per_day, {
        skipSundays,
        pmDateIso: destM.next_pm_date,
        pmBlockHours,
      });
      slot.machine_id = destM.id;
      slot.planned_start = st.toISOString();
      slot.planned_end = en.toISOString();
      slot.routing_reason = action.reason || `Co-Pilot rerouted to ${destM.machine_code}`;
    }
  } else if (action.type === 'rush_po' || action.type === 'balance_all') {
    const targetPo = action.poNumber
      ? state.purchaseOrders.find((p) =>
          p.po_number.toLowerCase().includes(action.poNumber!.trim().toLowerCase())
        )
      : undefined;
    const rushWoIds = new Set(
      targetPo ? state.workOrders.filter((w) => w.po_id === targetPo.id).map((w) => w.id) : []
    );
    const extraOt = action.type === 'rush_po' ? Math.max(0, Number(action.hours) || 4) : 0;
    actionLabel =
      action.type === 'rush_po' && targetPo
        ? `Prioritize ${targetPo.po_number} (+${extraOt}h/d OT & Fastest Machines)`
        : 'Full-Fleet Dynamic Rebalance';

    // Sort slots: rushed PO first, then by planned_start & op_no
    const ordered = [...activeSlots].sort((a, b) => {
      const aRush = rushWoIds.has(a.work_order_id) ? 0 : 1;
      const bRush = rushWoIds.has(b.work_order_id) ? 0 : 1;
      if (aRush !== bRush) return aRush - bRush;
      if (a.work_order_id === b.work_order_id) return Number(a.op_no) - Number(b.op_no);
      return new Date(a.planned_start).getTime() - new Date(b.planned_start).getTime();
    });

    const placed: MfgScheduleSlot[] = [];
    const woEndCursor = new Map<string, Date>();

    for (const s of ordered) {
      const curM = s.machine_id ? machinesById.get(s.machine_id) : undefined;
      const capable = state.machines.filter(
        (m) =>
          m.status !== 'offline' &&
          m.status !== 'maintenance' &&
          (curM ? m.machine_type === curM.machine_type : machineMatchesType(m, s.operation_name))
      );
      const pool = capable.length > 0 ? capable : curM ? [curM] : state.machines;
      const floor = woEndCursor.get(s.work_order_id) || now;
      const isRushed = rushWoIds.has(s.work_order_id);

      let bestM = pool[0];
      let bestStart = floor;
      let bestEnd = new Date(floor.getTime() + 3600000);
      for (const m of pool) {
        const dur = slotDurationHours(s, woById.get(s.work_order_id), m);
        const st = getMachineFreeAfter(m.id, placed, floor);
        const en = addWorkingHours(st, dur, (m.shift_hours_per_day || 16) + (isRushed ? extraOt : 0), {
          skipSundays,
          pmDateIso: m.next_pm_date,
          pmBlockHours,
        });
        if (!bestM || en.getTime() < bestEnd.getTime()) {
          bestM = m;
          bestStart = st;
          bestEnd = en;
        }
      }
      if (bestM) {
        s.machine_id = bestM.id;
        s.planned_start = bestStart.toISOString();
        s.planned_end = bestEnd.toISOString();
        s.routing_reason = isRushed
          ? `Rushed on ${bestM.machine_code} (+${extraOt}h/d OT)`
          : `Rebalanced to fastest slot on ${bestM.machine_code}`;
        woEndCursor.set(s.work_order_id, bestEnd);
        placed.push(s);
      }
    }
  }

  // Compute exact slot diffs
  const changes: SlotChangePreview[] = [];
  for (const s of activeSlots) {
    const orig = originalById.get(s.id);
    if (!orig) continue;
    const changed =
      orig.machine_id !== s.machine_id ||
      Math.abs(new Date(orig.planned_end).getTime() - new Date(s.planned_end).getTime()) > 15 * 60000;
    if (!changed) continue;
    const wo = woById.get(s.work_order_id);
    const po = wo ? poById.get(wo.po_id) : undefined;
    const oldM = orig.machine_id ? machinesById.get(orig.machine_id) : undefined;
    const newM = s.machine_id ? machinesById.get(s.machine_id) : undefined;
    const deltaHours = +((new Date(s.planned_end).getTime() - new Date(orig.planned_end).getTime()) / 3600000).toFixed(1);
    changes.push({
      slotId: s.id,
      opNo: s.op_no,
      operationName: s.operation_name,
      poNumber: po?.po_number || wo?.wo_number || 'WO',
      partNo: wo?.part_no || '',
      oldMachineCode: oldM?.machine_code || '-',
      newMachineId: s.machine_id || '',
      newMachineCode: newM?.machine_code || '-',
      oldStart: orig.planned_start,
      oldEnd: orig.planned_end,
      newStart: s.planned_start,
      newEnd: s.planned_end,
      deltaHours,
      routingReason: s.routing_reason,
    });
  }

  // Compute PO-level ship date deltas
  const affectedPos: WhatIfImpactResult['affectedPos'] = [];
  for (const po of state.purchaseOrders) {
    const poWos = state.workOrders.filter((w) => w.po_id === po.id).map((w) => w.id);
    const origSlots = [...originalById.values()].filter((s) => poWos.includes(s.work_order_id));
    const nextSlots = activeSlots.filter((s) => poWos.includes(s.work_order_id));
    if (origSlots.length === 0 || nextSlots.length === 0) continue;
    const origMax = Math.max(...origSlots.map((s) => new Date(s.planned_end).getTime()));
    const nextMax = Math.max(...nextSlots.map((s) => new Date(s.planned_end).getTime()));
    const deltaHours = +((nextMax - origMax) / 3600000).toFixed(1);
    if (Math.abs(deltaHours) >= 0.5) {
      affectedPos.push({
        poId: po.id,
        poNumber: po.po_number,
        oldShipDate: new Date(origMax).toISOString().slice(0, 10),
        newShipDate: new Date(nextMax).toISOString().slice(0, 10),
        deltaHours,
      });
    }
  }

  const netHoursSaved = +(-affectedPos.reduce((acc, p) => acc + p.deltaHours, 0)).toFixed(1);
  return { actionLabel, changes, affectedPos, netHoursSaved };
}

export async function applyWhatIfTimetable(impact: WhatIfImpactResult): Promise<void> {
  await callMfgApi({
    action: 'apply_what_if',
    changes: impact.changes,
    affectedPos: impact.affectedPos,
  });
}
