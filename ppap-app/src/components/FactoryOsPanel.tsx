import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Cpu,
  Plus,
  Trash2,
  CheckCircle2,
  Sparkles,
  Clock,
  Factory,
  PackageCheck,
  Wrench,
  RefreshCw,
  ArrowRight,
  AlertTriangle,
  Send,
  Loader2,
  Zap,
  Users,
} from 'lucide-react';
import type { ControlPlanRow, DrawingHeader, ProcessFlowStep } from '../types';
import { ShopFloorStation } from './ShopFloorStation';
import {
  planTimetableCopilotAI,
  type TimetableCopilotAction,
  type TimetableCopilotResult,
} from '../lib/supabase';
import {
  addMfgMachine,
  addMfgWorker,
  applyWhatIfTimetable,
  assignScheduleSlot,
  confirmPurchaseOrderAndSchedule,
  deleteMfgMachine,
  deleteMfgWorker,
  deletePurchaseOrder,
  fetchFactoryOsState,
  rerouteScheduleSlot,
  seedStarterMachines,
  simulateOrderAtp,
  simulateWhatIfTimetable,
  updateMfgMachine,
  updateMfgWorker,
  updatePurchaseOrder,
  type FactoryOsState,
  type MfgMachine,
  type MfgPurchaseOrder,
  type MfgWorker,
  type PlannedOperationInput,
  type WhatIfImpactResult,
} from '../lib/factoryOsApi';

interface Props {
  companyKey: string;
  companyName: string;
  currentUserName?: string;
  activeHeader: DrawingHeader;
  activePfdSteps: ProcessFlowStep[];
  activeControlPlanRows: ControlPlanRow[];
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const GLASS_CARD =
  'rounded-2xl border border-white/85 bg-white/75 backdrop-blur-xl shadow-[0_8px_30px_rgba(120,96,72,0.08)]';

function formatDateShort(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatSlotDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '15m';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  return `${+hours.toFixed(1)}h`;
}

export const FactoryOsPanel: React.FC<Props> = ({
  companyKey,
  companyName,
  currentUserName,
  activeHeader,
  activePfdSteps,
  activeControlPlanRows,
  onToast,
  onError,
}) => {
  const [subTab, setSubTab] = useState<'command' | 'po_atp' | 'worker' | 'machines' | 'workers'>('command');
  const [state, setState] = useState<FactoryOsState>({
    machines: [],
    purchaseOrders: [],
    workOrders: [],
    scheduleSlots: [],
    workerLogs: [],
    benchmarks: [],
    workers: [],
  });
  const [newWorker, setNewWorker] = useState({
    worker_name: '',
    email: '',
    role: 'operator' as MfgWorker['role'],
    primary_machine_code: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [skipSundays, setSkipSundays] = useState(true);

  // Timetable Planning Co-Pilot & What-If Ripple state
  const [copilotQuery, setCopilotQuery] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotResult, setCopilotResult] = useState<TimetableCopilotResult | null>(null);
  const [whatIfImpact, setWhatIfImpact] = useState<WhatIfImpactResult | null>(null);

  // PO + ATP Simulator form state (no hardcoded customer or part defaults)
  const [poNumber, setPoNumber] = useState(`PO-${new Date().getFullYear().toString().slice(-2)}${Math.floor(1000 + Math.random() * 9000)}`);
  const [customerName, setCustomerName] = useState(activeHeader.customerName || '');
  const [partNo, setPartNo] = useState(activeHeader.partNo || '');
  const [partName, setPartName] = useState(activeHeader.partName || '');
  const [quantity, setQuantity] = useState(100);
  const [materialSpec, setMaterialSpec] = useState(activeHeader.material || '');
  const [materialLeadDays, setMaterialLeadDays] = useState(2);
  const [outsourceDays, setOutsourceDays] = useState(0);
  const [priority, setPriority] = useState<MfgPurchaseOrder['priority']>('normal');
  const [useAiFastestRouting, setUseAiFastestRouting] = useState(true);
  const [poFormError, setPoFormError] = useState<string | null>(null);
  const [plannedOps, setPlannedOps] = useState<PlannedOperationInput[]>(() => {
    const mfg = activePfdSteps.filter((s) => {
      const low = s.operation.toLowerCase();
      return !low.includes('incoming') && !low.includes('inward') && !low.includes('marking') && !low.includes('final') && !low.includes('storage');
    });
    if (mfg.length > 0) {
      return mfg.map((s) => ({
        opNo: String(s.step),
        operationName: s.operation,
        machineType: s.machine || s.operation,
        estSetupMins: 35,
        estCycleMinsPerPc: 6,
      }));
    }
    return [
      { opNo: '20', operationName: 'ID Rough & Finish Turning', machineType: 'CNC Turning', estSetupMins: 30, estCycleMinsPerPc: 5.5 },
      { opNo: '30', operationName: 'Total Length & Cross Bore', machineType: 'HMC Milling', estSetupMins: 45, estCycleMinsPerPc: 7.0 },
    ];
  });

  // Machine Master add form
  const [newMachine, setNewMachine] = useState({
    machine_code: '',
    machine_name: '',
    machine_type: 'CNC Turning',
    shift_hours_per_day: 16,
    efficiency_pct: 88,
    hourly_rate: 850,
  });

  // Active slot selection for Shop-Floor Station
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');

  async function refresh() {
    setLoading(true);
    try {
      const data = await fetchFactoryOsState(companyKey);
      setState(data);
      if (!selectedSlotId && data.scheduleSlots.length > 0) {
        const firstActive = data.scheduleSlots.find((s) => s.status !== 'completed') || data.scheduleSlots[0];
        if (firstActive) setSelectedSlotId(firstActive.id);
      }
    } catch (err: any) {
      onError(err?.message || 'Failed to load Factory OS data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyKey]);

  // Live ATP Simulation
  const simulation = useMemo(
    () =>
      simulateOrderAtp({
        quantity,
        materialLeadDays,
        outsourceDays,
        operations: plannedOps,
        machines: state.machines,
        existingSlots: state.scheduleSlots,
        benchmarks: state.benchmarks,
        useAiFastestRouting,
        calendar: { skipSundays, pmBlockHours: 4 },
      }),
    [quantity, materialLeadDays, outsourceDays, plannedOps, state.machines, state.scheduleSlots, state.benchmarks, useAiFastestRouting, skipSundays]
  );

  // 6-day Gantt window starting today
  const ganttDays = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86400 * 1000);
      return d;
    });
  }, []);

  // Compute KPIs & AI Reroute Opportunity
  const kpis = useMemo(() => {
    const activePos = state.purchaseOrders.filter((p) => p.status !== 'dispatched' && p.status !== 'completed').length;
    const avgOee =
      state.machines.length > 0
        ? +(state.machines.reduce((acc, m) => acc + Number(m.efficiency_pct || 85), 0) / state.machines.length).toFixed(1)
        : 0;
    const totalWeeklyCapHrs = state.machines.reduce((acc, m) => acc + Number(m.shift_hours_per_day || 16) * 6, 0);
    const bookedHrs = state.scheduleSlots
      .filter((s) => s.status !== 'completed')
      .reduce((acc, s) => {
        const hrs = Math.max(0.5, (new Date(s.planned_end).getTime() - new Date(s.planned_start).getTime()) / 3600000);
        return acc + Math.min(hrs, 96);
      }, 0);
    const openIdleHrs = Math.max(0, Math.round(totalWeeklyCapHrs - bookedHrs));
    return { activePos, avgOee, openIdleHrs, activeSlots: state.scheduleSlots.filter((s) => s.status !== 'completed').length };
  }, [state]);

  // AI Reroute Recommendation (finds a scheduled slot on a busy machine that can finish earlier on an idle sibling machine)
  const aiRerouteSuggestion = useMemo(() => {
    const activeSlots = state.scheduleSlots.filter((s) => s.status === 'scheduled' && s.machine_id);
    for (const slot of activeSlots) {
      const curMach = state.machines.find((m) => m.id === slot.machine_id);
      if (!curMach) continue;
      const siblings = state.machines.filter(
        (m) => m.id !== curMach.id && m.machine_type === curMach.machine_type && m.status !== 'offline' && m.status !== 'maintenance'
      );
      for (const alt of siblings) {
        const altBusy = state.scheduleSlots.some((s) => s.machine_id === alt.id && s.status !== 'completed');
        const curSlotsCount = state.scheduleSlots.filter(
          (s) => s.machine_id === curMach.id && s.status !== 'completed'
        ).length;
        if (!altBusy && curSlotsCount >= 2) {
          const durationMs = Math.max(3600000, new Date(slot.planned_end).getTime() - new Date(slot.planned_start).getTime());
          const newStart = new Date();
          const newEnd = new Date(newStart.getTime() + durationMs);
          const hoursSaved = Math.max(1, Math.round((new Date(slot.planned_end).getTime() - newEnd.getTime()) / 3600000));
          return { slot, fromMachine: curMach, toMachine: alt, newStart, newEnd, hoursSaved };
        }
      }
    }
    return null;
  }, [state.scheduleSlots, state.machines]);

  async function handleConfirmPo() {
    setPoFormError(null);
    const missing: string[] = [];
    if (!poNumber.trim()) missing.push('PO Number');
    if (!customerName.trim()) missing.push('Customer Name');
    if (!partNo.trim()) missing.push('Part No.');
    if (plannedOps.length === 0) missing.push('at least 1 Machining Operation');
    if (missing.length > 0) {
      const msg = `Please enter: ${missing.join(', ')}.`;
      setPoFormError(msg);
      onError(msg);
      return;
    }
    const dupExists = state.purchaseOrders.some(
      (p) => p.po_number.trim().toLowerCase() === poNumber.trim().toLowerCase()
    );
    if (dupExists) {
      const msg = `PO number "${poNumber.trim()}" already exists. Please use a unique PO number.`;
      setPoFormError(msg);
      onError(msg);
      return;
    }
    setSaving(true);
    try {
      await confirmPurchaseOrderAndSchedule({
        companyKey,
        poNumber: poNumber.trim(),
        customerName: customerName.trim(),
        partNo: partNo.trim(),
        partName: partName.trim(),
        quantity,
        materialSpec,
        materialLeadDays,
        outsourceDays,
        priority,
        notes: '',
        simulation,
      });
      onToast(`PO ${poNumber} confirmed & machine slots locked! Promised ship date: ${formatDateShort(simulation.estimatedShipDate)}`);
      setPoNumber(`PO-${new Date().getFullYear().toString().slice(-2)}${Math.floor(1000 + Math.random() * 9000)}`);
      setPoFormError(null);
      await refresh();
      setSubTab('command');
    } catch (err: any) {
      const msg = err?.message || 'Failed to confirm PO';
      setPoFormError(msg);
      onError(msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdatePoStatus(poId: string, status: MfgPurchaseOrder['status']) {
    try {
      await updatePurchaseOrder(poId, { status });
      await refresh();
      onToast(`PO status updated to ${status.replace('_', ' ')}`);
    } catch (err: any) {
      onError(err?.message || 'Failed to update PO status');
    }
  }

  async function handleDeletePo(po: MfgPurchaseOrder) {
    const ok = window.confirm(
      `Delete ${po.po_number} (${po.part_no || po.customer_name}) and all its Work Orders & Machine Schedule Slots? This cannot be undone.`
    );
    if (!ok) return;
    setSaving(true);
    try {
      await deletePurchaseOrder(po.id);
      await refresh();
      onToast(`Deleted ${po.po_number} and freed its machine slots.`);
    } catch (err: any) {
      onError(err?.message || 'Failed to delete PO');
    } finally {
      setSaving(false);
    }
  }

  async function handleApplyReroute() {
    if (!aiRerouteSuggestion) return;
    setSaving(true);
    try {
      await rerouteScheduleSlot(
        aiRerouteSuggestion.slot.id,
        aiRerouteSuggestion.toMachine.id,
        aiRerouteSuggestion.newStart,
        aiRerouteSuggestion.newEnd,
        `AI rerouted from ${aiRerouteSuggestion.fromMachine.machine_code} to idle ${aiRerouteSuggestion.toMachine.machine_code}`
      );
      onToast(`Rerouted Op ${aiRerouteSuggestion.slot.op_no} to ${aiRerouteSuggestion.toMachine.machine_code}!`);
      await refresh();
    } catch (err: any) {
      onError(err?.message || 'Failed to reroute job');
    } finally {
      setSaving(false);
    }
  }

  function runLocalWhatIf(action: TimetableCopilotAction) {
    const impact = simulateWhatIfTimetable(state, action, { skipSundays, pmBlockHours: 4 });
    setWhatIfImpact(impact);
    if (impact.changes.length === 0) {
      onToast('Schedule is already optimal for this scenario — no slot moves needed.');
    }
  }

  async function handleAskCopilot(customPrompt?: string) {
    const q = (customPrompt ?? copilotQuery).trim();
    if (!q) return;
    if (customPrompt) setCopilotQuery(customPrompt);
    setCopilotBusy(true);
    try {
      const scheduleContext = {
        today: new Date().toISOString().slice(0, 10),
        skipSundays,
        machines: state.machines.map((m) => ({
          code: m.machine_code,
          name: m.machine_name,
          type: m.machine_type,
          shiftHoursPerDay: m.shift_hours_per_day,
          oeePct: m.efficiency_pct,
          status: m.status,
          nextPmDate: m.next_pm_date || null,
        })),
        purchaseOrders: state.purchaseOrders.slice(0, 12).map((p) => ({
          poNumber: p.po_number,
          customer: p.customer_name,
          partNo: p.part_no,
          qty: p.quantity,
          priority: p.priority,
          promisedShipDate: p.promised_ship_date,
          status: p.status,
        })),
        activeSlots: state.scheduleSlots
          .filter((s) => s.status !== 'completed')
          .map((s) => {
            const m = state.machines.find((x) => x.id === s.machine_id);
            const wo = state.workOrders.find((x) => x.id === s.work_order_id);
            const po = wo ? state.purchaseOrders.find((x) => x.id === wo.po_id) : undefined;
            return {
              slotId: s.id,
              machineCode: m?.machine_code || 'Unassigned',
              poNumber: po?.po_number || wo?.wo_number || '',
              partNo: wo?.part_no || '',
              opNo: s.op_no,
              operationName: s.operation_name,
              plannedStart: s.planned_start,
              plannedEnd: s.planned_end,
              status: s.status,
            };
          }),
      };

      const res = await planTimetableCopilotAI(q, scheduleContext);
      setCopilotResult(res);
      runLocalWhatIf(res.recommendedAction);
    } catch (err: any) {
      onError(err?.message || 'Timetable Co-Pilot failed');
    } finally {
      setCopilotBusy(false);
    }
  }

  async function handleApplyWhatIf() {
    if (!whatIfImpact || whatIfImpact.changes.length === 0) return;
    setSaving(true);
    try {
      await applyWhatIfTimetable(whatIfImpact);
      onToast(`Applied "${whatIfImpact.actionLabel}" (${whatIfImpact.changes.length} slot(s) updated)!`);
      setWhatIfImpact(null);
      setCopilotResult(null);
      await refresh();
    } catch (err: any) {
      onError(err?.message || 'Failed to apply schedule changes');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!newMachine.machine_code.trim() || !newMachine.machine_name.trim()) return;
    setSaving(true);
    try {
      await addMfgMachine(
        {
          ...newMachine,
          capabilities: {},
          status: 'idle',
        },
        companyKey
      );
      setNewMachine({
        machine_code: '',
        machine_name: '',
        machine_type: 'CNC Turning',
        shift_hours_per_day: 16,
        efficiency_pct: 88,
        hourly_rate: 850,
      });
      await refresh();
      onToast('Machine added to plant capacity registry!');
    } catch (err: any) {
      onError(err?.message || 'Failed to add machine');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-gradient-to-br from-[#FAF7F2] via-[#F6F0E7] to-[#EFE7DA] p-4 text-[#1C1917] md:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Top Frosted Liquid Glass Header + Navigation Pills */}
        <div className={`${GLASS_CARD} flex flex-wrap items-center justify-between gap-4 px-5 py-4`}>
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#D97706] to-[#B45309] text-white shadow-md">
              <Factory className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-[#1C1917]">
                  Factory OS · {companyName}
                </h1>
                <span className="rounded-full bg-amber-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                  Isolated Company Workspace
                </span>
              </div>
              <p className="text-xs text-[#78716C]">
                PO-to-Dispatch Scheduling · Finite-Capacity Machine Calendar · Worker-Calibrated Delivery Dates
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/80 bg-[#F3EDE4]/80 p-1">
            {[
              { id: 'command' as const, label: 'Command & Gantt', icon: CalendarClock },
              { id: 'po_atp' as const, label: 'New PO & Ship Date', icon: PackageCheck },
              { id: 'worker' as const, label: 'Shop-Floor Timer', icon: Clock },
              { id: 'machines' as const, label: `Machines (${state.machines.length})`, icon: Wrench },
              { id: 'workers' as const, label: `Workers (${state.workers.length})`, icon: Users },
            ].map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-white text-[#1C1917] shadow-sm'
                      : 'text-[#78716C] hover:bg-white/50 hover:text-[#1C1917]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-[#C26D3A]" />
                  {t.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => void refresh()}
              className="rounded-xl p-2 text-[#78716C] hover:bg-white/70 hover:text-[#1C1917]"
              title="Refresh live schedule"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Empty Machine Fleet Onboarding Banner */}
        {!loading && state.machines.length === 0 && (
          <div className={`${GLASS_CARD} flex flex-wrap items-center justify-between gap-4 border-amber-200/80 bg-amber-50/70 p-5`}>
            <div className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-5 w-5 text-amber-600" />
              <div>
                <h3 className="text-sm font-bold text-[#1C1917]">No Machines Configured Yet for {companyName}</h3>
                <p className="mt-0.5 text-xs text-[#78716C]">
                  Load a starter 5-machine CNC fleet (CNC Turning ×2, HMC, VMC, Outsourced Hardening) in 1 click, or add your own machines in the Machines tab.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await seedStarterMachines(companyKey);
                  await refresh();
                  onToast('Loaded 5 starter CNC machines!');
                } catch (e: any) {
                  onError(e?.message || 'Failed to seed machines');
                } finally {
                  setSaving(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#C26D3A] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#A85A2B] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Load Starter CNC Fleet
            </button>
          </div>
        )}

        {/* ==================== SUB-TAB 1: COMMAND CENTER & MACHINE GANTT ==================== */}
        {subTab === 'command' && (
          <div className="space-y-5">
            {/* Floating Liquid Glass KPI Pills */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: 'Active Purchase Orders', value: String(kpis.activePos), tone: 'text-[#1C1917]' },
                { label: 'Shop-Floor OEE', value: `${kpis.avgOee}%`, tone: 'text-[#C26D3A]' },
                { label: 'Open Idle Capacity (6d)', value: `${kpis.openIdleHrs} hrs`, tone: 'text-emerald-700' },
                { label: 'Scheduled Machine Ops', value: String(kpis.activeSlots), tone: 'text-blue-700' },
              ].map((kpi) => (
                <div key={kpi.label} className={`${GLASS_CARD} px-4 py-3.5`}>
                  <div className="text-[11px] font-semibold text-[#78716C]">{kpi.label}</div>
                  <div className={`mt-1 text-2xl font-bold tabular-nums ${kpi.tone}`}>{kpi.value}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* 6-Day Finite-Capacity Machine Gantt */}
              <div className={`${GLASS_CARD} p-5 lg:col-span-9`}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#1C1917]">Live Machine Capacity &amp; Idle Windows</h2>
                    <p className="text-xs text-[#78716C]">
                      Terracotta bars = scheduled POs · Glowing emerald = open idle capacity ready for new orders
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-stone-200 bg-white/80 px-3 py-1 text-[11px] font-semibold text-[#57534E]">
                      <input
                        type="checkbox"
                        checked={skipSundays}
                        onChange={(e) => setSkipSundays(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#C26D3A]"
                      />
                      Skip Sundays &amp; PM
                    </label>
                    <button
                      type="button"
                      onClick={() => setSubTab('po_atp')}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#C26D3A] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#A85A2B]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Customer PO
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div className="min-w-[680px]">
                    {/* Day Header */}
                    <div className="mb-2 grid grid-cols-7 gap-2 border-b border-stone-200/80 pb-2 text-[11px] font-bold uppercase tracking-wider text-[#78716C]">
                      <div>Machine</div>
                      {ganttDays.map((d) => (
                        <div key={d.toISOString()} className="text-center">
                          {d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}
                        </div>
                      ))}
                    </div>

                    {/* Machine Rows */}
                    <div className="space-y-2.5">
                      {state.machines.map((m) => {
                        const mSlots = state.scheduleSlots.filter(
                          (s) => s.machine_id === m.id && s.status !== 'completed'
                        );
                        const day0Ms = ganttDays[0].getTime();
                        const windowMs = 6 * 86400 * 1000;
                        const busyHrs = mSlots.reduce((acc, s) => {
                          const h = Math.max(0.5, (new Date(s.planned_end).getTime() - new Date(s.planned_start).getTime()) / 3600000);
                          return acc + h;
                        }, 0);
                        const idleHrs = Math.max(0, Math.round(m.shift_hours_per_day * 6 - busyHrs));

                        async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                          <div key={m.id} className="grid grid-cols-7 items-center gap-2">
                            <div className="pr-2">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-bold text-[#1C1917]">{m.machine_code}</span>
                                {mSlots.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      runLocalWhatIf({
                                        type: 'breakdown_ripple',
                                        machineCode: m.machine_code,
                                        hours: 4,
                                        reason: `${m.machine_code} +4h breakdown simulation`,
                                      })
                                    }
                                    title={`Simulate +4h breakdown ripple on ${m.machine_code}`}
                                    className="rounded-md bg-rose-50 px-1.5 py-0.5 text-[9px] font-bold text-rose-700 hover:bg-rose-100"
                                  >
                                    +4h?
                                  </button>
                                )}
                              </div>
                              <div className="truncate text-[10px] text-[#78716C]">
                                {m.machine_type} · {m.shift_hours_per_day}h/d
                              </div>
                            </div>

                            <div className="relative col-span-6 h-12 overflow-hidden rounded-xl border border-stone-200/70 bg-[#FAF7F2]/90">
                              {/* Vertical day dividers + Sunday tint */}
                              <div className="pointer-events-none absolute inset-0 grid grid-cols-6">
                                {ganttDays.map((d) => {
                                  const isSun = skipSundays && d.getDay() === 0;
                                  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                                    <div
                                      key={d.toISOString()}
                                      className={`border-r border-stone-200/50 last:border-none ${
                                        isSun ? 'bg-stone-200/35' : ''
                                      }`}
                                    />
                                  );
                                })}
                              </div>

                              {/* Planned PM Maintenance Blackout Block (if next_pm_date falls in 6-day window) */}
                              {m.next_pm_date && (() => {
                                const pmMs = new Date(`${m.next_pm_date.slice(0, 10)}T08:00:00`).getTime();
                                if (pmMs >= day0Ms && pmMs < day0Ms + windowMs) {
                                  const pmLeft = ((pmMs - day0Ms) / windowMs) * 100;
                                  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                                    <div
                                      style={{ left: `${pmLeft}%`, width: '5.5%' }}
                                      className="pointer-events-none absolute top-1.5 bottom-1.5 z-10 flex items-center justify-center rounded-md border border-stone-400/70 bg-stone-300/80 text-[9px] font-bold text-stone-700"
                                      title={`Scheduled Preventive Maintenance (4h) on ${m.next_pm_date.slice(0, 10)}`}
                                    >
                                      PM
                                    </div>
                                  );
                                }
                                return null;
                              })()}

                              {mSlots.length === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setSubTab('po_atp')}
                                  className="absolute inset-1 flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300/70 bg-emerald-500/12 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/20"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                  IDLE {idleHrs}h — Ready for New PO
                                </button>
                              ) : (
                                <>
                                  {(() => {
                                    // Assign non-overlapping sub-lanes when two bars share the same machine window
                                    const positioned = mSlots
                                      .map((slot) => {
                                        const sMs = Math.max(day0Ms, new Date(slot.planned_start).getTime());
                                        const eMs = Math.min(day0Ms + windowMs, new Date(slot.planned_end).getTime());
                                        if (eMs <= day0Ms || sMs >= day0Ms + windowMs) return null;
                                        const leftPct = ((sMs - day0Ms) / windowMs) * 100;
                                        const widthPct = Math.max(9, ((eMs - sMs) / windowMs) * 100);
                                        const rawHrs = Math.max(
                                          0.1,
                                          (new Date(slot.planned_end).getTime() - new Date(slot.planned_start).getTime()) / 3600000
                                        );
                                        return { slot, leftPct, widthPct: Math.min(100 - leftPct, widthPct), rawHrs };
                                      })
                                      .filter(Boolean) as Array<{ slot: typeof mSlots[number]; leftPct: number; widthPct: number; rawHrs: number }>;

                                    const laneEnds: number[] = [];
                                    const withLanes = positioned.map((item) => {
                                      let lane = laneEnds.findIndex((endPct) => endPct <= item.leftPct + 0.5);
                                      if (lane === -1) {
                                        lane = laneEnds.length;
                                        laneEnds.push(item.leftPct + item.widthPct);
                                      } else {
                                        laneEnds[lane] = item.leftPct + item.widthPct;
                                      }
                                      return { ...item, lane };
                                    });
                                    const totalLanes = Math.max(1, laneEnds.length);

                                    return withLanes.map(({ slot, leftPct, widthPct, rawHrs, lane }) => {
                                      const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
                                      const durLabel = formatSlotDuration(rawHrs);
                                      const topPct = totalLanes === 1 ? 12 : (lane / totalLanes) * 100 + 4;
                                      const heightPct = totalLanes === 1 ? 76 : 100 / totalLanes - 8;
                                      async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                                        <button
                                          key={slot.id}
                                          type="button"
                                          onClick={() => {
                                            setSelectedSlotId(slot.id);
                                            setSubTab('worker');
                                          }}
                                          style={{
                                            left: `${leftPct}%`,
                                            width: `${widthPct}%`,
                                            top: `${topPct}%`,
                                            height: `${heightPct}%`,
                                          }}
                                          className="absolute flex items-center truncate rounded-lg border border-amber-300/80 bg-gradient-to-r from-[#D97706]/90 to-[#C26D3A]/95 px-2 text-[10px] font-semibold text-white shadow-xs transition hover:z-20 hover:brightness-105"
                                          title={`${wo?.wo_number || 'WO'} · Op ${slot.op_no} ${slot.operation_name} (${durLabel}) — Click to open Worker Timer`}
                                        >
                                          <span className="truncate">
                                            {wo?.part_no || 'Job'} · Op {slot.op_no} ({durLabel})
                                          </span>
                                        </button>
                                      );
                                    });
                                  })()}
                                  {idleHrs >= 8 && (
                                    <span className="pointer-events-none absolute top-1 right-2 rounded-full bg-emerald-100/90 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                      +{idleHrs}h Idle
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Timetable Planning Co-Pilot + Worker Benchmarks */}
              <div className="space-y-4 lg:col-span-3">
                <div className={`${GLASS_CARD} p-4 space-y-3`}>
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-[#1C1917]">Timetable Planning Co-Pilot</h3>
                      <p className="text-[11px] text-[#78716C]">What-if planner + exact math solver</p>
                    </div>
                  </div>

                  {/* Natural-Language What-If Input */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAskCopilot();
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      value={copilotQuery}
                      onChange={(e) => setCopilotQuery(e.target.value)}
                      placeholder="e.g. HMC-01 down 6h — recover"
                      className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white/90 px-2.5 py-1.5 text-[11px] text-[#1C1917] focus:border-[#C26D3A] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={copilotBusy || !copilotQuery.trim()}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#C26D3A] text-white shadow-xs hover:bg-[#A85A2B] disabled:opacity-50"
                      title="Ask Co-Pilot"
                    >
                      {copilotBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    </button>
                  </form>

                  {/* Quick Scenario Chips */}
                  <div className="flex flex-wrap gap-1">
                    {[
                      { label: 'Rebalance fleet', q: 'Rebalance all machines to minimize idle waste and pull shipments forward' },
                      { label: 'HMC-01 down 6h', q: 'HMC-01 broke down for 6 hours — which ship dates are affected and how do we recover?' },
                      { label: '+4h/d Overtime', q: 'Add +4h/day overtime on our bottleneck machine to speed up deliveries' },
                    ].map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        disabled={copilotBusy}
                        onClick={() => void handleAskCopilot(chip.q)}
                        className="rounded-full border border-stone-200/90 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-[#57534E] hover:border-[#C26D3A]/40 hover:bg-white hover:text-[#C26D3A]"
                      >
                        <Zap className="mr-0.5 inline h-2.5 w-2.5 text-[#C26D3A]" />
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  {/* Co-Pilot Response + Deterministic Impact Preview */}
                  {copilotResult && (
                    <div className="space-y-2 rounded-xl border border-[#C26D3A]/25 bg-[#FAF7F2]/95 p-3 text-[11px]">
                      <p className="leading-relaxed text-[#1C1917]">{copilotResult.summary}</p>
                      {copilotResult.bottlenecks.length > 0 && (
                        <ul className="space-y-0.5 text-[10px] text-amber-900">
                          {copilotResult.bottlenecks.slice(0, 3).map((b, i) => (
                            <li key={i}>• {b}</li>
                          ))}
                        </ul>
                      )}
                      {copilotResult.alternatives.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {copilotResult.alternatives.slice(0, 2).map((alt, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => runLocalWhatIf(alt)}
                              className="rounded-lg border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#57534E] hover:border-[#C26D3A]"
                            >
                              Try: {alt.label || alt.type}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {whatIfImpact && whatIfImpact.changes.length > 0 ? (
                    <div className="space-y-2 rounded-xl border border-emerald-300/80 bg-emerald-50/80 p-3 text-[11px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-emerald-950">{whatIfImpact.actionLabel}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            whatIfImpact.netHoursSaved >= 0
                              ? 'bg-emerald-600 text-white'
                              : 'bg-rose-600 text-white'
                          }`}
                        >
                          {whatIfImpact.netHoursSaved >= 0
                            ? `Saves ${whatIfImpact.netHoursSaved}h`
                            : `+${Math.abs(whatIfImpact.netHoursSaved)}h delay`}
                        </span>
                      </div>

                      <div className="max-h-28 space-y-1 overflow-y-auto text-[10px] text-emerald-950/85">
                        {whatIfImpact.changes.map((c) => (
                          <div key={c.slotId} className="rounded-lg bg-white/80 px-2 py-1">
                            <span className="font-bold">{c.poNumber} Op {c.opNo}</span>:{' '}
                            {c.oldMachineCode !== c.newMachineCode
                              ? `${c.oldMachineCode} → ${c.newMachineCode}`
                              : c.newMachineCode}{' '}
                            ({c.deltaHours <= 0 ? `${c.deltaHours}h` : `+${c.deltaHours}h`})
                          </div>
                        ))}
                      </div>

                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleApplyWhatIf()}
                          className="flex-1 rounded-full bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Apply Schedule ({whatIfImpact.changes.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setWhatIfImpact(null)}
                          className="rounded-full border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#57534E] hover:bg-stone-50"
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  ) : aiRerouteSuggestion ? (
                    <div className="space-y-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 text-xs">
                      <div className="font-semibold text-amber-950">
                        Pull shipment forward by ~{aiRerouteSuggestion.hoursSaved} hrs
                      </div>
                      <p className="text-[11px] text-amber-900/80">
                        <strong>{aiRerouteSuggestion.fromMachine.machine_code}</strong> has a queue while{' '}
                        <strong>{aiRerouteSuggestion.toMachine.machine_code}</strong> is idle. Reroute Op{' '}
                        {aiRerouteSuggestion.slot.op_no} ({aiRerouteSuggestion.slot.operation_name})?
                      </p>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleApplyReroute()}
                        className="w-full rounded-full bg-[#C26D3A] px-3 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#A85A2B] disabled:opacity-50"
                      >
                        Apply Instant Reroute
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/60 p-3 text-xs text-emerald-900">
                      All active machines are balanced with <strong>{kpis.openIdleHrs} hrs</strong> of open capacity ready for new POs.
                    </div>
                  )}
                </div>

                <div className={`${GLASS_CARD} p-4 space-y-2.5`}>
                  <h3 className="text-xs font-bold text-[#1C1917]">Calibrated Worker Benchmarks</h3>
                  {state.benchmarks.length === 0 ? (
                    <p className="text-[11px] text-[#78716C]">
                      Log your first job on the Shop-Floor Timer tab to start self-calibrating setup &amp; cycle times.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {state.benchmarks.slice(0, 5).map((b) => (
                        <div key={b.id} className="rounded-lg border border-stone-200/60 bg-white/60 px-2.5 py-2 text-[11px]">
                          <div className="font-semibold text-[#1C1917]">{b.operation_type}</div>
                          <div className="mt-0.5 flex justify-between text-[#78716C] tabular-nums">
                            <span>Setup: {b.avg_setup_mins}m</span>
                            <span>Cycle: {b.avg_cycle_mins}m/pc</span>
                            <span>({b.sample_count} runs)</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Job Dispatch & Worker Assignment Board (Owner sees auto-assignments & can override machine + worker) */}
            <div className={`${GLASS_CARD} p-5`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#1C1917]">
                    Job Dispatch &amp; Worker Assignment ({state.scheduleSlots.filter((s) => s.status !== 'completed').length} Active Ops)
                  </h2>
                  <p className="text-xs text-[#78716C]">
                    Review auto-assigned machines, switch any machine manually, and assign a worker to each job &amp; machine.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('workers')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#57534E] hover:border-[#C26D3A] hover:text-[#C26D3A]"
                >
                  <Users className="h-3.5 w-3.5" />
                  Manage Workers ({state.workers.length})
                </button>
              </div>

              <datalist id="factory-workers-datalist">
                {state.workers.filter((w) => w.active).map((w) => (
                  <option key={w.id} value={w.worker_name} />
                ))}
              </datalist>

              {state.scheduleSlots.filter((s) => s.status !== 'completed').length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-xs text-[#78716C]">
                  No active scheduled operations. Confirm a PO in &quot;New PO &amp; Ship Date&quot; or convert an RFQ to populate jobs here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 text-[11px] font-bold uppercase text-[#78716C]">
                        <th className="py-2 px-2">PO / Part</th>
                        <th className="py-2 px-2">Op &amp; Operation</th>
                        <th className="py-2 px-2">Assigned Machine</th>
                        <th className="py-2 px-2">Assigned Worker</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 px-2 text-right">Timer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.scheduleSlots
                        .filter((s) => s.status !== 'completed')
                        .map((slot) => {
                          const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
                          const po = wo ? state.purchaseOrders.find((p) => p.id === wo.po_id) : null;
                          return (
                            <tr key={slot.id} className="border-b border-stone-100 hover:bg-white/50">
                              <td className="py-2 px-2">
                                <div className="font-bold text-[#1C1917]">
                                  {po?.po_number || wo?.wo_number || 'WO'}
                                </div>
                                <div className="text-[10px] text-[#78716C]">
                                  {wo?.part_no || ''} · Qty {wo?.batch_qty || po?.quantity || '—'}
                                </div>
                              </td>
                              <td className="py-2 px-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="rounded bg-[#FAF7F2] px-1.5 py-0.5 text-[10px] font-bold text-[#C26D3A]">
                                    Op {slot.op_no}
                                  </span>
                                  <input
                                    defaultValue={slot.operation_name}
                                    onBlur={async (e) => {
                                      const val = e.target.value.trim();
                                      if (val && val !== slot.operation_name) {
                                        await assignScheduleSlot({ slotId: slot.id, operationName: val });
                                        await refresh();
                                        onToast(`Updated Op ${slot.op_no} name`);
                                      }
                                    }}
                                    className="w-44 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                                  />
                                </div>
                                {slot.routing_reason && (
                                  <div className="mt-0.5 truncate max-w-60 text-[10px] text-[#78716C]">
                                    {slot.routing_reason}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2">
                                <select
                                  value={slot.machine_id || ''}
                                  onChange={async (e) => {
                                    const nextMId = e.target.value || null;
                                    const nextM = state.machines.find((m) => m.id === nextMId);
                                    await assignScheduleSlot({
                                      slotId: slot.id,
                                      machineId: nextMId,
                                      routingReason: nextM
                                        ? `Owner assigned to ${nextM.machine_code}`
                                        : 'Unassigned',
                                    });
                                    await refresh();
                                    onToast(
                                      nextM
                                        ? `Assigned Op ${slot.op_no} to ${nextM.machine_code}`
                                        : `Unassigned Op ${slot.op_no}`
                                    );
                                  }}
                                  className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-semibold text-[#1C1917]"
                                >
                                  <option value="">Unassigned</option>
                                  {state.machines.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.machine_code} · {m.machine_type}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-2 px-2">
                                <input
                                  list="factory-workers-datalist"
                                  defaultValue={slot.assigned_worker || ''}
                                  placeholder="Assign worker…"
                                  onBlur={async (e) => {
                                    const val = e.target.value.trim();
                                    if (val !== (slot.assigned_worker || '')) {
                                      await assignScheduleSlot({ slotId: slot.id, assignedWorker: val });
                                      await refresh();
                                      onToast(
                                        val
                                          ? `Assigned ${val} to Op ${slot.op_no}`
                                          : `Cleared worker on Op ${slot.op_no}`
                                      );
                                    }
                                  }}
                                  className="w-36 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#1C1917] focus:border-[#C26D3A] focus:outline-none"
                                />
                              </td>
                              <td className="py-2 px-2">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold capitalize ${
                                    slot.status === 'running'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : slot.status === 'setup'
                                        ? 'bg-blue-100 text-blue-800'
                                        : slot.status === 'paused'
                                          ? 'bg-amber-100 text-amber-900'
                                          : 'bg-stone-200/80 text-stone-700'
                                  }`}
                                >
                                  {slot.status === 'scheduled' ? 'Queued' : slot.status}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedSlotId(slot.id);
                                    setSubTab('worker');
                                  }}
                                  className="rounded-lg bg-[#C26D3A]/10 px-2.5 py-1 text-[11px] font-bold text-[#A35629] hover:bg-[#C26D3A]/20"
                                >
                                  Open
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== SUB-TAB 2: NEW PO & INSTANT SHIP-DATE (ATP) SIMULATOR ==================== */}
        {subTab === 'po_atp' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left Column: Customer PO Intake */}
              <div className={`${GLASS_CARD} p-5 lg:col-span-4 space-y-3`}>
                <h2 className="text-sm font-bold text-[#1C1917]">1. Customer PO &amp; Part Intake</h2>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">PO Number</span>
                    <input
                      value={poNumber}
                      onChange={(e) => setPoNumber(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs font-semibold"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">Priority</span>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as MfgPurchaseOrder['priority'])}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs font-semibold"
                    >
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-semibold text-[#78716C]">Customer Name</span>
                    <input
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">Part No.</span>
                    <input
                      value={partNo}
                      onChange={(e) => setPartNo(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs font-semibold"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">Batch Qty (pcs)</span>
                    <input
                      type="number"
                      min={1}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs font-bold tabular-nums"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-semibold text-[#78716C]">Part Name</span>
                    <input
                      value={partName}
                      onChange={(e) => setPartName(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="col-span-2 block">
                    <span className="font-semibold text-[#78716C]">Material Spec</span>
                    <input
                      value={materialSpec}
                      onChange={(e) => setMaterialSpec(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">Raw Material Days</span>
                    <input
                      type="number"
                      min={0}
                      value={materialLeadDays}
                      onChange={(e) => setMaterialLeadDays(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="font-semibold text-[#78716C]">Outsource / HT Days</span>
                    <input
                      type="number"
                      min={0}
                      value={outsourceDays}
                      onChange={(e) => setOutsourceDays(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-1 w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs tabular-nums"
                    />
                  </label>
                </div>
              </div>

              {/* Center Column: Capacity-Aware PFD & Machine Routing */}
              <div className={`${GLASS_CARD} p-5 lg:col-span-4 space-y-3`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#1C1917]">2. Capacity-Aware PFD Route</h2>
                  <button
                    type="button"
                    onClick={() => setUseAiFastestRouting((v) => !v)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      useAiFastestRouting
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-stone-200 text-stone-700'
                    }`}
                  >
                    {useAiFastestRouting ? 'AI Fastest Machine: ON' : 'Default Machine Only'}
                  </button>
                </div>

                <div className="space-y-2.5">
                  {plannedOps.map((op, idx) => {
                    const sim = simulation.ops[idx];
                    async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!newWorker.worker_name.trim() || !newWorker.email.trim()) {
      onError('Please enter Worker Name and Email.');
      return;
    }
    setSaving(true);
    try {
      await addMfgWorker({
        worker_name: newWorker.worker_name.trim(),
        email: newWorker.email.trim().toLowerCase(),
        role: newWorker.role,
        primary_machine_code: newWorker.primary_machine_code,
        active: true,
      });
      setNewWorker({ worker_name: '', email: '', role: 'operator', primary_machine_code: '' });
      await refresh();
      onToast('Worker added! They can now sign in with that email directly to the Shop-Floor Station.');
    } catch (err: any) {
      onError(err?.message || 'Failed to add worker');
    } finally {
      setSaving(false);
    }
  }

  return (
                      <div key={idx} className="rounded-xl border border-stone-200/70 bg-white/80 p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#1C1917]">
                            Op {op.opNo} · {op.operationName}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPlannedOps((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-stone-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            value={op.machineType}
                            onChange={(e) =>
                              setPlannedOps((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, machineType: e.target.value } : x))
                              )
                            }
                            placeholder="Machine type"
                            className="rounded-lg border border-stone-200 px-2 py-1 text-[11px]"
                          />
                          <input
                            type="number"
                            min={0}
                            value={op.estSetupMins}
                            onChange={(e) =>
                              setPlannedOps((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, estSetupMins: Number(e.target.value) || 0 } : x))
                              )
                            }
                            title="Setup minutes"
                            className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] tabular-nums"
                          />
                          <input
                            type="number"
                            step="0.5"
                            min={0.5}
                            value={op.estCycleMinsPerPc}
                            onChange={(e) =>
                              setPlannedOps((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, estCycleMinsPerPc: Number(e.target.value) || 1 } : x))
                              )
                            }
                            title="Cycle minutes per piece"
                            className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] tabular-nums"
                          />
                        </div>
                        {sim && (
                          <div className="flex items-center justify-between rounded-lg bg-[#FAF7F2] px-2.5 py-1.5 text-[11px]">
                            <span className="font-semibold text-[#C26D3A]">
                              {sim.recommendedMachine
                                ? `${sim.recommendedMachine.machine_code} (${sim.totalHours}h)`
                                : 'No machine'}
                            </span>
                            <span className="text-[#78716C]">
                              {formatDateShort(sim.plannedStart)} <ArrowRight className="inline h-3 w-3" />{' '}
                              {formatDateShort(sim.plannedEnd)}
                            </span>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            value={op.overrideMachineId || ''}
                            onChange={(e) =>
                              setPlannedOps((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, overrideMachineId: e.target.value || undefined } : x
                                )
                              )
                            }
                            className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium"
                          >
                            <option value="">Auto Machine (Fastest)</option>
                            {state.machines.map((m) => (
                              <option key={m.id} value={m.id}>
                                Force: {m.machine_code}
                              </option>
                            ))}
                          </select>
                          <input
                            list="factory-workers-datalist"
                            value={op.assignedWorker || ''}
                            onChange={(e) =>
                              setPlannedOps((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, assignedWorker: e.target.value } : x))
                              )
                            }
                            placeholder="Assign worker (optional)"
                            className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px]"
                          />
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setPlannedOps((prev) => [
                        ...prev,
                        {
                          opNo: String((prev.length + 2) * 10),
                          operationName: 'Drilling & Tapping',
                          machineType: 'VMC / Drilling',
                          estSetupMins: 25,
                          estCycleMinsPerPc: 4,
                        },
                      ])
                    }
                    className="inline-flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-stone-300 py-2 text-xs font-semibold text-[#78716C] hover:border-[#C26D3A] hover:text-[#C26D3A]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Operation Step
                  </button>
                </div>
              </div>

              {/* Right Column: Instant Ship Date (ATP) Hero Card */}
              <div className={`${GLASS_CARD} flex flex-col justify-between p-5 lg:col-span-4 space-y-4`}>
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#78716C]">
                      3. Instant Delivery Date (ATP)
                    </span>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      {simulation.confidencePct}% Accuracy
                    </span>
                  </div>

                  <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-white to-amber-50/70 p-4 text-center">
                    <div className="text-xs font-semibold text-[#78716C]">Estimated Customer Ship Date</div>
                    <div className="mt-1 text-2xl font-extrabold tracking-tight text-[#1C1917]">
                      {formatDateShort(simulation.estimatedShipDate)}
                    </div>
                    <div className="mt-1 text-xs text-[#78716C] tabular-nums">
                      Total Machining: <strong>{simulation.totalMachiningHours} hrs</strong> · {quantity} pcs
                    </div>
                    {simulation.daysSavedByAi > 0 && (
                      <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        <Sparkles className="h-3 w-3" />
                        AI Routing saved {simulation.daysSavedByAi} day(s) vs default machine!
                      </div>
                    )}
                  </div>

                  {/* Timeline Breakdown */}
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#78716C]">Raw Material Lead Time</span>
                      <span className="font-semibold tabular-nums">{materialLeadDays} day(s)</span>
                    </div>
                    {simulation.ops.map((o) => (
                      <div key={o.opNo} className="flex justify-between">
                        <span className="text-[#78716C]">
                          Op {o.opNo} ({o.recommendedMachine?.machine_code || 'TBD'})
                        </span>
                        <span className="font-semibold tabular-nums">{o.totalHours} hrs</span>
                      </div>
                    ))}
                    {outsourceDays > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#78716C]">Outsourced / Hardening</span>
                        <span className="font-semibold tabular-nums">{outsourceDays} day(s)</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-stone-200/70 pt-1.5">
                      <span className="text-[#78716C]">Final PDI, PPAP &amp; Packing</span>
                      <span className="font-semibold">0.5 day</span>
                    </div>
                  </div>
                </div>

                {poFormError && (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    <span>{poFormError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={saving || state.machines.length === 0}
                  onClick={() => void handleConfirmPo()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#D97706] to-[#C26D3A] px-4 py-3 text-xs font-bold text-white shadow-md transition hover:brightness-105 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? 'Locking Schedule…' : 'Confirm PO & Lock Machine Slots'}
                </button>
              </div>
            </div>

            {/* Active Purchase Orders List */}
            {state.purchaseOrders.length > 0 && (
              <div className={`${GLASS_CARD} p-5`}>
                <h3 className="mb-3 text-sm font-bold text-[#1C1917]">
                  Active Purchase Orders ({state.purchaseOrders.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200/80 text-[11px] font-bold uppercase text-[#78716C]">
                        <th className="py-2 px-2">PO No.</th>
                        <th className="py-2 px-2">Customer</th>
                        <th className="py-2 px-2">Part</th>
                        <th className="py-2 px-2">Qty</th>
                        <th className="py-2 px-2">Promised Ship Date</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 px-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.purchaseOrders.map((po) => (
                        <tr key={po.id} className="border-b border-stone-100">
                          <td className="py-2 px-2 font-bold text-[#1C1917]">{po.po_number}</td>
                          <td className="py-2 px-2">
                            <input
                              defaultValue={po.customer_name}
                              onBlur={async (e) => {
                                const val = e.target.value.trim();
                                if (val && val !== po.customer_name) {
                                  await updatePurchaseOrder(po.id, { customer_name: val });
                                  await refresh();
                                  onToast(`Updated customer for ${po.po_number}`);
                                }
                              }}
                              className="w-36 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[#57534E] hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-2 font-semibold">
                            {po.part_no} {po.part_name ? `· ${po.part_name}` : ''}
                          </td>
                          <td className="py-2 px-2 tabular-nums">
                            <input
                              type="number"
                              min={1}
                              defaultValue={po.quantity}
                              onBlur={async (e) => {
                                const n = Math.max(1, Math.round(Number(e.target.value) || po.quantity));
                                if (n !== po.quantity) {
                                  await updatePurchaseOrder(po.id, { quantity: n });
                                  await refresh();
                                  onToast(`Updated quantity for ${po.po_number} to ${n}`);
                                }
                              }}
                              className="w-16 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold tabular-nums hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-2 font-bold text-[#C26D3A] tabular-nums">
                            <input
                              type="date"
                              defaultValue={po.promised_ship_date || ''}
                              onBlur={async (e) => {
                                const val = e.target.value;
                                if (val && val !== po.promised_ship_date) {
                                  await updatePurchaseOrder(po.id, { promised_ship_date: val });
                                  await refresh();
                                  onToast(`Updated ship date for ${po.po_number}`);
                                }
                              }}
                              className="rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-xs font-bold text-[#C26D3A] hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={po.status}
                              onChange={(e) =>
                                void handleUpdatePoStatus(po.id, e.target.value as MfgPurchaseOrder['status'])
                              }
                              className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-amber-900"
                            >
                              <option value="scheduled">Scheduled</option>
                              <option value="in_production">In Production</option>
                              <option value="completed">Completed</option>
                              <option value="dispatched">Dispatched</option>
                            </select>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeletePo(po)}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                              title="Delete PO and free machine slots"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== SUB-TAB 3: SHOP-FLOOR WORKER TIMER & CALIBRATION ==================== */}
        {subTab === 'worker' && (
          <ShopFloorStation
            companyKey={companyKey}
            companyName={companyName}
            currentUserName={currentUserName}
            state={state}
            selectedSlotId={selectedSlotId}
            onSelectSlotId={setSelectedSlotId}
            activeHeader={activeHeader}
            activeControlPlanRows={activeControlPlanRows}
            onRefresh={refresh}
            onSlotStatusSynced={(slotId, status) => {
              setState((prev) => ({
                ...prev,
                scheduleSlots: prev.scheduleSlots.map((slot) =>
                  slot.id === slotId ? { ...slot, status } : slot
                ),
              }));
            }}
            onToast={onToast}
            onError={onError}
          />
        )}

        {/* ==================== SUB-TAB 4: MACHINES & CAPACITY MASTER ==================== */}
        {subTab === 'machines' && (
          <div className={`${GLASS_CARD} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#1C1917]">Plant Machines &amp; Capacity Registry</h2>
                <p className="text-xs text-[#78716C]">
                  Isolated to <strong>{companyName}</strong> — drives finite-capacity Gantt scheduling and dynamic PFD routing.
                </p>
              </div>
            </div>

            <form onSubmit={handleAddMachine} className="grid grid-cols-2 gap-2.5 rounded-2xl border border-stone-200/80 bg-[#FAF7F2]/80 p-3.5 md:grid-cols-7">
              <input
                value={newMachine.machine_code}
                onChange={(e) => setNewMachine({ ...newMachine, machine_code: e.target.value })}
                placeholder="Code (CNC-03) *"
                required
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold"
              />
              <input
                value={newMachine.machine_name}
                onChange={(e) => setNewMachine({ ...newMachine, machine_name: e.target.value })}
                placeholder="Machine Name *"
                required
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs md:col-span-2"
              />
              <select
                value={newMachine.machine_type}
                onChange={(e) => setNewMachine({ ...newMachine, machine_type: e.target.value })}
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="CNC Turning">CNC Turning</option>
                <option value="HMC Milling">HMC Milling</option>
                <option value="VMC / Drilling">VMC / Drilling</option>
                <option value="Cylindrical Grinding">Cylindrical Grinding</option>
                <option value="Heat Treatment">Heat Treatment</option>
              </select>
              <input
                type="number"
                min={4}
                max={24}
                value={newMachine.shift_hours_per_day}
                onChange={(e) => setNewMachine({ ...newMachine, shift_hours_per_day: Number(e.target.value) || 16 })}
                placeholder="Shift hrs/day"
                title="Working shift hours per day"
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs tabular-nums"
              />
              <input
                type="number"
                min={40}
                max={100}
                value={newMachine.efficiency_pct}
                onChange={(e) => setNewMachine({ ...newMachine, efficiency_pct: Number(e.target.value) || 85 })}
                placeholder="OEE %"
                title="Machine Efficiency / OEE %"
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs tabular-nums"
              />
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#C26D3A] px-3 py-2 text-xs font-bold text-white hover:bg-[#A85A2B]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-bold uppercase text-[#78716C]">
                    <th className="py-2 px-2">Code</th>
                    <th className="py-2 px-2">Machine Name</th>
                    <th className="py-2 px-2">Type</th>
                    <th className="py-2 px-2">Rate (₹/hr)</th>
                    <th className="py-2 px-2">Shift (h/d)</th>
                    <th className="py-2 px-2">OEE %</th>
                    <th className="py-2 px-2">Next PM</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 px-2 text-center">Del</th>
                  </tr>
                </thead>
                <tbody>
                  {state.machines.map((m) => (
                    <tr key={m.id} className="border-b border-stone-100">
                      <td className="py-2 px-2 font-bold text-[#1C1917]">{m.machine_code}</td>
                      <td className="py-2 px-2">
                        <input
                          defaultValue={m.machine_name}
                          onBlur={async (e) => {
                            const val = e.target.value.trim();
                            if (val && val !== m.machine_name) {
                              await updateMfgMachine(m.id, { machine_name: val });
                              await refresh();
                              onToast(`Updated ${m.machine_code} name`);
                            }
                          }}
                          className="w-40 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-semibold hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={m.machine_type}
                          onChange={async (e) => {
                            await updateMfgMachine(m.id, { machine_type: e.target.value });
                            await refresh();
                            onToast(`Updated ${m.machine_code} type`);
                          }}
                          className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs text-[#57534E]"
                        >
                          <option value="CNC Turning">CNC Turning</option>
                          <option value="HMC Milling">HMC Milling</option>
                          <option value="VMC / Drilling">VMC / Drilling</option>
                          <option value="Cylindrical Grinding">Cylindrical Grinding</option>
                          <option value="Heat Treatment">Heat Treatment</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          defaultValue={m.hourly_rate}
                          onBlur={async (e) => {
                            const n = Math.max(0, Number(e.target.value) || 0);
                            if (n !== m.hourly_rate) {
                              await updateMfgMachine(m.id, { hourly_rate: n });
                              await refresh();
                              onToast(`Updated ${m.machine_code} hourly rate to ₹${n}/hr`);
                            }
                          }}
                          className="w-20 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-[#C26D3A] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={4}
                          max={24}
                          defaultValue={m.shift_hours_per_day}
                          onBlur={async (e) => {
                            const n = Math.max(4, Math.min(24, Number(e.target.value) || 16));
                            if (n !== m.shift_hours_per_day) {
                              await updateMfgMachine(m.id, { shift_hours_per_day: n });
                              await refresh();
                              onToast(`Updated ${m.machine_code} shift to ${n}h/d`);
                            }
                          }}
                          className="w-16 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs tabular-nums focus:border-[#C26D3A] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={40}
                          max={100}
                          defaultValue={m.efficiency_pct}
                          onBlur={async (e) => {
                            const n = Math.max(40, Math.min(100, Number(e.target.value) || 85));
                            if (n !== m.efficiency_pct) {
                              await updateMfgMachine(m.id, { efficiency_pct: n });
                              await refresh();
                              onToast(`Updated ${m.machine_code} OEE to ${n}%`);
                            }
                          }}
                          className="w-16 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-semibold text-emerald-700 tabular-nums focus:border-[#C26D3A] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="date"
                          defaultValue={m.next_pm_date ? m.next_pm_date.slice(0, 10) : ''}
                          onBlur={async (e) => {
                            const val = e.target.value || null;
                            if (val !== (m.next_pm_date ? m.next_pm_date.slice(0, 10) : null)) {
                              await updateMfgMachine(m.id, { next_pm_date: val });
                              await refresh();
                              onToast(`Updated ${m.machine_code} PM schedule`);
                            }
                          }}
                          className="rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[11px] tabular-nums focus:border-[#C26D3A] focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={m.status}
                          onChange={async (e) => {
                            await updateMfgMachine(m.id, { status: e.target.value as MfgMachine['status'] });
                            await refresh();
                            onToast(`Updated ${m.machine_code} status`);
                          }}
                          className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-emerald-800"
                        >
                          <option value="idle">Idle</option>
                          <option value="running">Running</option>
                          <option value="maintenance">Maintenance</option>
                          <option value="offline">Offline</option>
                        </select>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Remove machine ${m.machine_code} (${m.machine_name})?`)) return;
                            await deleteMfgMachine(m.id);
                            await refresh();
                            onToast(`Removed ${m.machine_code}`);
                          }}
                          className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ==================== SUB-TAB 5: COMPANY WORKERS & SHOP-FLOOR LOGINS ==================== */}
        {subTab === 'workers' && (
          <div className={`${GLASS_CARD} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#1C1917]">
                  Company Workers &amp; Direct Shop-Floor Logins ({state.workers.length})
                </h2>
                <p className="text-xs text-[#78716C]">
                  Add a worker&apos;s email here. When an <strong>Operator</strong> signs in with Google/email, they land <strong>directly in the Shop-Floor Timer</strong> with zero access to RFQ prices, margins, or owner controls.
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleAddWorker(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
              <input
                required
                value={newWorker.worker_name}
                onChange={(e) => setNewWorker({ ...newWorker, worker_name: e.target.value })}
                placeholder="Worker Name (e.g. Rakesh K.)"
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold"
              />
              <input
                required
                type="email"
                value={newWorker.email}
                onChange={(e) => setNewWorker({ ...newWorker, email: e.target.value })}
                placeholder="Worker Email (Google / Gmail)"
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs"
              />
              <select
                value={newWorker.role}
                onChange={(e) => setNewWorker({ ...newWorker, role: e.target.value as MfgWorker['role'] })}
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold"
              >
                <option value="operator">Operator (Shop-Floor Only)</option>
                <option value="supervisor">Supervisor (Full Factory OS)</option>
                <option value="qa">QA Engineer (Full Workspace)</option>
              </select>
              <select
                value={newWorker.primary_machine_code}
                onChange={(e) => setNewWorker({ ...newWorker, primary_machine_code: e.target.value })}
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="">Any Machine</option>
                {state.machines.map((m) => (
                  <option key={m.id} value={m.machine_code}>
                    {m.machine_code} · {m.machine_type}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#C26D3A] px-3 py-2 text-xs font-bold text-white hover:bg-[#A85A2B] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Worker
              </button>
            </form>

            {state.workers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-xs text-[#78716C]">
                No workers added yet. Add your first CNC operator&apos;s email above to enable direct Shop-Floor login.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-[11px] font-bold uppercase text-[#78716C]">
                      <th className="py-2 px-2">Worker Name</th>
                      <th className="py-2 px-2">Login Email</th>
                      <th className="py-2 px-2">Role</th>
                      <th className="py-2 px-2">Primary Machine</th>
                      <th className="py-2 px-2">Access</th>
                      <th className="py-2 px-2 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.workers.map((w) => (
                      <tr key={w.id} className="border-b border-stone-100">
                        <td className="py-2 px-2">
                          <input
                            defaultValue={w.worker_name}
                            onBlur={async (e) => {
                              const val = e.target.value.trim();
                              if (val && val !== w.worker_name) {
                                await updateMfgWorker(w.id, { worker_name: val });
                                await refresh();
                                onToast(`Updated worker name to ${val}`);
                              }
                            }}
                            className="w-36 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-bold hover:border-stone-200 focus:border-[#C26D3A] focus:bg-white focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-2 font-mono text-[11px] text-[#57534E]">{w.email}</td>
                        <td className="py-2 px-2">
                          <select
                            value={w.role}
                            onChange={async (e) => {
                              await updateMfgWorker(w.id, { role: e.target.value as MfgWorker['role'] });
                              await refresh();
                              onToast(`Updated ${w.worker_name}'s role`);
                            }}
                            className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-semibold"
                          >
                            <option value="operator">Operator (Shop-Floor Only)</option>
                            <option value="supervisor">Supervisor</option>
                            <option value="qa">QA Engineer</option>
                          </select>
                        </td>
                        <td className="py-2 px-2">
                          <select
                            value={w.primary_machine_code || ''}
                            onChange={async (e) => {
                              await updateMfgWorker(w.id, { primary_machine_code: e.target.value });
                              await refresh();
                              onToast(`Updated ${w.worker_name}'s machine`);
                            }}
                            className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs"
                          >
                            <option value="">Any Machine</option>
                            {state.machines.map((m) => (
                              <option key={m.id} value={m.machine_code}>
                                {m.machine_code}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await updateMfgWorker(w.id, { active: !w.active });
                              await refresh();
                              onToast(`${w.worker_name} ${!w.active ? 'enabled' : 'disabled'}`);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              w.active
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-stone-200 text-stone-600'
                            }`}
                          >
                            {w.active ? 'Active' : 'Disabled'}
                          </button>
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`Remove worker ${w.worker_name} (${w.email})?`)) return;
                              await deleteMfgWorker(w.id);
                              await refresh();
                              onToast(`Removed worker ${w.worker_name}`);
                            }}
                            className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
