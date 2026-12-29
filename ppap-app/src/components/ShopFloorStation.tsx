import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Info,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Unlock,
  User,
  Wrench,
  X,
  XCircle,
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

const GLASS_CARD =
  'rounded-2xl border border-white/85 bg-white/80 backdrop-blur-xl shadow-[0_8px_30px_rgba(120,96,72,0.08)]';

const DOWNTIME_REASONS = [
  'Tool Change',
  'Material Wait',
  'Gauge / QC Check',
  'Fixture Setup',
  'Machine Breakdown',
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

  // Mobile footer tab & Collapsible Right Panel Opener (Desktop + Mobile Drawer)
  const [mobileTab, setMobileTab] = useState<'timer' | 'log_qc' | 'details'>('timer');
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [queueTab, setQueueTab] = useState<'active' | 'completed'>('active');
  const [onlyMyJobs, setOnlyMyJobs] = useState<boolean>(lockedWorkerMode);

  // Kiosk Mode (PIN-locked Shop-Floor Only Mode for shared tablets)
  const [kioskLocked, setKioskLocked] = useState(false);
  const [kioskPin, setKioskPin] = useState('1234');
  const [pinModal, setPinModal] = useState<'lock' | 'unlock' | null>(null);
  const [pinInput, setPinInput] = useState('');

  // Operator Switcher (persisted recent operators)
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

  // Persistent Live Timer State (survives phone sleep & page reload)
  const [timerMode, setTimerMode] = useState<'idle' | 'setup' | 'running' | 'paused'>('idle');
  const [modeStartedAtMs, setModeStartedAtMs] = useState<number | null>(null);
  const [setupBaseSecs, setSetupBaseSecs] = useState(0);
  const [runBaseSecs, setRunBaseSecs] = useState(0);
  const [downtimeBaseSecs, setDowntimeBaseSecs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [workerExpSetup, setWorkerExpSetup] = useState(30);
  const [workerExpCycle, setWorkerExpCycle] = useState(6.0);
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
    const mine = allActiveQueueSlots.filter(
      (s) => (s.assigned_worker || '').trim().toLowerCase().includes(me)
    );
    return mine.length > 0 ? mine : allActiveQueueSlots;
  }, [allActiveQueueSlots, onlyMyJobs, workerName]);
  const myAssignedCount = useMemo(() => {
    const me = workerName.trim().toLowerCase();
    if (!me) return 0;
    return allActiveQueueSlots.filter((s) => (s.assigned_worker || '').trim().toLowerCase().includes(me)).length;
  }, [allActiveQueueSlots, workerName]);
  const completedSlots = useMemo(
    () => state.scheduleSlots.filter((s) => s.status === 'completed'),
    [state.scheduleSlots]
  );

  // Only link Control Plan CTQ if active PPAP part number actually matches this Work Order
  const cpMatchesActivePart = Boolean(
    activeHeader.partNo &&
      activeSlotWo?.part_no &&
      activeHeader.partNo.trim().toLowerCase() === activeSlotWo.part_no.trim().toLowerCase()
  );
  const ctqCheckRow = cpMatchesActivePart
    ? activeControlPlanRows.find((r) => Boolean(r.specialChar)) || activeControlPlanRows[0] || null
    : null;

  // Restore persisted timer on mount / slot match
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

  // Persist timer whenever state changes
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

  // 1-second tick using wall-clock delta (accurate across mobile sleep)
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
    timerMode === 'setup'
      ? setupSecs
      : timerMode === 'paused'
        ? downtimeSecs
        : runSecs;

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

    const label =
      nextMode === 'setup'
        ? 'Setup timer started'
        : nextMode === 'running'
          ? 'Production timer running'
          : 'Paused — downtime timer active';
    onToast(label);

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
      setDowntimeReason('Gauge / QC Check');
      if (timerMode !== 'paused') {
        void handleTimerAction('paused');
      }
      onError(`QA HOLD: CTQ reading ${reading} marked FAIL — machine paused for QA inspection!`);
    } else {
      onToast(`CTQ reading ${reading} logged PASS`);
    }
  }

  async function handleSubmitLog(markCompleted: boolean) {
    if (!activeSlot) return;
    if (markCompleted && setupSecs === 0 && runSecs === 0) {
      onError('Press Start Setup or Run Production before completing a batch.');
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

      // Automatically advance to the next queued job after completing a batch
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
            ? 'Batch completed & benchmarks calibrated! Loaded next job from Shift Queue.'
            : 'Batch completed & benchmarks calibrated! All queued jobs are done.'
          : 'Shift progress & quality log saved!'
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

  // Reusable Shift Queue Drawer / Panel Content
  const renderQueuePanelContent = () => (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#1C1917]">My Shift Queue</h3>
            <p className="text-[11px] text-[#78716C]">
              {queueSlots.length} to do · {completedSlots.length} done
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRightPanelOpen(false)}
            className="rounded-xl p-1.5 text-[#78716C] hover:bg-stone-200/70 hover:text-[#1C1917]"
            title="Collapse Shift Queue Panel"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>

        {/* Active vs Completed Queue Toggle */}
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-stone-200/80 bg-[#FAF7F2] p-1 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setQueueTab('active')}
            className={`rounded-lg py-1 transition ${
              queueTab === 'active' ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#78716C]'
            }`}
          >
            To Do ({queueSlots.length})
          </button>
          <button
            type="button"
            onClick={() => setQueueTab('completed')}
            className={`rounded-lg py-1 transition ${
              queueTab === 'completed' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-[#78716C]'
            }`}
          >
            Completed ({completedSlots.length})
          </button>
        </div>

        {/* My Assigned Jobs vs All Shop Jobs Filter */}
        {queueTab === 'active' && workerName.trim() && (
          <div className="flex items-center justify-between gap-1 text-[10px]">
            <button
              type="button"
              onClick={() => setOnlyMyJobs(true)}
              className={`flex-1 rounded-lg px-2 py-1 font-bold transition ${
                onlyMyJobs ? 'bg-[#C26D3A]/15 text-[#A35629]' : 'bg-white/70 text-[#78716C]'
              }`}
            >
              My Jobs ({myAssignedCount})
            </button>
            <button
              type="button"
              onClick={() => setOnlyMyJobs(false)}
              className={`flex-1 rounded-lg px-2 py-1 font-bold transition ${
                !onlyMyJobs ? 'bg-[#C26D3A]/15 text-[#A35629]' : 'bg-white/70 text-[#78716C]'
              }`}
            >
              All ({allActiveQueueSlots.length})
            </button>
          </div>
        )}

        {queueTab === 'completed' ? (
          completedSlots.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-5 text-center text-xs text-[#78716C]">
              No completed batches yet.
            </div>
          ) : (
            <div className="max-h-[54vh] space-y-2 overflow-y-auto pr-0.5">
              {completedSlots.map((slot) => {
                const wo = state.workOrders.find((w) => w.id === slot.work_order_id);
                const po = wo ? state.purchaseOrders.find((p) => p.id === wo.po_id) : null;
                const mach = state.machines.find((m) => m.id === slot.machine_id);
                const latestLog = state.workerLogs.find((l) => l.schedule_slot_id === slot.id);
                return (
                  <div
                    key={slot.id}
                    className="rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-[#1C1917]">
                        {po?.po_number || wo?.wo_number || 'Job'} · Op {slot.op_no}
                      </span>
                      <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        Done
                      </span>
                    </div>
                    <div className="mt-1 truncate text-[11px] font-medium text-[#57534E]">
                      {wo?.part_no || po?.part_no || ''} · {slot.operation_name}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#78716C]">
                      <span>{mach?.machine_code || 'Machine'}</span>
                      <span>
                        {latestLog
                          ? `${latestLog.good_qty} Good · ${latestLog.scrap_qty} Scrap`
                          : `Qty ${wo?.batch_qty || po?.quantity || '—'}`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : queueSlots.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-5 text-center text-xs text-[#78716C]">
            No queued jobs. Confirm a PO in &quot;New PO &amp; Ship Date&quot; first.
          </div>
        ) : (
          <div className="space-y-2.5 overflow-y-auto pr-0.5 max-h-[58vh]">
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
                  className={`w-full rounded-2xl border p-3 text-left transition ${
                    isSel
                      ? 'border-[#C26D3A] bg-white shadow-sm ring-1 ring-[#C26D3A]/20'
                      : 'border-white/90 bg-white/75 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-[#1C1917]">
                      {po?.po_number || wo?.wo_number || 'Job'} · Op {slot.op_no}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isRunning
                          ? 'bg-emerald-100 text-emerald-800'
                          : isSetup
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-stone-200/80 text-stone-700'
                      }`}
                    >
                      {isRunning ? 'Running' : isSetup ? 'Setup' : 'Queued'}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] font-medium text-[#57534E]">
                    {wo?.part_no || po?.part_no || ''} · {slot.operation_name}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#78716C]">
                    <span>{mach?.machine_code || 'Unassigned'}</span>
                    <span className="tabular-nums">Qty {wo?.batch_qty || po?.quantity || '—'}</span>
                  </div>
                  {slot.assigned_worker && (
                    <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                      <User className="h-2.5 w-2.5" />
                      {slot.assigned_worker}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Escalation Button */}
      <div className="space-y-2 border-t border-stone-200/70 pt-3">
        <button
          type="button"
          onClick={() => {
            setQaHoldActive(true);
            setDowntimeReason('Gauge / QC Check');
            if (activeSlot && timerMode !== 'paused') {
              void handleTimerAction('paused');
            }
            onToast(`QA & Supervisor alerted for ${activeSlotMachine?.machine_code || 'Station'}!`);
          }}
          className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] to-[#D97706] px-4 py-3 text-xs font-bold text-white shadow-sm transition hover:brightness-105 active:scale-[0.98]"
        >
          <ShieldAlert className="h-4 w-4" />
          Log Issue / Call QA
        </button>
      </div>
    </div>
  );

  const shellContent = (
    <div
      className={`flex flex-col ${
        kioskLocked
          ? 'fixed inset-0 z-50 h-[100dvh] bg-gradient-to-br from-[#FAF7F2] via-[#F6F0E7] to-[#EFE7DA] p-3 md:p-5'
          : 'relative'
      }`}
    >
      {/* Top Frosted Station Header (relative z-30 so Operator popover always floats above cards below) */}
      <div className={`${GLASS_CARD} relative z-30 mb-4 flex flex-wrap items-center justify-between gap-2.5 px-4 py-3`}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-3 w-3 shrink-0 rounded-full ${
              qaHoldActive
                ? 'animate-ping bg-rose-500'
                : timerMode === 'running'
                  ? 'animate-pulse bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.7)]'
                  : timerMode === 'setup'
                    ? 'animate-pulse bg-blue-500'
                    : timerMode === 'paused'
                      ? 'bg-amber-500'
                      : 'bg-stone-400'
            }`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-[#1C1917]">
                {activeSlotMachine?.machine_code || 'Shop-Floor Station'}
              </span>
              {kioskLocked && (
                <span className="rounded-full bg-[#C26D3A]/15 px-2 py-0.5 text-[10px] font-bold text-[#A35629]">
                  {companyName} · Kiosk Mode
                </span>
              )}
              <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#57534E] border border-stone-200/80">
                {activePo?.po_number || activeSlotWo?.wo_number || 'Select Job'}
                {activeSlot ? ` · Op ${activeSlot.op_no}` : ''}
              </span>
            </div>
            <div className="truncate text-[11px] text-[#78716C]">
              {activeSlot
                ? `${activeSlotWo?.part_no || ''} · ${activeSlot.operation_name} · Batch ${batchTarget} pcs`
                : 'Open Shift Queue to pick a job'}
            </div>
          </div>
        </div>

        {/* Right Controls: Operator Switcher + Kiosk Lock + Right Panel Opener */}
        <div className="flex items-center gap-1.5">
          {/* Operator Quick Pill */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOperatorPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/90 bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-[#1C1917] shadow-2xs hover:bg-white"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-[#D97706] to-[#B45309] text-[9px] font-bold text-white">
                {(workerName || 'OP').slice(0, 2).toUpperCase()}
              </span>
              <span className="max-w-20 truncate">{workerName || 'Operator'}</span>
            </button>

            {operatorPickerOpen && (
              <div className="absolute right-0 top-11 z-50 w-64 rounded-2xl border border-stone-200 bg-white p-3.5 shadow-2xl">
                <div className="mb-2 flex items-center justify-between text-xs font-bold text-[#1C1917]">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-[#C26D3A]" /> Operator Name
                  </span>
                  <button
                    type="button"
                    onClick={() => setOperatorPickerOpen(false)}
                    className="rounded-lg p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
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
                    className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C1917] outline-none focus:border-[#C26D3A]"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-xl bg-[#C26D3A] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#A85A2B]"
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
                        className="rounded-full bg-stone-100 px-2.5 py-1 text-[10px] font-semibold text-stone-700 hover:bg-amber-100 hover:text-amber-900"
                      >
                        {op}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Kiosk Lock Button (hidden when already in dedicated Worker Login Portal) */}
          {!lockedWorkerMode && (
          <button
            type="button"
            onClick={() => {
              setPinInput('');
              setPinModal(kioskLocked ? 'unlock' : 'lock');
            }}
            title={kioskLocked ? 'Unlock Kiosk Mode (Manager PIN)' : 'Lock screen to Shop-Floor Kiosk Mode'}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold shadow-2xs transition ${
              kioskLocked
                ? 'bg-[#1C1917] text-white hover:bg-stone-800'
                : 'border border-white/90 bg-white/90 text-[#57534E] hover:bg-white'
            }`}
          >
            {kioskLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5 text-[#C26D3A]" />}
            <span className="hidden sm:inline">{kioskLocked ? 'Exit Kiosk' : 'Kiosk'}</span>
          </button>
          )}

          {/* Right Panel Opener (Desktop Collapse/Expand & Mobile Drawer Trigger) */}
          <button
            type="button"
            onClick={() => setRightPanelOpen((o) => !o)}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold shadow-2xs transition ${
              rightPanelOpen
                ? 'bg-[#C26D3A] text-white'
                : 'border border-white/90 bg-white/90 text-[#1C1917] hover:bg-white'
            }`}
            title="Toggle Shift Queue Right Panel"
          >
            {rightPanelOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Queue ({queueSlots.length})</span>
          </button>
        </div>
      </div>

      {/* Owner Instructions Banner (shown whenever owner wrote special instructions for this op) */}
      {activeSlot?.worker_instructions && (
        <div className="mb-3 flex items-start gap-2.5 rounded-2xl border border-amber-300/90 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950 shadow-2xs">
          <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-[#C26D3A]" />
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#A35629]">
              Owner / Supervisor Instructions for Op {activeSlot.op_no}
            </div>
            <p className="mt-0.5 whitespace-pre-wrap leading-relaxed font-medium">
              {activeSlot.worker_instructions}
            </p>
          </div>
        </div>
      )}

      {/* QA Hold Alert Banner */}
      {qaHoldActive && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>QA Hold Active — Machine paused pending inspection sign-off.</span>
          </div>
          <button
            type="button"
            onClick={() => setQaHoldActive(false)}
            className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-rose-700 shadow-2xs hover:bg-rose-100"
          >
            Clear QA Hold
          </button>
        </div>
      )}

      {/* Main Content Area (Responsive: Mobile Tabbed + Desktop 2-Col + Collapsible Right Panel) */}
      <div className={`min-h-0 flex-1 ${kioskLocked ? 'overflow-y-auto pb-24 xl:pb-2' : 'pb-20 xl:pb-0'}`}>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Primary Station Area */}
          <div className={`space-y-4 ${rightPanelOpen ? 'xl:col-span-9' : 'xl:col-span-12'}`}>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              {/* PANEL 1: TIMER & QUICK COUNTERS (Visible on Mobile 'timer' tab & always on Desktop xl+) */}
              <div
                className={`${GLASS_CARD} flex flex-col justify-between p-5 xl:col-span-5 ${
                  mobileTab === 'timer' ? 'block' : 'hidden xl:flex'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#1C1917]">Live Machine Timer</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                      timerMode === 'running'
                        ? 'bg-emerald-100 text-emerald-800'
                        : timerMode === 'setup'
                          ? 'bg-blue-100 text-blue-800'
                          : timerMode === 'paused'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-stone-200/80 text-stone-600'
                    }`}
                  >
                    {timerMode === 'idle' ? 'Ready' : timerMode}
                  </span>
                </div>

                {/* Big Stopwatch + Breakdown */}
                <div className="my-5 text-center">
                  <div className="font-mono text-5xl font-extrabold tracking-tight text-[#1C1917] tabular-nums sm:text-6xl">
                    {formatTimer(displaySecs)}
                  </div>
                  <div className="mt-2 flex flex-wrap justify-center gap-2.5 text-[11px] font-semibold text-[#78716C] tabular-nums">
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-800">
                      Setup {formatTimer(setupSecs)}
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
                      Run {formatTimer(runSecs)}
                    </span>
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">
                      Down {formatTimer(downtimeSecs)}
                    </span>
                  </div>
                </div>

                {/* Adjustable Batch Progress Bar + Direct Good/Scrap Controls */}
                <div className="mb-4 rounded-2xl border border-stone-200/80 bg-[#FAF7F2]/90 p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#1C1917]">
                      Batch Progress:{' '}
                      <span className="text-emerald-700 tabular-nums">{goodQty}</span> Good ·{' '}
                      <span className="text-rose-700 tabular-nums">{scrapQty}</span> Scrap / {batchTarget}
                    </span>
                    <span className="font-bold text-[#C26D3A] tabular-nums">{progressPct}%</span>
                  </div>

                  {/* Interactive Adjustable Progress Bar (drag 0..batchTarget) */}
                  <div className="relative flex h-6 items-center">
                    <div className="pointer-events-none h-2.5 w-full overflow-hidden rounded-full bg-stone-200">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-[#34C759] transition-[width] duration-75"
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
                        setGoodQty(Math.min(Math.max(0, batchTarget - scrapQty), Math.max(0, Number(e.target.value) || 0)))
                      }
                      className="absolute inset-0 h-full w-full cursor-pointer accent-emerald-600 opacity-90"
                    />
                  </div>

                  {/* Exact Number Input + Decrease/Increase Quick Controls */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustGood(-1)}
                        className="rounded-xl border border-stone-300 bg-white px-2 py-1 text-xs font-bold text-[#1C1917] hover:bg-stone-100 active:scale-95"
                        title="Decrease Good by 1"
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
                          const n = Math.max(0, Math.min(maxGood, Math.round(Number(e.target.value) || 0)));
                          setGoodQty(n);
                        }}
                        className="w-14 rounded-xl border border-emerald-300 bg-white px-2 py-1 text-center text-xs font-bold text-emerald-800 tabular-nums outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => adjustGood(1)}
                        className="rounded-xl bg-emerald-600 px-2 py-1 text-xs font-bold text-white active:scale-95"
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustGood(5)}
                        className="rounded-xl bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900 active:scale-95"
                      >
                        +5
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustGood(10)}
                        className="rounded-xl bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-900 active:scale-95"
                      >
                        +10
                      </button>
                      <button
                        type="button"
                        onClick={() => setGoodQty(Math.max(0, batchTarget - scrapQty))}
                        className="rounded-xl border border-emerald-300 bg-white px-2 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-50 active:scale-95"
                        title="Fill remaining batch quantity as Good"
                      >
                        All ({Math.max(0, batchTarget - scrapQty)})
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustScrap(-1)}
                        className="rounded-xl border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50 active:scale-95"
                        title="Decrease Scrap by 1"
                      >
                        −1
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustScrap(1)}
                        className="rounded-xl bg-rose-100 px-2 py-1 text-xs font-bold text-rose-800 active:scale-95"
                      >
                        +1 Scrap
                      </button>
                    </div>
                  </div>
                  {liveCycleMinsPerPc != null && (
                    <div className="mt-1.5 text-[10px] font-medium text-[#78716C] tabular-nums">
                      Live Pace: <strong>{liveCycleMinsPerPc} min/pc</strong> (Est: {workerExpCycle} min/pc)
                    </div>
                  )}
                </div>

                {/* 2x2 Tactile Action Pills */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleTimerAction('setup')}
                    className={`inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full px-3 py-3 text-xs font-bold shadow-xs transition active:scale-[0.98] ${
                      timerMode === 'setup'
                        ? 'bg-blue-600 text-white shadow-md'
                        : 'border border-white bg-white/95 text-[#1C1917] hover:bg-white'
                    }`}
                  >
                    Start Setup
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTimerAction('running')}
                    className={`inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full px-3 py-3 text-xs font-bold text-white shadow-sm transition active:scale-[0.98] ${
                      timerMode === 'running'
                        ? 'bg-emerald-600 ring-2 ring-emerald-300'
                        : 'bg-[#34C759] hover:bg-emerald-600'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Run Production
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTimerAction('paused')}
                    className={`inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full px-3 py-3 text-xs font-bold text-white shadow-sm transition active:scale-[0.98] ${
                      timerMode === 'paused'
                        ? 'bg-amber-600 ring-2 ring-amber-300'
                        : 'bg-[#F59E0B] hover:bg-amber-600'
                    }`}
                  >
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    Pause / Down
                  </button>

                  <button
                    type="button"
                    disabled={!canComplete}
                    onClick={() => void handleSubmitLog(true)}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full border border-stone-300/80 bg-stone-700 px-3 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-stone-900 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {saving ? 'Saving…' : 'Complete Batch'}
                  </button>
                </div>

                {!canComplete && (
                  <p className="mt-2 text-center text-[10px] font-medium text-[#78716C]">
                    {!activeSlot
                      ? 'Select a job from Queue to start.'
                      : setupSecs === 0 && runSecs === 0
                        ? 'Tap Start Setup or Run Production to unlock Complete Batch.'
                        : goodQty + scrapQty === 0
                          ? 'Tap +1 Good (or Scrap) to log produced pieces.'
                          : `Good + Scrap cannot exceed batch qty (${batchTarget}).`}
                  </p>
                )}
              </div>

              {/* PANEL 2: CALIBRATION, DOWNTIME & LIVE CTQ (Visible on Mobile 'log_qc' tab & Desktop xl+) */}
              <div
                className={`space-y-4 xl:col-span-7 ${
                  mobileTab === 'log_qc' ? 'block' : 'hidden xl:block'
                }`}
              >
                <div className={`${GLASS_CARD} p-5 space-y-3.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#1C1917]">Worker Time Calibration &amp; Counts</h3>
                    <button
                      type="button"
                      disabled={!activeSlot || saving}
                      onClick={() => void handleSubmitLog(false)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#C26D3A] px-3 py-1.5 text-[11px] font-bold text-white shadow-2xs hover:bg-[#A85A2B] disabled:opacity-40"
                    >
                      <Sparkles className="h-3 w-3" />
                      Save Progress Log
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    {/* Expected Setup */}
                    <div className="rounded-xl border border-stone-200/70 bg-white/80 p-2.5">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold text-[#57534E]">Expected Setup</span>
                        <strong className="tabular-nums">{workerExpSetup} min</strong>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={120}
                        step={5}
                        value={workerExpSetup}
                        onChange={(e) => setWorkerExpSetup(Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-[#C26D3A]"
                      />
                    </div>

                    {/* Expected Cycle */}
                    <div className="rounded-xl border border-stone-200/70 bg-white/80 p-2.5">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold text-[#57534E]">Expected Cycle/pc</span>
                        <strong className="tabular-nums">{workerExpCycle} min</strong>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={workerExpCycle}
                        onChange={(e) => setWorkerExpCycle(Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-[#C26D3A]"
                      />
                    </div>

                    {/* Good Pcs */}
                    <div className="rounded-xl border border-stone-200/70 bg-white/80 p-2.5">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold text-[#57534E]">Good Pcs</span>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => adjustGood(-1)}
                            className="h-6 w-6 rounded-full bg-stone-100 font-bold"
                          >
                            −
                          </button>
                          <strong className="min-w-8 text-center text-emerald-700 tabular-nums">
                            {goodQty}
                          </strong>
                          <button
                            type="button"
                            onClick={() => adjustGood(1)}
                            className="h-6 w-6 rounded-full bg-stone-100 font-bold"
                          >
                            +
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, batchTarget - scrapQty)}
                        value={Math.min(goodQty, Math.max(0, batchTarget - scrapQty))}
                        onChange={(e) =>
                          setGoodQty(Math.min(Math.max(0, batchTarget - scrapQty), Number(e.target.value)))
                        }
                        className="h-1.5 w-full cursor-pointer accent-emerald-600"
                      />
                    </div>

                    {/* Scrap Pcs */}
                    <div className="rounded-xl border border-stone-200/70 bg-white/80 p-2.5">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold text-[#57534E]">Scrap Pcs</span>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => adjustScrap(-1)}
                            className="h-6 w-6 rounded-full bg-stone-100 font-bold"
                          >
                            −
                          </button>
                          <strong className="min-w-8 text-center text-rose-700 tabular-nums">
                            {scrapQty}
                          </strong>
                          <button
                            type="button"
                            onClick={() => adjustScrap(1)}
                            className="h-6 w-6 rounded-full bg-stone-100 font-bold"
                          >
                            +
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, batchTarget - goodQty)}
                        value={Math.min(scrapQty, Math.max(0, batchTarget - goodQty))}
                        onChange={(e) =>
                          setScrapQty(Math.min(Math.max(0, batchTarget - goodQty), Number(e.target.value)))
                        }
                        className="h-1.5 w-full cursor-pointer accent-rose-600"
                      />
                    </div>
                  </div>

                  {/* Quick Downtime Reasons */}
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-[#78716C]">
                      Downtime Reason (tapping pauses machine):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DOWNTIME_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            const next = downtimeReason === r ? '' : r;
                            setDowntimeReason(next);
                            if (next && timerMode !== 'paused') {
                              void handleTimerAction('paused');
                            }
                          }}
                          className={`rounded-full px-3 py-1.5 text-[11px] font-semibold shadow-2xs transition ${
                            downtimeReason === r
                              ? 'bg-[#C26D3A] text-white'
                              : 'border border-white bg-white/95 text-[#1C1917] hover:bg-white'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live 1/Hr CTQ Quality Inspection Strip + Shift History */}
                <div className={`${GLASS_CARD} p-4 space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#1C1917]">
                        Live Control Plan Check (1/Hr CTQ)
                      </div>
                      <div className="truncate text-[11px] text-[#78716C]">
                        {ctqCheckRow
                          ? `#${ctqCheckRow.balloonNo} · ${ctqCheckRow.productChar} ${ctqCheckRow.specTolerance} (${ctqCheckRow.evaluationTechnique})`
                          : `No Control Plan CTQ linked for ${activeSlotWo?.part_no || 'this part'} — log actual gauge reading`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        value={ctqReading}
                        onChange={(e) => setCtqReading(e.target.value)}
                        placeholder="Reading"
                        className="w-24 rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-center font-mono text-xs font-bold outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => handleLogCtq('PASS')}
                        className="inline-flex items-center gap-1 rounded-full bg-[#34C759] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-600"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Pass
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLogCtq('FAIL')}
                        className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-2 text-xs font-bold text-white shadow-xs hover:bg-rose-700"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Fail
                      </button>
                    </div>
                  </div>

                  {ctqLogs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 border-t border-stone-200/70 pt-2.5">
                      {ctqLogs.slice(0, 8).map((c) => (
                        <span
                          key={c.id}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            c.status === 'PASS'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {c.at} · {c.reading} ({c.status})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* PANEL 3: JOB DETAILS & SHIFT NOTES (Visible on Mobile 'details' tab & compact footer card on Desktop) */}
            <div
              className={`${GLASS_CARD} p-4 ${
                mobileTab === 'details' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-center">
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 md:col-span-7">
                  <div>
                    <span className="text-[10px] font-semibold text-[#78716C]">PO / Work Order</span>
                    <div className="font-bold text-[#1C1917]">
                      {activePo?.po_number || activeSlotWo?.wo_number || '—'}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] font-semibold text-[#78716C]">Part &amp; Material</span>
                    <div className="truncate font-bold text-[#1C1917]">
                      {activeSlotWo?.part_no || '—'} {activePo?.material_spec ? `· ${activePo.material_spec}` : ''}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] font-semibold text-[#78716C]">Machine &amp; OEE</span>
                    <div className="font-bold text-[#1C1917]">
                      {activeSlotMachine ? `${activeSlotMachine.machine_code} (${activeSlotMachine.efficiency_pct}%)` : '—'}
                    </div>
                  </div>
                  <div>
                    <span className="text-[10px] font-semibold text-[#78716C]">Promised Ship</span>
                    <div className="font-bold text-[#C26D3A]">{activePo?.promised_ship_date || '—'}</div>
                  </div>
                </div>

                <div className="md:col-span-5">
                  <input
                    value={workerNotes}
                    onChange={(e) => setWorkerNotes(e.target.value)}
                    placeholder="Shift handover note (insert wear, fixture note, etc.)…"
                    className="w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-xs outline-none focus:border-[#C26D3A]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* DESKTOP COLLAPSIBLE RIGHT SHIFT-QUEUE PANEL (xl+) */}
          {rightPanelOpen && (
            <div className={`${GLASS_CARD} hidden xl:flex xl:col-span-3 flex-col p-4`}>
              {renderQueuePanelContent()}
            </div>
          )}
        </div>
      </div>

      {/* MOBILE / TABLET SLIDE-OVER RIGHT PANEL DRAWER (< xl) */}
      {rightPanelOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px] xl:hidden"
          onClick={() => setRightPanelOpen(false)}
        >
          <div
            className="h-full w-full max-w-xs bg-[#FAF7F2] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderQueuePanelContent()}
          </div>
        </div>
      )}

      {/* MOBILE / TABLET STICKY LIQUID GLASS FOOTER NAVIGATION (< xl) */}
      <nav
        aria-label="Shop-Floor Mobile Navigation"
        className="fixed inset-x-3 bottom-3 z-40 grid grid-cols-4 gap-1 rounded-2xl border border-white/90 bg-white/90 p-1.5 shadow-[0_10px_30px_rgba(28,25,23,0.16)] backdrop-blur-xl xl:hidden"
      >
        {[
          { id: 'timer' as const, label: 'Timer', icon: Clock },
          { id: 'log_qc' as const, label: 'Log & QC', icon: ClipboardList },
          { id: 'details' as const, label: 'Job Info', icon: Info },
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
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-bold transition ${
                active ? 'bg-[#C26D3A] text-white shadow-xs' : 'text-[#57534E] hover:bg-stone-100'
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
          className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-bold transition ${
            rightPanelOpen ? 'bg-[#1C1917] text-white shadow-xs' : 'text-[#57534E] hover:bg-stone-100'
          }`}
        >
          <Wrench className="h-4 w-4" />
          <span>Queue</span>
          {queueSlots.length > 0 && (
            <span className="absolute top-1 right-2 rounded-full bg-[#C26D3A] px-1.5 text-[9px] font-bold text-white">
              {queueSlots.length}
            </span>
          )}
        </button>
      </nav>

      {/* MANAGER PIN MODAL FOR KIOSK LOCK / UNLOCK */}
      {pinModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => setPinModal(null)}
        >
          <div
            className="w-full max-w-xs rounded-2xl border border-white bg-[#FAF7F2] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-[#1C1917]">
              {pinModal === 'lock' ? 'Enable Shop-Floor Kiosk Mode' : 'Enter Manager PIN to Exit'}
            </h3>
            <p className="mt-1 text-[11px] text-[#78716C]">
              {pinModal === 'lock'
                ? 'Locks this screen to Shop-Floor Timer only (hides RFQ prices, margins & PO settings). Set a 4-digit Manager PIN:'
                : 'Enter the 4-digit Manager PIN to unlock full Factory OS controls.'}
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder={pinModal === 'lock' ? 'Default: 1234' : 'Enter PIN'}
              className="mt-3 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-center font-mono text-lg font-bold tracking-widest outline-none focus:border-[#C26D3A]"
              autoFocus
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPinModal(null)}
                className="flex-1 rounded-full border border-stone-200 bg-white py-2 text-xs font-semibold text-[#57534E]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pinModal === 'lock') {
                    const nextPin = pinInput.trim() || '1234';
                    setKioskPin(nextPin);
                    setKioskLocked(true);
                    setPinModal(null);
                    onToast('Shop-Floor Kiosk Mode enabled!');
                  } else {
                    if (pinInput.trim() === kioskPin) {
                      setKioskLocked(false);
                      setPinModal(null);
                      onToast('Exited Kiosk Mode.');
                    } else {
                      onError('Incorrect Manager PIN.');
                    }
                  }
                }}
                className="flex-1 rounded-full bg-[#C26D3A] py-2 text-xs font-bold text-white shadow-xs hover:bg-[#A85A2B]"
              >
                {pinModal === 'lock' ? 'Lock Screen' : 'Unlock'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return shellContent;
};
