import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  GripVertical,
  Play,
  Plus,
  Save,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  assignScheduleSlot,
  type FactoryOsState,
  type MfgMachine,
  type MfgScheduleSlot,
} from '../lib/factoryOsApi';

interface InteractiveTimetableProps {
  state: FactoryOsState;
  skipSundays: boolean;
  onChangeSkipSundays: (v: boolean) => void;
  onOpenNewPo: () => void;
  onOpenWorkerTimer: (slotId: string) => void;
  onSimulateBreakdown: (machineCode: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const GLASS_CARD =
  'rounded-2xl border border-white/85 bg-white/75 backdrop-blur-xl shadow-[0_8px_30px_rgba(120,96,72,0.08)]';

const DAY_START_HOUR = 6; // 06:00
const DAY_END_HOUR = 22; // 22:00 (16-hour detailed hourly grid)
const DAY_HOURS = Array.from({ length: DAY_END_HOUR - DAY_START_HOUR }, (_, i) => DAY_START_HOUR + i);

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatSlotDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '15m';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  return `${+hours.toFixed(1)}h`;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const InteractiveTimetable: React.FC<InteractiveTimetableProps> = ({
  state,
  skipSundays,
  onChangeSkipSundays,
  onOpenNewPo,
  onOpenWorkerTimer,
  onSimulateBreakdown,
  onRefresh,
  onToast,
  onError,
}) => {
  const [zoomMode, setZoomMode] = useState<'6day' | 'day'>('day');
  const [anchorDate, setAnchorDate] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });

  // Drag-and-drop state
  const [draggingSlotId, setDraggingSlotId] = useState<string | null>(null);
  const [dragOverMachineId, setDragOverMachineId] = useState<string | null>(null);
  const [dragPreviewText, setDragPreviewText] = useState<string | null>(null);
  const [savingDrop, setSavingDrop] = useState(false);

  // Operation Inspector Modal state
  const [inspectSlot, setInspectSlot] = useState<MfgScheduleSlot | null>(null);
  const [editOpNo, setEditOpNo] = useState('');
  const [editOpName, setEditOpName] = useState('');
  const [editMachineId, setEditMachineId] = useState('');
  const [editWorker, setEditWorker] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editStartLocal, setEditStartLocal] = useState('');
  const [editEndLocal, setEditEndLocal] = useState('');
  const [editSetupMins, setEditSetupMins] = useState(30);
  const [editCycleMins, setEditCycleMins] = useState(5);
  const [editStatus, setEditStatus] = useState<MfgScheduleSlot['status']>('scheduled');
  const [savingModal, setSavingModal] = useState(false);

  const ganttDays = useMemo(() => {
    return Array.from({ length: 6 }, (_, i) => new Date(anchorDate.getTime() + i * 86400 * 1000));
  }, [anchorDate]);

  // Visible time window [windowStartMs, windowEndMs]
  const { windowStartMs, windowEndMs } = useMemo(() => {
    if (zoomMode === 'day') {
      const s = new Date(anchorDate.getTime());
      s.setHours(DAY_START_HOUR, 0, 0, 0);
      const e = new Date(anchorDate.getTime());
      e.setHours(DAY_END_HOUR, 0, 0, 0);
      return { windowStartMs: s.getTime(), windowEndMs: e.getTime() };
    }
    const s = anchorDate.getTime();
    return { windowStartMs: s, windowEndMs: s + 6 * 86400 * 1000 };
  }, [anchorDate, zoomMode]);

  const windowSpanMs = Math.max(3600000, windowEndMs - windowStartMs);

  function shiftDate(deltaDays: number) {
    setAnchorDate((prev) => new Date(prev.getTime() + deltaDays * 86400 * 1000));
  }

  function resetToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    setAnchorDate(d);
  }

  function openInspector(slot: MfgScheduleSlot) {
    setInspectSlot(slot);
    setEditOpNo(slot.op_no || '');
    setEditOpName(slot.operation_name || '');
    setEditMachineId(slot.machine_id || '');
    setEditWorker(slot.assigned_worker || '');
    setEditInstructions(slot.worker_instructions || '');
    setEditStartLocal(toDatetimeLocalValue(slot.planned_start));
    setEditEndLocal(toDatetimeLocalValue(slot.planned_end));
    setEditSetupMins(Number(slot.est_setup_mins) || 30);
    setEditCycleMins(Number(slot.est_cycle_mins_per_pc) || 5);
    setEditStatus(slot.status || 'scheduled');
  }

  function computeDropStartMs(clientX: number, trackEl: HTMLElement): number {
    const rect = trackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.98, (clientX - rect.left) / Math.max(1, rect.width)));
    const rawMs = windowStartMs + ratio * windowSpanMs;
    // Snap to crisp 30-minute intervals
    const snapMs = 30 * 60 * 1000;
    return Math.round(rawMs / snapMs) * snapMs;
  }

  async function handleDropOnMachine(e: React.DragEvent<HTMLDivElement>, targetMachine: MfgMachine) {
    e.preventDefault();
    const slotId = e.dataTransfer.getData('text/plain') || draggingSlotId;
    setDraggingSlotId(null);
    setDragOverMachineId(null);
    setDragPreviewText(null);
    if (!slotId) return;

    const slot = state.scheduleSlots.find((s) => s.id === slotId);
    if (!slot) return;

    const origDurationMs = Math.max(
      30 * 60 * 1000,
      new Date(slot.planned_end).getTime() - new Date(slot.planned_start).getTime()
    );
    const newStartMs = computeDropStartMs(e.clientX, e.currentTarget);
    const newEndMs = newStartMs + origDurationMs;
    const newStartIso = new Date(newStartMs).toISOString();
    const newEndIso = new Date(newEndMs).toISOString();

    setSavingDrop(true);
    try {
      await assignScheduleSlot({
        slotId: slot.id,
        machineId: targetMachine.id,
        plannedStart: newStartIso,
        plannedEnd: newEndIso,
        routingReason: `Dragged to ${targetMachine.machine_code} (${formatClock(newStartIso)}–${formatClock(newEndIso)})`,
      });
      await onRefresh();
      onToast(
        `Moved Op ${slot.op_no} → ${targetMachine.machine_code} (${new Date(newStartMs).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
        })}, ${formatClock(newStartIso)}–${formatClock(newEndIso)})`
      );
    } catch (err: any) {
      onError(err?.message || 'Failed to move operation');
    } finally {
      setSavingDrop(false);
    }
  }

  async function handleSaveInspector(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectSlot) return;
    const startMs = new Date(editStartLocal).getTime();
    const endMs = new Date(editEndLocal).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      onError('End time must be after Start time.');
      return;
    }

    setSavingModal(true);
    try {
      const m = state.machines.find((x) => x.id === editMachineId);
      await assignScheduleSlot({
        slotId: inspectSlot.id,
        opNo: editOpNo.trim() || inspectSlot.op_no,
        operationName: editOpName.trim() || inspectSlot.operation_name,
        machineId: editMachineId || null,
        assignedWorker: editWorker.trim(),
        workerInstructions: editInstructions.trim(),
        plannedStart: new Date(startMs).toISOString(),
        plannedEnd: new Date(endMs).toISOString(),
        estSetupMins: editSetupMins,
        estCycleMinsPerPc: editCycleMins,
        status: editStatus,
        routingReason: m
          ? `Scheduled on ${m.machine_code}${editWorker.trim() ? ` · ${editWorker.trim()}` : ''}`
          : inspectSlot.routing_reason,
      });
      setInspectSlot(null);
      await onRefresh();
      onToast(`Saved Op ${editOpNo} (${m?.machine_code || 'Unassigned'}${editWorker.trim() ? ` · ${editWorker.trim()}` : ''})`);
    } catch (err: any) {
      onError(err?.message || 'Failed to save operation');
    } finally {
      setSavingModal(false);
    }
  }

  function handleRecalcEndFromEstimate() {
    if (!inspectSlot) return;
    const startMs = new Date(editStartLocal).getTime();
    if (!Number.isFinite(startMs)) return;
    const wo = state.workOrders.find((w) => w.id === inspectSlot.work_order_id);
    const mach = state.machines.find((m) => m.id === editMachineId);
    const qty = wo?.batch_qty || 1;
    const eff = Math.max(50, mach?.efficiency_pct || 85) / 100;
    const hrs = editSetupMins / 60 + ((qty * editCycleMins) / 60) / eff;
    const nextEnd = new Date(startMs + Math.max(0.25, hrs) * 3600000);
    setEditEndLocal(toDatetimeLocalValue(nextEnd.toISOString()));
  }

  const nowMs = Date.now();
  const nowLinePct =
    nowMs >= windowStartMs && nowMs <= windowEndMs
      ? ((nowMs - windowStartMs) / windowSpanMs) * 100
      : null;

  const inspectWo = inspectSlot
    ? state.workOrders.find((w) => w.id === inspectSlot.work_order_id) || null
    : null;
  const inspectPo = inspectWo
    ? state.purchaseOrders.find((p) => p.id === inspectWo.po_id) || null
    : null;

  return (
    <div className={`${GLASS_CARD} p-5 lg:col-span-9`}>
      {/* Top Controls Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#1C1917]">
              Interactive Machine Timetable (Drag &amp; Drop · Hours &amp; Dates)
            </h2>
            {savingDrop && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                Saving move…
              </span>
            )}
            {dragPreviewText && (
              <span className="rounded-full bg-[#C26D3A] px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                Drop → {dragPreviewText}
              </span>
            )}
          </div>
          <p className="text-xs text-[#78716C]">
            Drag any operation bar across machines or time slots (30-min snap) · Click any bar to assign worker, edit hours &amp; add instructions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Zoom Mode Toggle: Hourly Day vs 6-Day */}
          <div className="inline-flex rounded-full border border-stone-200 bg-[#FAF7F2] p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setZoomMode('day')}
              className={`rounded-full px-3 py-1 transition ${
                zoomMode === 'day' ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#78716C]'
              }`}
            >
              Day (Hourly)
            </button>
            <button
              type="button"
              onClick={() => setZoomMode('6day')}
              className={`rounded-full px-3 py-1 transition ${
                zoomMode === '6day' ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#78716C]'
              }`}
            >
              6-Day View
            </button>
          </div>

          {/* Date Navigation */}
          <div className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white/90 px-1.5 py-0.5 text-xs">
            <button
              type="button"
              onClick={() => shiftDate(zoomMode === 'day' ? -1 : -6)}
              className="rounded-full p-1 text-[#57534E] hover:bg-stone-100"
              title="Previous"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetToday}
              className="px-1.5 text-[11px] font-bold text-[#1C1917] hover:text-[#C26D3A]"
            >
              {zoomMode === 'day'
                ? anchorDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
                : 'Today'}
            </button>
            <button
              type="button"
              onClick={() => shiftDate(zoomMode === 'day' ? 1 : 6)}
              className="rounded-full p-1 text-[#57534E] hover:bg-stone-100"
              title="Next"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-stone-200 bg-white/80 px-3 py-1 text-[11px] font-semibold text-[#57534E]">
            <input
              type="checkbox"
              checked={skipSundays}
              onChange={(e) => onChangeSkipSundays(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#C26D3A]"
            />
            Skip Sun &amp; PM
          </label>

          <button
            type="button"
            onClick={onOpenNewPo}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#C26D3A] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#A85A2B]"
          >
            <Plus className="h-3.5 w-3.5" />
            New PO
          </button>
        </div>
      </div>

      {/* Timetable Grid */}
      <div className="overflow-x-auto">
        <div className={zoomMode === 'day' ? 'min-w-[820px]' : 'min-w-[740px]'}>
          {/* Header Scale */}
          <div className="mb-2 grid grid-cols-12 items-end gap-2 border-b border-stone-200/80 pb-2">
            <div className="col-span-2 text-[11px] font-bold uppercase tracking-wider text-[#78716C]">
              Machine
            </div>
            <div className="col-span-10">
              {zoomMode === 'day' ? (
                <div className="grid grid-cols-16 text-center text-[10px] font-bold text-[#78716C] tabular-nums">
                  {DAY_HOURS.map((hr) => (
                    <div key={hr} className="border-l border-stone-200/60 first:border-none">
                      {String(hr).padStart(2, '0')}:00
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-6 text-center">
                  {ganttDays.map((d) => (
                    <div key={d.toISOString()} className="border-l border-stone-200/60 first:border-none">
                      <div className="text-[11px] font-bold uppercase text-[#57534E]">
                        {d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}
                      </div>
                      <div className="mt-0.5 flex justify-around text-[9px] font-medium text-[#A8A29E] tabular-nums">
                        <span>08h</span>
                        <span>16h</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Machine Rows */}
          <div className="space-y-2.5">
            {state.machines.map((m) => {
              const mSlots = state.scheduleSlots.filter(
                (s) => s.machine_id === m.id && s.status !== 'completed'
              );
              const busyHrs = mSlots.reduce((acc, s) => {
                const h = Math.max(
                  0.25,
                  (new Date(s.planned_end).getTime() - new Date(s.planned_start).getTime()) / 3600000
                );
                return acc + h;
              }, 0);
              const idleHrs = Math.max(0, Math.round(m.shift_hours_per_day * 6 - busyHrs));
              const isDropTarget = dragOverMachineId === m.id;

              // Filter & position visible slots in current zoom window
              const positioned = mSlots
                .map((slot) => {
                  const sRaw = new Date(slot.planned_start).getTime();
                  const eRaw = new Date(slot.planned_end).getTime();
                  if (eRaw <= windowStartMs || sRaw >= windowEndMs) return null;
                  const sMs = Math.max(windowStartMs, sRaw);
                  const eMs = Math.min(windowEndMs, eRaw);
                  const leftPct = ((sMs - windowStartMs) / windowSpanMs) * 100;
                  const widthPct = Math.max(zoomMode === 'day' ? 5.5 : 8.5, ((eMs - sMs) / windowSpanMs) * 100);
                  const rawHrs = Math.max(0.1, (eRaw - sRaw) / 3600000);
                  return { slot, leftPct, widthPct: Math.min(100 - leftPct, widthPct), rawHrs };
                })
                .filter(Boolean) as Array<{
                slot: MfgScheduleSlot;
                leftPct: number;
                widthPct: number;
                rawHrs: number;
              }>;

              // Non-overlapping sub-lanes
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
              const rowHeightPx = Math.max(56, totalLanes * 40 + 12);

              return (
                <div key={m.id} className="grid grid-cols-12 items-center gap-2">
                  {/* Left Machine Label */}
                  <div className="col-span-2 pr-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-[#1C1917]">{m.machine_code}</span>
                      {mSlots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSimulateBreakdown(m.machine_code)}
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

                  {/* Interactive Drop Track */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverMachineId(m.id);
                      const ms = computeDropStartMs(e.clientX, e.currentTarget);
                      setDragPreviewText(
                        `${m.machine_code} · ${new Date(ms).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })} ${formatClock(new Date(ms).toISOString())}`
                      );
                    }}
                    onDragLeave={() => {
                      if (dragOverMachineId === m.id) setDragOverMachineId(null);
                    }}
                    onDrop={(e) => void handleDropOnMachine(e, m)}
                    style={{ height: `${rowHeightPx}px` }}
                    className={`relative col-span-10 overflow-hidden rounded-xl border transition ${
                      isDropTarget
                        ? 'border-[#C26D3A] bg-amber-50/75 ring-2 ring-[#C26D3A]/35'
                        : 'border-stone-200/75 bg-[#FAF7F2]/90'
                    }`}
                  >
                    {/* Vertical Grid Dividers */}
                    {zoomMode === 'day' ? (
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-16">
                        {DAY_HOURS.map((hr) => (
                          <div key={hr} className="border-r border-stone-200/50 last:border-none" />
                        ))}
                      </div>
                    ) : (
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-6">
                        {ganttDays.map((d) => {
                          const isSun = skipSundays && d.getDay() === 0;
                          return (
                            <div
                              key={d.toISOString()}
                              className={`border-r border-stone-200/55 last:border-none ${
                                isSun ? 'bg-stone-200/35' : ''
                              }`}
                            />
                          );
                        })}
                      </div>
                    )}

                    {/* Current Time Needle */}
                    {nowLinePct !== null && (
                      <div
                        style={{ left: `${nowLinePct}%` }}
                        className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-rose-500/75"
                        title="Current Time"
                      />
                    )}

                    {/* PM Blackout Block */}
                    {m.next_pm_date && (() => {
                      const pmMs = new Date(`${m.next_pm_date.slice(0, 10)}T08:00:00`).getTime();
                      const pmEndMs = pmMs + 4 * 3600000;
                      if (pmEndMs > windowStartMs && pmMs < windowEndMs) {
                        const left = ((Math.max(windowStartMs, pmMs) - windowStartMs) / windowSpanMs) * 100;
                        const width = Math.max(
                          4,
                          ((Math.min(windowEndMs, pmEndMs) - Math.max(windowStartMs, pmMs)) / windowSpanMs) * 100
                        );
                        return (
                          <div
                            style={{ left: `${left}%`, width: `${width}%` }}
                            className="pointer-events-none absolute top-1.5 bottom-1.5 z-10 flex items-center justify-center rounded-md border border-stone-400/70 bg-stone-300/80 text-[9px] font-bold text-stone-700"
                            title={`Scheduled Preventive Maintenance (4h) on ${m.next_pm_date.slice(0, 10)}`}
                          >
                            PM 4h
                          </div>
                        );
                      }
                      return null;
                    })()}

                    {/* Empty Idle Banner or Draggable Operation Bars */}
                    {withLanes.length === 0 ? (
                      <div className="pointer-events-none absolute inset-1.5 flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300/70 bg-emerald-500/10 text-xs font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        {zoomMode === 'day'
                          ? `Open on ${anchorDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} — Drop job here`
                          : `IDLE ${idleHrs}h — Drop job here or create PO`}
                      </div>
                    ) : (
                      <>
                        {withLanes.map(({ slot, leftPct, widthPct, rawHrs, lane }) => {
                          const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
                          const po = wo ? state.purchaseOrders.find((p) => p.id === wo.po_id) : null;
                          const durLabel = formatSlotDuration(rawHrs);
                          const timeRange = `${formatClock(slot.planned_start)}–${formatClock(slot.planned_end)}`;
                          const topPx = 6 + lane * 40;
                          const isDragging = draggingSlotId === slot.id;
                          const statusBg =
                            slot.status === 'running'
                              ? 'from-emerald-600 to-emerald-500 border-emerald-300'
                              : slot.status === 'setup'
                                ? 'from-blue-600 to-blue-500 border-blue-300'
                                : slot.status === 'paused'
                                  ? 'from-amber-600 to-amber-500 border-amber-300'
                                  : 'from-[#D97706] to-[#C26D3A] border-amber-300/80';

                          return (
                            <div
                              key={slot.id}
                              draggable
                              onDragStart={(e) => {
                                setDraggingSlotId(slot.id);
                                e.dataTransfer.setData('text/plain', slot.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDraggingSlotId(null);
                                setDragOverMachineId(null);
                                setDragPreviewText(null);
                              }}
                              onClick={() => openInspector(slot)}
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                top: `${topPx}px`,
                                height: '34px',
                              }}
                              className={`group absolute z-20 flex cursor-grab items-center gap-1 overflow-hidden rounded-lg border bg-gradient-to-r px-2 text-white shadow-xs transition hover:z-30 hover:brightness-105 active:cursor-grabbing ${statusBg} ${
                                isDragging ? 'opacity-45' : ''
                              }`}
                              title={`${po?.po_number || wo?.wo_number || 'WO'} · Op ${slot.op_no} ${slot.operation_name}\n${timeRange} (${durLabel})${
                                slot.assigned_worker ? `\nWorker: ${slot.assigned_worker}` : ''
                              }${slot.worker_instructions ? `\nNote: ${slot.worker_instructions}` : ''}\nDrag to move · Click to edit`}
                            >
                              <GripVertical className="h-3 w-3 shrink-0 opacity-70" />
                              <div className="min-w-0 flex-1 leading-tight">
                                <div className="flex items-center gap-1 truncate text-[10px] font-bold">
                                  <span className="truncate">
                                    {wo?.part_no || po?.po_number || 'Job'} · Op {slot.op_no}
                                  </span>
                                  {slot.assigned_worker && (
                                    <span className="shrink-0 rounded bg-white/20 px-1 text-[9px]">
                                      {slot.assigned_worker.split(' ')[0]}
                                    </span>
                                  )}
                                  {slot.worker_instructions && (
                                    <FileText className="h-2.5 w-2.5 shrink-0 text-amber-100" />
                                  )}
                                </div>
                                <div className="truncate text-[9px] text-white/85 tabular-nums">
                                  {timeRange} ({durLabel})
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {zoomMode === '6day' && idleHrs >= 8 && (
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

      {/* ==================== OPERATION INSPECTOR & WORKER DISPATCH MODAL ==================== */}
      {inspectSlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          onClick={() => setInspectSlot(null)}
        >
          <form
            onSubmit={(e) => void handleSaveInspector(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-3xl border border-white/90 bg-[#FAF7F2] shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-stone-200/80 bg-white/85 px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#C26D3A]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#A35629]">
                    {inspectPo?.po_number || inspectWo?.wo_number || 'Work Order'}
                  </span>
                  <span className="text-xs font-bold text-[#1C1917]">
                    {inspectWo?.part_no || inspectPo?.part_no || ''}
                  </span>
                  <span className="text-[11px] text-[#78716C]">
                    · Qty {inspectWo?.batch_qty || inspectPo?.quantity || '—'}
                  </span>
                </div>
                <h3 className="mt-1 text-sm font-bold text-[#1C1917]">
                  Edit Operation, Timing, Machine &amp; Worker Instructions
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectSlot(null)}
                className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="max-h-[72vh] space-y-3.5 overflow-y-auto p-5 text-xs">
              {/* Op No & Operation Name */}
              <div className="grid grid-cols-4 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase text-[#78716C]">Op #</label>
                  <input
                    value={editOpNo}
                    onChange={(e) => setEditOpNo(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-bold"
                  />
                </div>
                <div className="col-span-3">
                  <label className="text-[10px] font-bold uppercase text-[#78716C]">Operation Name</label>
                  <input
                    value={editOpName}
                    onChange={(e) => setEditOpName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Machine & Status */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[#78716C]">
                    <Wrench className="h-3 w-3 text-[#C26D3A]" /> Assigned Machine
                  </label>
                  <select
                    value={editMachineId}
                    onChange={(e) => setEditMachineId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold"
                  >
                    <option value="">Unassigned</option>
                    {state.machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.machine_code} · {m.machine_type}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-[#78716C]">Operation Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as MfgScheduleSlot['status'])}
                    className="mt-1 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs font-semibold"
                  >
                    <option value="scheduled">Queued / Scheduled</option>
                    <option value="setup">In Setup</option>
                    <option value="running">Running</option>
                    <option value="paused">Paused</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              {/* Exact Date & Hour Timings */}
              <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1C1917]">
                    <Calendar className="h-3.5 w-3.5 text-[#C26D3A]" /> Exact Schedule Timing (Date &amp; Hour)
                  </span>
                  <button
                    type="button"
                    onClick={handleRecalcEndFromEstimate}
                    className="rounded-full bg-[#C26D3A]/10 px-2.5 py-0.5 text-[10px] font-bold text-[#A35629] hover:bg-[#C26D3A]/20"
                  >
                    Auto-calc End Time
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="text-[10px] font-semibold text-[#78716C]">Start Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      value={editStartLocal}
                      onChange={(e) => setEditStartLocal(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#78716C]">End Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      value={editEndLocal}
                      onChange={(e) => setEditEndLocal(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#78716C]">Est. Setup (mins)</label>
                    <input
                      type="number"
                      min={0}
                      value={editSetupMins}
                      onChange={(e) => setEditSetupMins(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#78716C]">Est. Cycle (min/pc)</label>
                    <input
                      type="number"
                      step="0.1"
                      min={0.1}
                      value={editCycleMins}
                      onChange={(e) => setEditCycleMins(Math.max(0.1, Number(e.target.value) || 1))}
                      className="mt-0.5 w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Assign Worker */}
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[#78716C]">
                  <User className="h-3 w-3 text-[#C26D3A]" /> Assign Worker / Operator
                </label>
                <input
                  value={editWorker}
                  onChange={(e) => setEditWorker(e.target.value)}
                  placeholder="Type or tap a worker below…"
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold"
                />
                {state.workers.filter((w) => w.active).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {state.workers
                      .filter((w) => w.active)
                      .map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => setEditWorker(w.worker_name)}
                          className={`rounded-full px-2.5 py-1 text-[10px] font-bold transition ${
                            editWorker.trim().toLowerCase() === w.worker_name.toLowerCase()
                              ? 'bg-[#C26D3A] text-white'
                              : 'border border-stone-200 bg-white text-[#57534E] hover:border-[#C26D3A]'
                          }`}
                        >
                          {w.worker_name}
                          {w.primary_machine_code ? ` (${w.primary_machine_code})` : ''}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* Special Worker Instructions */}
              <div>
                <label className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[#78716C]">
                  <FileText className="h-3 w-3 text-[#C26D3A]" /> Instructions for Worker (Shown Live on Shop-Floor Timer)
                </label>
                <textarea
                  rows={3}
                  value={editInstructions}
                  onChange={(e) => setEditInstructions(e.target.value)}
                  placeholder="e.g. Use Datum-A locator fixture, check Cross Bore Ø65.1 with Bore Gauge every 10 pcs, watch insert wear on rough pass…"
                  className="mt-1 w-full rounded-xl border border-stone-200 bg-white p-2.5 text-xs leading-relaxed outline-none focus:border-[#C26D3A]"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/80 bg-white/85 px-5 py-3.5">
              <button
                type="button"
                onClick={() => {
                  const id = inspectSlot.id;
                  setInspectSlot(null);
                  onOpenWorkerTimer(id);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Open in Shop-Floor Timer
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInspectSlot(null)}
                  className="rounded-full border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-[#57534E] hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#D97706] to-[#C26D3A] px-4 py-2 text-xs font-bold text-white shadow-sm hover:brightness-105 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingModal ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
