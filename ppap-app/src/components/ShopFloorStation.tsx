import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  Clock,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  ShieldAlert,
  Unlock,
  User,
  Wrench,
  X,
} from 'lucide-react';
import type { ControlPlanRow, DrawingHeader } from '../types';
import {
  logWorkerTimeAndCalibrate,
  updateScheduleSlotStatus,
  type FactoryOsState,
} from '../lib/factoryOsApi';

interface ShopFloorStationProps {
  companyKey: string;
  companyName: string;
  currentUserName?: string;
  lockedWorkerMode?: boolean;
  state: FactoryOsState;
  selectedSlotId: string;
  onSelectSlotId: (id: string) => void;
  activeHeader: DrawingHeader;
  activeControlPlanRows: ControlPlanRow[];
  onRefresh: () => Promise<void>;
  onSlotStatusSynced: (slotId: string, status: 'setup' | 'running' | 'paused') => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

interface CtqLogEntry {
  id: string;
  at: string;
  reading: string;
  status: 'PASS' | 'FAIL';
  characteristic: string;
}

interface PersistedTimerState {
  slotId: string;
  mode: 'idle' | 'setup' | 'running' | 'paused';
  modeStartedAtMs: number | null;
  setupBaseSecs: number;
  runBaseSecs: number;
  downtimeBaseSecs: number;
  goodQty: number;
  scrapQty: number;
  downtimeReason: string;
  ctqLogs: CtqLogEntry[];
}

const SURFACE_CARD =
  'rounded-2xl border border-[#EAE6DE] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.03)]';

const DOWNTIME_REASONS = [
  'Tool Change',
  'Material',
  'QC Check',
  'Fixture',
  'Breakdown',
];

function formatTimer(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export const ShopFloorStation: React.FC<ShopFloorStationProps> = ({
  companyKey,
  companyName,
  currentUserName,
  lockedWorkerMode = false,
  state,
  selectedSlotId,
  onSelectSlotId,
  activeHeader,
  activeControlPlanRows,
  onRefresh,
  onSlotStatusSynced,
  onToast,
  onError,
}) => {
  const timerStorageKey = `wm_shopfloor_timer_v2_${companyKey}`;
  const opsStorageKey = `wm_shopfloor_operators_v1_${companyKey}`;

  const [mobileTab, setMobileTab] = useState<'timer' | 'log_qc'>('timer');
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [queueTab, setQueueTab] = useState<'active' | 'completed'>('active');
  const [onlyMyJobs, setOnlyMyJobs] = useState<boolean>(lockedWorkerMode);

  // Kiosk Mode (PIN-locked Shop-Floor Only Mode)
  const [kioskLocked, setKioskLocked] = useState(false);
  const [kioskPin, setKioskPin] = useState('1234');
  const [pinModal, setPinModal] = useState<'lock' | 'unlock' | null>(null);
  const [pinInput, setPinInput] = useState('');

  // Operator Switcher
  const [workerName, setWorkerName] = useState(currentUserName || '');
  const [recentOperators, setRecentOperators] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(opsStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [operatorPickerOpen, setOperatorPickerOpen] = useState(false);

  // Sleep-safe Wall-Clock Timer State
  const [timerMode, setTimerMode] = useState<'idle' | 'setup' | 'running' | 'paused'>('idle');
  const [modeStartedAtMs, setModeStartedAtMs] = useState<number | null>(null);
  const [setupBaseSecs, setSetupBaseSecs] = useState(0);
  const [runBaseSecs, setRunBaseSecs] = useState(0);
  const [downtimeBaseSecs, setDowntimeBaseSecs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Inline Calibration (Setup / Cycle)
  const [workerExpSetup, setWorkerExpSetup] = useState(30);
  const [workerExpCycle, setWorkerExpCycle] = useState(6.0);
  const [editingCalibration, setEditingCalibration] = useState(false);

  // Counts, Downtime, CTQ & Handover Note
  const [goodQty, setGoodQty] = useState(0);
  const [scrapQty, setScrapQty] = useState(0);
  const [downtimeReason, setDowntimeReason] = useState('');
  const [workerNotes, setWorkerNotes] = useState('');
  const [ctqReading, setCtqReading] = useState('');
  const [ctqLogs, setCtqLogs] = useState<CtqLogEntry[]>([]);
  const [qaHoldActive, setQaHoldActive] = useState(false);
  const [saving, setSaving] = useState(false);

  // Derived active job references
  const activeSlot = state.scheduleSlots.find((s) => s.id === selectedSlotId) || null;
  const activeSlotWo = activeSlot
    ? state.workOrders.find((w) => w.id === activeSlot.work_order_id) || null
    : null;
  const activePo = activeSlotWo
    ? state.purchaseOrders.find((p) => p.id === activeSlotWo.po_id) || null
    : null;
  const activeSlotMachine = activeSlot
    ? state.machines.find((m) => m.id === activeSlot.machine_id) || null
    : null;

  const batchTarget = Math.max(1, activeSlotWo?.batch_qty || activePo?.quantity || 1);
  const allActiveQueueSlots = useMemo(
    () => state.scheduleSlots.filter((s) => s.status !== 'completed'),
    [state.scheduleSlots]
  );
  const queueSlots = useMemo(() => {
    if (!onlyMyJobs || !workerName.trim()) return allActiveQueueSlots;
    const me = workerName.trim().toLowerCase();
    const mine = allActiveQueueSlots.filter((s) =>
      (s.assigned_worker || '').trim().toLowerCase().includes(me)
    );
    return mine.length > 0 ? mine : allActiveQueueSlots;
  }, [allActiveQueueSlots, onlyMyJobs, workerName]);

  const myAssignedCount = useMemo(() => {
    const me = workerName.trim().toLowerCase();
    if (!me) return 0;
    return allActiveQueueSlots.filter((s) =>
      (s.assigned_worker || '').trim().toLowerCase().includes(me)
    ).length;
  }, [allActiveQueueSlots, workerName]);

  const completedSlots = useMemo(
    () => state.scheduleSlots.filter((s) => s.status === 'completed'),
    [state.scheduleSlots]
  );

  // Only link Control Plan CTQ if active PPAP part matches this Work Order
  const cpMatchesActivePart = Boolean(
    activeHeader.partNo &&
      activeSlotWo?.part_no &&
      activeHeader.partNo.trim().toLowerCase() === activeSlotWo.part_no.trim().toLowerCase()
  );
  const ctqCheckRow = cpMatchesActivePart
    ? activeControlPlanRows.find((r) => Boolean(r.specialChar)) || activeControlPlanRows[0] || null
    : null;

  // Restore persisted timer
  useEffect(() => {
    if (!selectedSlotId) return;
    try {
      const raw = localStorage.getItem(timerStorageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as PersistedTimerState;
      if (saved && saved.slotId === selectedSlotId) {
        setTimerMode(saved.mode || 'idle');
        setModeStartedAtMs(saved.modeStartedAtMs ?? null);
        setSetupBaseSecs(saved.setupBaseSecs || 0);
        setRunBaseSecs(saved.runBaseSecs || 0);
        setDowntimeBaseSecs(saved.downtimeBaseSecs || 0);
        setGoodQty(Math.min(batchTarget, saved.goodQty || 0));
        setScrapQty(Math.min(batchTarget, saved.scrapQty || 0));
        setDowntimeReason(saved.downtimeReason || '');
        setCtqLogs(Array.isArray(saved.ctqLogs) ? saved.ctqLogs : []);
      }
    } catch {
      // ignore
    }
  }, [selectedSlotId, timerStorageKey, batchTarget]);

  // Persist timer
  useEffect(() => {
    if (!selectedSlotId) return;
    try {
      const payload: PersistedTimerState = {
        slotId: selectedSlotId,
        mode: timerMode,
        modeStartedAtMs,
        setupBaseSecs,
        runBaseSecs,
        downtimeBaseSecs,
        goodQty,
        scrapQty,
        downtimeReason,
        ctqLogs,
      };
      localStorage.setItem(timerStorageKey, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }, [
    selectedSlotId,
    timerStorageKey,
    timerMode,
    modeStartedAtMs,
    setupBaseSecs,
    runBaseSecs,
    downtimeBaseSecs,
    goodQty,
    scrapQty,
    downtimeReason,
    ctqLogs,
  ]);

  // 1-second tick
  useEffect(() => {
    if (timerMode === 'idle') return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timerMode]);

  const activeDeltaSecs =
    timerMode !== 'idle' && modeStartedAtMs
      ? Math.max(0, Math.floor((nowMs - modeStartedAtMs) / 1000))
      : 0;
  const setupSecs = setupBaseSecs + (timerMode === 'setup' ? activeDeltaSecs : 0);
  const runSecs = runBaseSecs + (timerMode === 'running' ? activeDeltaSecs : 0);
  const downtimeSecs = downtimeBaseSecs + (timerMode === 'paused' ? activeDeltaSecs : 0);

  const displaySecs =
    timerMode === 'setup' ? setupSecs : timerMode === 'paused' ? downtimeSecs : runSecs;

  const progressPct = Math.min(100, Math.round(((goodQty + scrapQty) / batchTarget) * 100));
  const liveCycleMinsPerPc =
    runSecs > 0 && goodQty > 0 ? +(runSecs / 60 / goodQty).toFixed(2) : null;

  function commitCurrentModeTime() {
    if (timerMode === 'idle' || !modeStartedAtMs) return;
    const delta = Math.max(0, Math.floor((Date.now() - modeStartedAtMs) / 1000));
    if (timerMode === 'setup') setSetupBaseSecs((s) => s + delta);
    else if (timerMode === 'running') setRunBaseSecs((s) => s + delta);
    else if (timerMode === 'paused') setDowntimeBaseSecs((s) => s + delta);
  }

  async function handleTimerAction(nextMode: 'setup' | 'running' | 'paused') {
    if (!activeSlot) {
      onError('Select a scheduled job from the Shift Queue first.');
      return;
    }
    if (nextMode === timerMode) return;
    commitCurrentModeTime();
    const now = Date.now();
    setNowMs(now);
    setModeStartedAtMs(now);
    setTimerMode(nextMode);
    if (nextMode === 'running') setQaHoldActive(false);

    onToast(
      nextMode === 'setup'
        ? 'Setup timer started'
        : nextMode === 'running'
          ? 'Production timer running'
          : 'Machine paused — downtime active'
    );

    try {
      await updateScheduleSlotStatus(activeSlot.id, nextMode);
      onSlotStatusSynced(activeSlot.id, nextMode);
    } catch (err: any) {
      onError(err?.message || 'Could not sync machine status');
    }
  }

  function handleSwitchSlot(nextId: string) {
    if (nextId === selectedSlotId) return;
    onSelectSlotId(nextId);
    setTimerMode('idle');
    setModeStartedAtMs(null);
    setSetupBaseSecs(0);
    setRunBaseSecs(0);
    setDowntimeBaseSecs(0);
    setGoodQty(0);
    setScrapQty(0);
    setDowntimeReason('');
    setCtqLogs([]);
    setQaHoldActive(false);
    setEditingCalibration(false);
    const nextSlot = state.scheduleSlots.find((s) => s.id === nextId);
    if (nextSlot) {
      setWorkerExpSetup(Number(nextSlot.est_setup_mins) || 25);
      setWorkerExpCycle(Number(nextSlot.est_cycle_mins_per_pc) || 6);
    }
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      setRightPanelOpen(false);
    }
  }

  function rememberOperator(name: string) {
    const clean = name.trim();
    if (!clean) return;
    setWorkerName(clean);
    setRecentOperators((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
      try {
        localStorage.setItem(opsStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function handleLogCtq(status: 'PASS' | 'FAIL') {
    const reading = ctqReading.trim();
    if (!reading) {
      onError('Enter the measured gauge reading first.');
      return;
    }
    const charLabel = ctqCheckRow
      ? `${ctqCheckRow.productChar} ${ctqCheckRow.specTolerance}`
      : `${activeSlotWo?.part_no || 'Part'} CTQ`;
    const entry: CtqLogEntry = {
      id: crypto.randomUUID(),
      at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      reading,
      status,
      characteristic: charLabel,
    };
    setCtqLogs((prev) => [entry, ...prev]);
    setCtqReading('');
    if (status === 'FAIL') {
      setQaHoldActive(true);
      setDowntimeReason('QC Check');
      if (timerMode !== 'paused') {
        void handleTimerAction('paused');
      }
      onError(`QA HOLD: CTQ reading ${reading} marked FAIL — machine paused.`);
    } else {
      onToast(`CTQ reading ${reading} logged PASS`);
    }
  }

  async function handleSubmitLog(markCompleted: boolean) {
    if (!activeSlot) return;
    if (markCompleted && setupSecs === 0 && runSecs === 0) {
      onError('Start Setup or Run before completing a batch.');
      return;
    }
    if (goodQty + scrapQty > batchTarget) {
      onError(`Good (${goodQty}) + Scrap (${scrapQty}) cannot exceed batch qty (${batchTarget}).`);
      return;
    }
    if (markCompleted && goodQty + scrapQty === 0) {
      onError('Enter at least 1 Good or Scrap piece before completing the batch.');
      return;
    }

    rememberOperator(workerName);
    setSaving(true);
    try {
      const actualSetupMins = setupSecs > 0 ? +(setupSecs / 60).toFixed(1) : workerExpSetup;
      const actualCycleMins =
        runSecs > 0 && goodQty > 0 ? +(runSecs / 60 / goodQty).toFixed(2) : workerExpCycle;
      const ctqSummary = ctqLogs
        .slice(0, 8)
        .map((c) => `${c.at} ${c.reading} (${c.status})`)
        .join('; ');

      await logWorkerTimeAndCalibrate({
        companyKey,
        slot: activeSlot,
        partFamily: activeSlotWo?.part_no || activePo?.part_no || 'General CNC',
        machineType: activeSlotMachine?.machine_type || 'CNC Turning',
        materialGrade: activePo?.material_spec || '',
        workerName: workerName.trim() || 'Operator',
        workerExpectedSetupMins: workerExpSetup,
        workerExpectedCycleMins: workerExpCycle,
        actualSetupMins,
        actualCycleMins,
        goodQty,
        scrapQty,
        downtimeMins: +(downtimeSecs / 60).toFixed(1),
        downtimeReason,
        notes: [workerNotes.trim(), ctqSummary ? `CTQ: ${ctqSummary}` : ''].filter(Boolean).join(' | '),
        markCompleted,
      });

      setTimerMode('idle');
      setModeStartedAtMs(null);
      setSetupBaseSecs(0);
      setRunBaseSecs(0);
      setDowntimeBaseSecs(0);
      setGoodQty(0);
      setScrapQty(0);
      setDowntimeReason('');
      setWorkerNotes('');
      setCtqLogs([]);
      setQaHoldActive(false);
      try {
        localStorage.removeItem(timerStorageKey);
      } catch {
        // ignore
      }

      if (markCompleted) {
        const nextSlot = queueSlots.find((s) => s.id !== activeSlot.id) || null;
        if (nextSlot) {
          onSelectSlotId(nextSlot.id);
          setWorkerExpSetup(Number(nextSlot.est_setup_mins) || 25);
          setWorkerExpCycle(Number(nextSlot.est_cycle_mins_per_pc) || 6);
        } else {
          onSelectSlotId('');
        }
      }

      await onRefresh();
      onToast(
        markCompleted
          ? queueSlots.some((s) => s.id !== activeSlot.id)
            ? 'Batch completed! Loaded next job from Shift Queue.'
            : 'Batch completed! All queued jobs are done.'
          : 'Progress log saved.'
      );
    } catch (err: any) {
      onError(err?.message || 'Failed to save worker log');
    } finally {
      setSaving(false);
    }
  }

  function adjustGood(delta: number) {
    const maxGood = Math.max(0, batchTarget - scrapQty);
    setGoodQty((v) => Math.max(0, Math.min(maxGood, v + delta)));
  }

  function adjustScrap(delta: number) {
    const maxScrap = Math.max(0, batchTarget - goodQty);
    setScrapQty((v) => Math.max(0, Math.min(maxScrap, v + delta)));
  }

  const canComplete =
    Boolean(activeSlot) &&
    !saving &&
    (setupSecs > 0 || runSecs > 0) &&
    goodQty + scrapQty > 0 &&
    goodQty + scrapQty <= batchTarget;

  // Concept A — Clean, Airy Shift Queue Rail
  const renderQueuePanelContent = () => (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold tracking-tight text-[#18181B]">Shift Queue</h3>
          <button
            type="button"
            onClick={() => setRightPanelOpen(false)}
            className="rounded-lg p-1 text-[#71717A] transition hover:bg-[#F4F2ED] hover:text-[#18181B]"
            title="Collapse Shift Queue"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented To Do | Completed Switch */}
        <div className="grid grid-cols-2 rounded-xl border border-[#EAE6DE] bg-[#F8F7F4] p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setQueueTab('active')}
            className={`rounded-lg py-1.5 transition ${
              queueTab === 'active'
                ? 'bg-white font-semibold text-[#18181B] shadow-2xs'
                : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            To Do ({queueSlots.length})
          </button>
          <button
            type="button"
            onClick={() => setQueueTab('completed')}
            className={`rounded-lg py-1.5 transition ${
              queueTab === 'completed'
                ? 'bg-white font-semibold text-[#18181B] shadow-2xs'
                : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            Completed ({completedSlots.length})
          </button>
        </div>

        {/* Quiet My Jobs / All filter */}
        {queueTab === 'active' && workerName.trim() && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setOnlyMyJobs(true)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                onlyMyJobs
                  ? 'bg-[#18181B] text-white'
                  : 'text-[#71717A] hover:bg-[#F4F2ED] hover:text-[#18181B]'
              }`}
            >
              My Jobs ({myAssignedCount})
            </button>
            <button
              type="button"
              onClick={() => setOnlyMyJobs(false)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                !onlyMyJobs
                  ? 'bg-[#18181B] text-white'
                  : 'text-[#71717A] hover:bg-[#F4F2ED] hover:text-[#18181B]'
              }`}
            >
              All ({allActiveQueueSlots.length})
            </button>
          </div>
        )}

        {/* Airy Hairline-Separated Job List */}
        {queueTab === 'completed' ? (
          completedSlots.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#71717A]">No completed batches yet.</div>
          ) : (
            <div className="max-h-[54vh] divide-y divide-[#F0ECE4] overflow-y-auto">
              {completedSlots.map((slot) => {
                const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
                const po = wo ? state.purchaseOrders.find((p) => p.id === wo.po_id) : null;
                const mach = state.machines.find((m) => m.id === slot.machine_id);
                const latestLog = state.workerLogs.find((l) => l.schedule_slot_id === slot.id);
                return (
                  <div key={slot.id} className="py-3 pr-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#18181B]">
                        {po?.po_number || wo?.wo_number || 'Job'} · Op {slot.op_no}
                      </span>
                      <span className="text-[10px] font-semibold text-emerald-700">Done</span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#71717A]">
                      {slot.operation_name} · {mach?.machine_code || 'Machine'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#A1A1AA] tabular-nums">
                      {latestLog
                        ? `${latestLog.good_qty} good · ${latestLog.scrap_qty} scrap`
                        : `${wo?.batch_qty || po?.quantity || '—'} pcs`}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : queueSlots.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#71717A]">
            No queued jobs. Confirm a PO to schedule operations.
          </div>
        ) : (
          <div className="max-h-[56vh] divide-y divide-[#F0ECE4] overflow-y-auto">
            {queueSlots.map((slot) => {
              const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
              const po = wo ? state.purchaseOrders.find((p) => p.id === wo.po_id) : null;
              const mach = state.machines.find((m) => m.id === slot.machine_id);
              const isSel = slot.id === selectedSlotId;
              const isRunning = slot.status === 'running' || (isSel && timerMode === 'running');
              const isSetup = slot.status === 'setup' || (isSel && timerMode === 'setup');
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => handleSwitchSlot(slot.id)}
                  className={`w-full border-l-[3px] px-3 py-3 text-left transition ${
                    isSel
                      ? 'border-l-[#18181B] bg-[#FAF8F5]'
                      : 'border-l-transparent hover:bg-[#FAF8F5]/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-[#18181B]">
                      {po?.po_number || wo?.wo_number || 'Job'} · Op {slot.op_no}
                    </span>
                    {(isRunning || isSetup) && (
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isRunning ? 'bg-emerald-500' : 'bg-blue-500'
                        }`}
                      />
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[#71717A]">
                    {slot.operation_name} · {wo?.batch_qty || po?.quantity || '—'} pcs
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[#A1A1AA]">
                    <span>{mach?.machine_code || 'Unassigned'}</span>
                    {slot.assigned_worker && (
                      <span className="truncate font-medium text-[#71717A]">
                        {slot.assigned_worker}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Quiet QA Escalation Button */}
      <div className="border-t border-[#F0ECE4] pt-3">
        <button
          type="button"
          onClick={() => {
            setQaHoldActive(true);
            setDowntimeReason('QC Check');
            if (activeSlot && timerMode !== 'paused') {
              void handleTimerAction('paused');
            }
            onToast(`QA & Supervisor alerted for ${activeSlotMachine?.machine_code || 'Station'}.`);
          }}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/80 bg-amber-50/70 px-3 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100/80"
        >
          <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
          Log Issue / Call QA
        </button>
      </div>
    </div>
  );

  return (
    <div
      className={`flex flex-col ${
        kioskLocked
          ? 'fixed inset-0 z-50 h-[100dvh] bg-[#F8F7F4] p-4 md:p-6'
          : 'relative'
      }`}
    >
      {/* Slim Utility Bar: Operator Pill + Kiosk + Queue Toggle */}
      <div className="relative z-30 mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#71717A]">
          {kioskLocked && (
            <span className="rounded-md bg-[#18181B] px-2 py-0.5 text-[11px] font-semibold text-white">
              {companyName} · Kiosk
            </span>
          )}
          {liveCycleMinsPerPc != null && (
            <span className="hidden sm:inline tabular-nums">
              Live pace <strong className="text-[#18181B]">{liveCycleMinsPerPc} min/pc</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Operator Switcher Pill */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOperatorPickerOpen((v) => !v)}
              className="inline-flex items-center gap-2 rounded-full border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition hover:border-[#D4CFC4]"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#18181B] text-[9px] font-bold text-white">
                {(workerName || 'OP').slice(0, 2).toUpperCase()}
              </span>
              <span className="max-w-28 truncate">{workerName || 'Operator'}</span>
            </button>

            {operatorPickerOpen && (
              <div className="absolute right-0 top-10 z-50 w-64 rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-xl">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#18181B]">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-[#71717A]" /> Operator Name
                  </span>
                  <button
                    type="button"
                    onClick={() => setOperatorPickerOpen(false)}
                    className="rounded-md p-0.5 text-[#A1A1AA] hover:bg-[#F4F2ED] hover:text-[#18181B]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    rememberOperator(workerName);
                    setOperatorPickerOpen(false);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    value={workerName}
                    onChange={(e) => setWorkerName(e.target.value)}
                    placeholder="Enter operator name"
                    autoFocus
                    className="min-w-0 flex-1 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-medium text-[#18181B] outline-none focus:border-[#18181B]"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
                  >
                    Save
                  </button>
                </form>
                {recentOperators.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {recentOperators.map((op) => (
                      <button
                        key={op}
                        type="button"
                        onClick={() => {
                          setWorkerName(op);
                          setOperatorPickerOpen(false);
                        }}
                        className="rounded-md bg-[#F4F2ED] px-2 py-1 text-[11px] font-medium text-[#52525B] hover:bg-[#EAE6DE] hover:text-[#18181B]"
                      >
                        {op}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {!lockedWorkerMode && (
            <button
              type="button"
              onClick={() => {
                setPinInput('');
                setPinModal(kioskLocked ? 'unlock' : 'lock');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                kioskLocked
                  ? 'border-[#18181B] bg-[#18181B] text-white'
                  : 'border-[#E6E2D8] bg-white text-[#52525B] hover:border-[#D4CFC4] hover:text-[#18181B]'
              }`}
            >
              {kioskLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{kioskLocked ? 'Exit Kiosk' : 'Kiosk'}</span>
            </button>
          )}

          {!rightPanelOpen && (
            <button
              type="button"
              onClick={() => setRightPanelOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition hover:border-[#D4CFC4]"
              title="Open Shift Queue"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              <span>Queue ({queueSlots.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Owner Instructions Banner (quiet warm callout when present) */}
      {activeSlot?.worker_instructions && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-200/90 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950">
          <ClipboardList className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <div>
            <span className="font-semibold text-amber-900">Instructions (Op {activeSlot.op_no}): </span>
            <span className="whitespace-pre-wrap">{activeSlot.worker_instructions}</span>
          </div>
        </div>
      )}

      {/* QA Hold Alert */}
      {qaHoldActive && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>QA Hold Active — Machine paused pending inspection sign-off.</span>
          </div>
          <button
            type="button"
            onClick={() => setQaHoldActive(false)}
            className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            Clear Hold
          </button>
        </div>
      )}

      {/* Main 2-Column Concept A Workspace */}
      <div className={`min-h-0 flex-1 ${kioskLocked ? 'overflow-y-auto pb-24 xl:pb-2' : 'pb-20 xl:pb-0'}`}>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* LEFT: ONE UNIFIED CALM MAIN WORKSPACE CARD */}
          <div className={`${SURFACE_CARD} p-5 sm:p-6 ${rightPanelOpen ? 'xl:col-span-8' : 'xl:col-span-12'}`}>
            {/* 1. Active Job Header Row */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-5 border-b border-[#F0ECE4]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-[#E6E2D8] bg-[#FAF9F6] px-2 py-0.5 font-mono text-xs font-semibold text-[#18181B]">
                    {activeSlotMachine?.machine_code || 'Station'}
                  </span>
                  <h2 className="truncate text-[15px] font-semibold tracking-tight text-[#18181B]">
                    {activePo?.po_number || activeSlotWo?.wo_number || 'Select a Job'}
                    {activeSlot ? ` · Op ${activeSlot.op_no} — ${activeSlot.operation_name}` : ''}
                  </h2>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#71717A]">
                  <span>{activeSlotWo?.part_no || activePo?.part_no || '—'}</span>
                  {activePo?.material_spec && <span>· {activePo.material_spec}</span>}
                  <span>· Batch {batchTarget} pcs</span>
                  {activeSlotMachine && <span>· OEE {activeSlotMachine.efficiency_pct}%</span>}
                  {activePo?.promised_ship_date && (
                    <span>· Ship {activePo.promised_ship_date}</span>
                  )}
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium capitalize ${
                  qaHoldActive
                    ? 'bg-rose-50 text-rose-700'
                    : timerMode === 'running'
                      ? 'bg-emerald-50 text-emerald-700'
                      : timerMode === 'setup'
                        ? 'bg-blue-50 text-blue-700'
                        : timerMode === 'paused'
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-[#F4F2ED] text-[#52525B]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    qaHoldActive
                      ? 'bg-rose-500'
                      : timerMode === 'running'
                        ? 'bg-emerald-500'
                        : timerMode === 'setup'
                          ? 'bg-blue-500'
                          : timerMode === 'paused'
                            ? 'bg-amber-500'
                            : 'bg-[#A1A1AA]'
                  }`}
                />
                {qaHoldActive ? 'QA Hold' : timerMode === 'idle' ? 'Ready' : timerMode}
              </span>
            </div>

            {/* 2. Restrained Timer + 4 Clean Action Buttons (Mobile 'timer' tab & Desktop) */}
            <div className={`${mobileTab === 'timer' ? 'block' : 'hidden xl:block'}`}>
              <div className="flex flex-col gap-4 py-6 sm:flex-row sm:items-center sm:justify-between border-b border-[#F0ECE4]">
                <div>
                  <div className="font-mono text-4xl font-bold tracking-tight text-[#18181B] tabular-nums">
                    {formatTimer(displaySecs)}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#71717A] tabular-nums">
                    <span>Setup {formatTimer(setupSecs)}</span>
                    <span>·</span>
                    <span>Run {formatTimer(runSecs)}</span>
                    <span>·</span>
                    <span>Down {formatTimer(downtimeSecs)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTimerAction('setup')}
                    className={`rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                      timerMode === 'setup'
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-[#E6E2D8] bg-white text-[#18181B] hover:bg-[#FAF9F6]'
                    }`}
                  >
                    Setup
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTimerAction('running')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold text-white transition ${
                      timerMode === 'running'
                        ? 'bg-emerald-700 ring-2 ring-emerald-200'
                        : 'bg-[#16A34A] hover:bg-emerald-700'
                    }`}
                  >
                    Run
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTimerAction('paused')}
                    className={`rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                      timerMode === 'paused'
                        ? 'border-amber-500 bg-amber-50 text-amber-800'
                        : 'border-[#E6E2D8] bg-white text-[#18181B] hover:bg-[#FAF9F6]'
                    }`}
                  >
                    Pause
                  </button>
                  <button
                    type="button"
                    disabled={!canComplete}
                    onClick={() => void handleSubmitLog(true)}
                    className="rounded-xl bg-[#18181B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {saving ? 'Saving…' : 'Complete'}
                  </button>
                </div>
              </div>

              {/* 3. Single Unified Batch Progress Section (No Duplicate Sliders!) */}
              <div className="py-6 border-b border-[#F0ECE4]">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#18181B]">Batch Progress</h3>
                    <p className="mt-0.5 text-xs text-[#71717A] tabular-nums">
                      {goodQty} Good · {scrapQty} Scrap / {batchTarget} pcs
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-[#18181B] tabular-nums">
                    {progressPct}%
                  </span>
                </div>

                {/* Thin Draggable Progress Track */}
                <div className="relative my-3 flex h-5 items-center">
                  <div className="pointer-events-none h-2 w-full overflow-hidden rounded-full bg-[#F0ECE4]">
                    <div
                      className="h-full rounded-full bg-[#16A34A] transition-[width] duration-75"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Adjust Good pieces count"
                    min={0}
                    max={Math.max(0, batchTarget - scrapQty)}
                    step={1}
                    value={Math.min(goodQty, Math.max(0, batchTarget - scrapQty))}
                    onChange={(e) =>
                      setGoodQty(
                        Math.min(
                          Math.max(0, batchTarget - scrapQty),
                          Math.max(0, Number(e.target.value) || 0)
                        )
                      )
                    }
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>

                {/* Clean Tactile Stepper Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustGood(-1)}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-white px-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
                    >
                      −1
                    </button>
                    <input
                      type="number"
                      aria-label="Exact Good pieces"
                      min={0}
                      max={Math.max(0, batchTarget - scrapQty)}
                      value={goodQty}
                      onChange={(e) => {
                        const maxGood = Math.max(0, batchTarget - scrapQty);
                        setGoodQty(Math.max(0, Math.min(maxGood, Math.round(Number(e.target.value) || 0))));
                      }}
                      className="h-8 w-14 rounded-lg border border-[#E6E2D8] bg-white px-2 text-center text-xs font-semibold text-[#18181B] tabular-nums outline-none focus:border-[#18181B]"
                    />
                    <button
                      type="button"
                      onClick={() => adjustGood(1)}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-white px-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustGood(5)}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-white px-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
                    >
                      +5
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustGood(10)}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-white px-2.5 text-xs font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
                    >
                      +10
                    </button>
                    <button
                      type="button"
                      onClick={() => setGoodQty(Math.max(0, batchTarget - scrapQty))}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 text-xs font-medium text-[#52525B] hover:text-[#18181B]"
                    >
                      All
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {scrapQty > 0 && (
                      <button
                        type="button"
                        onClick={() => adjustScrap(-1)}
                        className="h-8 rounded-lg border border-[#E6E2D8] bg-white px-2 text-xs font-medium text-[#71717A] hover:text-[#18181B]"
                      >
                        −1
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => adjustScrap(1)}
                      className="h-8 rounded-lg border border-[#EAE6DE] bg-[#F8F7F4] px-3 text-xs font-medium text-[#52525B] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                    >
                      +1 Scrap{scrapQty > 0 ? ` (${scrapQty})` : ''}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Quiet 2-Column Utility Footer: Downtime & Calibration + Hourly CTQ Check */}
            <div
              className={`grid grid-cols-1 gap-6 pt-5 lg:grid-cols-2 ${
                mobileTab === 'log_qc' ? 'grid' : 'hidden xl:grid'
              }`}
            >
              {/* Left: Downtime Chips + Inline Setup/Cycle Calibration */}
              <div className="space-y-3">
                <div className="text-xs font-semibold text-[#18181B]">Downtime</div>
                <div className="flex flex-wrap gap-1.5">
                  {DOWNTIME_REASONS.map((r) => {
                    const active = downtimeReason === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          const next = active ? '' : r;
                          setDowntimeReason(next);
                          if (next && timerMode !== 'paused') {
                            void handleTimerAction('paused');
                          }
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-[#18181B] bg-[#18181B] text-white'
                            : 'border-[#E6E2D8] bg-white text-[#52525B] hover:border-[#D4CFC4] hover:text-[#18181B]'
                        }`}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>

                {/* Inline Calibration (replaces bulky slider cards) */}
                {!editingCalibration ? (
                  <div className="flex items-center gap-2 pt-1 text-xs text-[#71717A]">
                    <span className="tabular-nums">
                      Setup <strong className="font-medium text-[#18181B]">{workerExpSetup}m</strong> · Cycle{' '}
                      <strong className="font-medium text-[#18181B]">{workerExpCycle}m/pc</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingCalibration(true)}
                      className="inline-flex items-center gap-1 rounded-md p-1 text-[#71717A] hover:bg-[#F4F2ED] hover:text-[#18181B]"
                      title="Edit expected Setup & Cycle time"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                    <label className="inline-flex items-center gap-1 text-[#71717A]">
                      Setup (m)
                      <input
                        type="number"
                        min={0}
                        max={240}
                        value={workerExpSetup}
                        onChange={(e) => setWorkerExpSetup(Math.max(0, Number(e.target.value) || 0))}
                        className="w-14 rounded-md border border-[#E6E2D8] bg-[#FAF9F6] px-2 py-1 text-center font-medium text-[#18181B] tabular-nums outline-none focus:border-[#18181B]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-[#71717A]">
                      Cycle (m/pc)
                      <input
                        type="number"
                        min={0.5}
                        max={60}
                        step={0.5}
                        value={workerExpCycle}
                        onChange={(e) =>
                          setWorkerExpCycle(Math.max(0.5, Number(e.target.value) || 0.5))
                        }
                        className="w-14 rounded-md border border-[#E6E2D8] bg-[#FAF9F6] px-2 py-1 text-center font-medium text-[#18181B] tabular-nums outline-none focus:border-[#18181B]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditingCalibration(false)}
                      className="rounded-md bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      Done
                    </button>
                  </div>
                )}
              </div>

              {/* Right: Hourly CTQ Check + Save Log */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#18181B]">Hourly CTQ Check</div>
                  {ctqCheckRow && (
                    <span className="truncate text-[11px] text-[#71717A]">
                      #{ctqCheckRow.balloonNo} {ctqCheckRow.productChar} {ctqCheckRow.specTolerance}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={ctqReading}
                    onChange={(e) => setCtqReading(e.target.value)}
                    placeholder="Gauge reading (mm)"
                    className="h-9 min-w-[130px] flex-1 rounded-lg border border-[#E6E2D8] bg-white px-3 text-xs text-[#18181B] outline-none placeholder:text-[#A1A1AA] focus:border-[#18181B]"
                  />
                  <div className="inline-flex overflow-hidden rounded-lg border border-[#E6E2D8] bg-[#FAF9F6]">
                    <button
                      type="button"
                      onClick={() => handleLogCtq('PASS')}
                      className="h-9 px-3 text-xs font-semibold text-[#18181B] transition hover:bg-emerald-50 hover:text-emerald-700"
                    >
                      Pass
                    </button>
                    <div className="w-px bg-[#E6E2D8]" />
                    <button
                      type="button"
                      onClick={() => handleLogCtq('FAIL')}
                      className="h-9 px-3 text-xs font-medium text-[#71717A] transition hover:bg-rose-50 hover:text-rose-700"
                    >
                      Fail
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!activeSlot || saving}
                    onClick={() => void handleSubmitLog(false)}
                    className="h-9 rounded-lg border border-[#E6E2D8] bg-white px-3 text-xs font-semibold text-[#18181B] transition hover:bg-[#FAF9F6] disabled:opacity-40"
                  >
                    Save Log
                  </button>
                </div>

                {ctqLogs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ctqLogs.slice(0, 6).map((c) => (
                      <span
                        key={c.id}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                          c.status === 'PASS'
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-rose-50 text-rose-800'
                        }`}
                      >
                        {c.at} · {c.reading} {c.status}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Subtle Shift Handover Note */}
            <div className="mt-5 border-t border-[#F0ECE4] pt-4">
              <input
                value={workerNotes}
                onChange={(e) => setWorkerNotes(e.target.value)}
                placeholder="Shift handover note (insert wear, fixture note, etc.)…"
                className="w-full rounded-lg border border-transparent bg-[#FAF9F6] px-3 py-2 text-xs text-[#18181B] outline-none transition placeholder:text-[#A1A1AA] focus:border-[#E6E2D8] focus:bg-white"
              />
            </div>
          </div>

          {/* RIGHT: QUIET SHIFT QUEUE RAIL (xl+) */}
          {rightPanelOpen && (
            <div className={`${SURFACE_CARD} hidden p-5 xl:col-span-4 xl:flex xl:flex-col`}>
              {renderQueuePanelContent()}
            </div>
          )}
        </div>
      </div>

      {/* MOBILE / TABLET SLIDE-OVER QUEUE DRAWER (< xl) */}
      {rightPanelOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-zinc-950/30 backdrop-blur-[2px] xl:hidden"
          onClick={() => setRightPanelOpen(false)}
        >
          <div
            className="h-full w-full max-w-xs bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderQueuePanelContent()}
          </div>
        </div>
      )}

      {/* MOBILE / TABLET MINIMAL FOOTER NAVIGATION (< xl) */}
      <nav
        aria-label="Shop-Floor Mobile Navigation"
        className="fixed inset-x-3 bottom-3 z-40 grid grid-cols-3 gap-1 rounded-2xl border border-[#EAE6DE] bg-white/95 p-1.5 shadow-lg backdrop-blur-md xl:hidden"
      >
        {[
          { id: 'timer' as const, label: 'Timer', icon: Clock },
          { id: 'log_qc' as const, label: 'Downtime & CTQ', icon: ClipboardList },
        ].map((item) => {
          const Icon = item.icon;
          const active = mobileTab === item.id && !rightPanelOpen;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setRightPanelOpen(false);
                setMobileTab(item.id);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-semibold transition ${
                active ? 'bg-[#18181B] text-white' : 'text-[#71717A] hover:bg-[#F8F7F4]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setRightPanelOpen((o) => !o)}
          className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-semibold transition ${
            rightPanelOpen ? 'bg-[#18181B] text-white' : 'text-[#71717A] hover:bg-[#F8F7F4]'
          }`}
        >
          <Wrench className="h-4 w-4" />
          <span>Queue ({queueSlots.length})</span>
        </button>
      </nav>

      {/* MANAGER PIN MODAL FOR KIOSK MODE */}
      {pinModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/40 p-4 backdrop-blur-xs"
          onClick={() => setPinModal(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-[#EAE6DE] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-[#18181B]">
              {pinModal === 'lock' ? 'Enable Shop-Floor Kiosk Mode' : 'Enter Manager PIN to Exit'}
            </h3>
            <p className="mt-1 text-xs text-[#71717A]">
              {pinModal === 'lock'
                ? 'Locks this screen to Shop-Floor Timer only. Set a 4-digit Manager PIN:'
                : 'Enter the 4-digit Manager PIN to unlock Factory OS.'}
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder={pinModal === 'lock' ? 'Default: 1234' : 'Enter PIN'}
              className="mt-3 w-full rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2.5 text-center font-mono text-lg font-bold tracking-widest outline-none focus:border-[#18181B]"
              autoFocus
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPinModal(null)}
                className="flex-1 rounded-xl border border-[#E6E2D8] bg-white py-2 text-xs font-medium text-[#52525B]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pinModal === 'lock') {
                    setKioskPin(pinInput.trim() || '1234');
                    setKioskLocked(true);
                    setPinModal(null);
                    onToast('Shop-Floor Kiosk Mode enabled.');
                  } else if (pinInput.trim() === kioskPin) {
                    setKioskLocked(false);
                    setPinModal(null);
                    onToast('Exited Kiosk Mode.');
                  } else {
                    onError('Incorrect Manager PIN.');
                  }
                }}
                className="flex-1 rounded-xl bg-[#18181B] py-2 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                {pinModal === 'lock' ? 'Lock Screen' : 'Unlock'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
