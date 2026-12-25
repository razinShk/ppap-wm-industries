import { supabase, WM_COMPANY_KEY } from './supabase';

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

export interface MfgScheduleSlot {
  id: string;
  company_key: string;
  work_order_id: string;
  machine_id: string | null;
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

export interface FactoryOsState {
  machines: MfgMachine[];
  purchaseOrders: MfgPurchaseOrder[];
  workOrders: MfgWorkOrder[];
  scheduleSlots: MfgScheduleSlot[];
  workerLogs: MfgWorkerTimeLog[];
  benchmarks: MfgTimeBenchmark[];
}

export async function fetchFactoryOsState(companyKey: string = WM_COMPANY_KEY): Promise<FactoryOsState> {
  const key = companyKey || WM_COMPANY_KEY;
  const [mRes, poRes, woRes, slotRes, logRes, benchRes] = await Promise.all([
    supabase.from('mfg_machines').select('*').eq('company_key', key).order('machine_code'),
    supabase.from('mfg_purchase_orders').select('*').eq('company_key', key).order('created_at', { ascending: false }),
    supabase.from('mfg_work_orders').select('*').eq('company_key', key).order('created_at', { ascending: false }),
    supabase.from('mfg_schedule_slots').select('*').eq('company_key', key).order('planned_start'),
    supabase.from('mfg_worker_time_logs').select('*').eq('company_key', key).order('logged_at', { ascending: false }).limit(50),
    supabase.from('mfg_time_benchmarks').select('*').eq('company_key', key).order('updated_at', { ascending: false }),
  ]);

  return {
    machines: (mRes.data as MfgMachine[]) || [],
    purchaseOrders: (poRes.data as MfgPurchaseOrder[]) || [],
    workOrders: (woRes.data as MfgWorkOrder[]) || [],
    scheduleSlots: (slotRes.data as MfgScheduleSlot[]) || [],
    workerLogs: (logRes.data as MfgWorkerTimeLog[]) || [],
    benchmarks: (benchRes.data as MfgTimeBenchmark[]) || [],
  };
}

export async function addMfgMachine(
  machine: Omit<MfgMachine, 'id' | 'company_key' | 'created_at'>,
  companyKey: string = WM_COMPANY_KEY
): Promise<MfgMachine> {
  const { data, error } = await supabase
    .from('mfg_machines')
    .insert({ ...machine, company_key: companyKey || WM_COMPANY_KEY })
    .select('*')
    .single();
  if (error) throw error;
  return data as MfgMachine;
}

export async function deleteMfgMachine(id: string): Promise<void> {
  const { error } = await supabase.from('mfg_machines').delete().eq('id', id);
  if (error) throw error;
}

export async function seedStarterMachines(companyKey: string = WM_COMPANY_KEY): Promise<void> {
  const key = companyKey || WM_COMPANY_KEY;
  const starters = [
    {
      company_key: key,
      machine_code: 'CNC-01',
      machine_name: 'CNC Turning Center 1',
      machine_type: 'CNC Turning',
      capabilities: { maxChuckMm: 300, accuracyMm: 0.01 },
      shift_hours_per_day: 16,
      efficiency_pct: 88,
      hourly_rate: 850,
      status: 'idle',
    },
    {
      company_key: key,
      machine_code: 'CNC-02',
      machine_name: 'CNC Turning Center 2',
      machine_type: 'CNC Turning',
      capabilities: { maxChuckMm: 300, accuracyMm: 0.01 },
      shift_hours_per_day: 16,
      efficiency_pct: 92,
      hourly_rate: 900,
      status: 'idle',
    },
    {
      company_key: key,
      machine_code: 'HMC-01',
      machine_name: 'HMC Horizontal Milling 1',
      machine_type: 'HMC Milling',
      capabilities: { axes: 4, accuracyMm: 0.01 },
      shift_hours_per_day: 16,
      efficiency_pct: 86,
      hourly_rate: 1200,
      status: 'idle',
    },
    {
      company_key: key,
      machine_code: 'VMC-01',
      machine_name: 'VMC Drilling & Tapping 1',
      machine_type: 'VMC / Drilling',
      capabilities: { axes: 3, accuracyMm: 0.02 },
      shift_hours_per_day: 16,
      efficiency_pct: 90,
      hourly_rate: 750,
      status: 'idle',
    },
    {
      company_key: key,
      machine_code: 'HT-OUT',
      machine_name: 'Induction Hardening (Outsource)',
      machine_type: 'Heat Treatment',
      capabilities: { outsourced: true },
      shift_hours_per_day: 24,
      efficiency_pct: 95,
      hourly_rate: 0,
      status: 'idle',
    },
  ];
  const { error } = await supabase.from('mfg_machines').insert(starters);
  if (error) throw error;
}

export interface PlannedOperationInput {
  opNo: string;
  operationName: string;
  machineType: string;
  estSetupMins: number;
  estCycleMinsPerPc: number;
}

export interface SimulatedOpSlot {
  opNo: string;
  operationName: string;
  machineType: string;
  recommendedMachine: MfgMachine | null;
  defaultMachine: MfgMachine | null;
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

function addWorkingHours(start: Date, hours: number, shiftHoursPerDay: number): Date {
  const safeShift = Math.max(4, Math.min(24, shiftHoursPerDay || 16));
  const fullDays = Math.floor(hours / safeShift);
  const remHours = hours - fullDays * safeShift;
  const out = new Date(start.getTime());
  out.setDate(out.getDate() + fullDays);
  out.setTime(out.getTime() + remHours * 3600 * 1000);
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
}): OrderAtpSimulation {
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
    const defEnd = addWorkingHours(defStart, defHours, defaultMachine?.shift_hours_per_day || 16);

    // Evaluate all capable machines to find fastest finish (AI Dynamic Routing)
    let bestMachine = defaultMachine;
    let bestStart = defStart;
    let bestEnd = defEnd;
    let bestHours = defHours;

    if (opts.useAiFastestRouting && pool.length > 1) {
      for (const m of pool) {
        const eff = Math.max(50, m.efficiency_pct || 85) / 100;
        const hrs = +((setupMins / 60) + ((opts.quantity * cycleMins) / 60) / eff).toFixed(2);
        const st = getMachineFreeAfter(m.id, virtualSlots, cursor);
        const en = addWorkingHours(st, hrs, m.shift_hours_per_day || 16);
        if (en.getTime() < bestEnd.getTime()) {
          bestMachine = m;
          bestStart = st;
          bestEnd = en;
          bestHours = hrs;
        }
      }
    } else if (defaultMachine) {
      bestStart = getMachineFreeAfter(defaultMachine.id, virtualSlots, cursor);
      bestEnd = addWorkingHours(bestStart, defHours, defaultMachine.shift_hours_per_day || 16);
      bestHours = defHours;
    }

    const hoursSaved = Math.max(0, +((defEnd.getTime() - bestEnd.getTime()) / 3600000).toFixed(1));
    const routingReason =
      bestMachine && defaultMachine && bestMachine.id !== defaultMachine.id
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
  const key = opts.companyKey || WM_COMPANY_KEY;
  const promisedIso = opts.simulation.estimatedShipDate.toISOString().slice(0, 10);

  const { data: poData, error: poErr } = await supabase
    .from('mfg_purchase_orders')
    .insert({
      company_key: key,
      po_number: opts.poNumber,
      customer_name: opts.customerName,
      part_no: opts.partNo,
      part_name: opts.partName,
      quantity: opts.quantity,
      material_spec: opts.materialSpec,
      material_lead_days: opts.materialLeadDays,
      outsource_days: opts.outsourceDays,
      promised_ship_date: promisedIso,
      priority: opts.priority,
      status: 'scheduled',
      notes: opts.notes,
    })
    .select('*')
    .single();
  if (poErr) throw poErr;

  const woNum = `WO-${opts.poNumber.replace(/[^A-Z0-9]/gi, '').slice(-6) || Date.now().toString().slice(-5)}`;
  const { data: woData, error: woErr } = await supabase
    .from('mfg_work_orders')
    .insert({
      company_key: key,
      po_id: poData.id,
      wo_number: woNum,
      part_no: opts.partNo,
      batch_qty: opts.quantity,
      pfd_steps: opts.simulation.ops.map((o) => ({
        opNo: o.opNo,
        operationName: o.operationName,
        machineCode: o.recommendedMachine?.machine_code || '',
      })),
      status: 'planned',
    })
    .select('*')
    .single();
  if (woErr) throw woErr;

  if (opts.simulation.ops.length > 0) {
    const slotRows = opts.simulation.ops.map((o) => ({
      company_key: key,
      work_order_id: woData.id,
      machine_id: o.recommendedMachine?.id || null,
      op_no: o.opNo,
      operation_name: o.operationName,
      est_setup_mins: o.estSetupMins,
      est_cycle_mins_per_pc: o.estCycleMinsPerPc,
      planned_start: o.plannedStart.toISOString(),
      planned_end: o.plannedEnd.toISOString(),
      status: 'scheduled',
      routing_reason: o.routingReason,
    }));
    const { error: slotErr } = await supabase.from('mfg_schedule_slots').insert(slotRows);
    if (slotErr) throw slotErr;
  }

  return { po: poData as MfgPurchaseOrder, wo: woData as MfgWorkOrder };
}

export async function updateScheduleSlotStatus(
  slotId: string,
  status: MfgScheduleSlot['status']
): Promise<void> {
  const patch: Record<string, any> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (status === 'setup' || status === 'running') {
    patch.actual_start = new Date().toISOString();
  }
  if (status === 'completed') {
    patch.actual_end = new Date().toISOString();
  }
  const { error } = await supabase
    .from('mfg_schedule_slots')
    .update(patch)
    .eq('id', slotId);
  if (error) throw error;
}

export async function rerouteScheduleSlot(
  slotId: string,
  newMachineId: string,
  newStart: Date,
  newEnd: Date,
  reason: string
): Promise<void> {
  const { error } = await supabase
    .from('mfg_schedule_slots')
    .update({
      machine_id: newMachineId,
      planned_start: newStart.toISOString(),
      planned_end: newEnd.toISOString(),
      routing_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', slotId);
  if (error) throw error;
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
  markCompleted: boolean;
}): Promise<void> {
  const key = opts.companyKey || WM_COMPANY_KEY;

  const { error: logErr } = await supabase.from('mfg_worker_time_logs').insert({
    company_key: key,
    schedule_slot_id: opts.slot.id,
    worker_name: opts.workerName,
    worker_expected_setup_mins: opts.workerExpectedSetupMins,
    worker_expected_cycle_mins: opts.workerExpectedCycleMins,
    actual_setup_mins: opts.actualSetupMins,
    actual_cycle_mins: opts.actualCycleMins,
    good_qty: opts.goodQty,
    scrap_qty: opts.scrapQty,
    downtime_mins: opts.downtimeMins,
    downtime_reason: opts.downtimeReason,
    notes: opts.notes,
  });
  if (logErr) throw logErr;

  // Update schedule slot status & actual timestamps
  await supabase
    .from('mfg_schedule_slots')
    .update({
      status: opts.markCompleted ? 'completed' : 'running',
      actual_start: opts.slot.actual_start || new Date().toISOString(),
      actual_end: opts.markCompleted ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', opts.slot.id);

  // Calibrate mfg_time_benchmarks with actual / worker-verified times
  const { data: existing } = await supabase
    .from('mfg_time_benchmarks')
    .select('*')
    .eq('company_key', key)
    .eq('operation_type', opts.slot.operation_name)
    .limit(1)
    .maybeSingle();

  const measuredSetup = opts.actualSetupMins > 0 ? opts.actualSetupMins : opts.workerExpectedSetupMins;
  const measuredCycle = opts.actualCycleMins > 0 ? opts.actualCycleMins : opts.workerExpectedCycleMins;

  if (existing) {
    const n = (existing.sample_count || 1) + 1;
    const nextSetup = +(((existing.avg_setup_mins * (n - 1)) + measuredSetup) / n).toFixed(1);
    const nextCycle = +(((existing.avg_cycle_mins * (n - 1)) + measuredCycle) / n).toFixed(2);
    await supabase
      .from('mfg_time_benchmarks')
      .update({
        avg_setup_mins: nextSetup,
        avg_cycle_mins: nextCycle,
        sample_count: n,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
  } else {
    await supabase.from('mfg_time_benchmarks').insert({
      company_key: key,
      part_family: opts.partFamily || 'General CNC',
      operation_type: opts.slot.operation_name,
      machine_type: opts.machineType || 'CNC Turning',
      material_grade: opts.materialGrade || '',
      avg_setup_mins: measuredSetup,
      avg_cycle_mins: measuredCycle,
      sample_count: 1,
    });
  }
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

export async function listMfgRfqs(companyKey: string = WM_COMPANY_KEY): Promise<MfgRfqRecord[]> {
  const key = companyKey || WM_COMPANY_KEY;
  const { data, error } = await supabase
    .from('mfg_rfqs')
    .select('*')
    .eq('company_key', key)
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data as MfgRfqRecord[]) || [];
}

export async function saveMfgRfq(
  record: Omit<MfgRfqRecord, 'id' | 'created_at' | 'updated_at'> & { id?: string | null }
): Promise<MfgRfqRecord> {
  const row = {
    company_key: record.company_key || WM_COMPANY_KEY,
    quote_no: record.quote_no,
    revision: record.revision ?? 0,
    status: record.status || 'draft',
    customer_name: record.customer_name || '',
    part_no: record.part_no || '',
    part_name: record.part_name || '',
    material: record.material || '',
    rfq_qty: Math.max(1, Math.round(record.rfq_qty || 1)),
    currency: record.currency || 'INR',
    unit_price: Number(record.unit_price) || 0,
    total_price: Number(record.total_price) || 0,
    nre_total: Number(record.nre_total) || 0,
    est_ship_date: record.est_ship_date || null,
    payload: record.payload || {},
    updated_at: new Date().toISOString(),
  };

  if (record.id) {
    const { data, error } = await supabase
      .from('mfg_rfqs')
      .update(row)
      .eq('id', record.id)
      .select('*')
      .single();
    if (error) throw error;
    return data as MfgRfqRecord;
  }

  const { data, error } = await supabase
    .from('mfg_rfqs')
    .insert(row)
    .select('*')
    .single();
  if (error) throw error;
  return data as MfgRfqRecord;
}

export async function updateMfgRfqStatus(id: string, status: MfgRfqStatus): Promise<void> {
  const { error } = await supabase
    .from('mfg_rfqs')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteMfgRfq(id: string): Promise<void> {
  const { error } = await supabase.from('mfg_rfqs').delete().eq('id', id);
  if (error) throw error;
}
