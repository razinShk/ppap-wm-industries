import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileImage,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RotateCcw,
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
  type MfgCtqLogItem,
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
  activeDrawingImageUrl?: string;
  onRefresh: () => Promise<void>;
  onSlotStatusSynced: (slotId: string, status: 'setup' | 'running' | 'paused') => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

type CtqIntervalKey = '30m' | '60m' | '120m' | '25p' | '50p';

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
  ctqLogs: MfgCtqLogItem[];
  ctqInterval: CtqIntervalKey;
  lastCtqAtMs: number | null;
  lastCtqPieceNo: number;
  scrapReasons: Record<string, number>;
  firstPieceApproved: boolean;
  insertPiecesUsed: number;
  insertLifeLimit: number;
  insertChanges: number;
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

const SCRAP_REASONS = [
  'Oversize',
  'Undersize',
  'Tool Break',
  'Surface Finish',
  'Setup Scrap',
];

const CTQ_INTERVALS: { id: CtqIntervalKey; label: string; mins?: number; pcs?: number }[] = [
  { id: '30m', label: 'Every 30m', mins: 30 },
  { id: '60m', label: 'Every 1h', mins: 60 },
  { id: '120m', label: 'Every 2h', mins: 120 },
  { id: '25p', label: 'Every 25 pcs', pcs: 25 },
  { id: '50p', label: 'Every 50 pcs', pcs: 50 },
];

function formatTimer(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function parseToleranceLimits(spec: string): { min: number | null; max: number | null } {
  if (!spec) return { min: null, max: null };
  const s = spec.replace(/,/g, '.').replace(/[Øø]/g, '').trim();

  // Pattern: <= 0.10 or max 0.10
  const maxOnly = s.match(/(?:<=|≤|max)\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (maxOnly) {
    const hi = parseFloat(maxOnly[1]);
    return Number.isFinite(hi) ? { min: 0, max: hi } : { min: null, max: null };
  }

  // Pattern: 65.1 +0.1/0 or 65.1 +0.10/-0.05
  const asym = s.match(
    /([0-9]+(?:\.[0-9]+)?)\s*\+\s*([0-9]+(?:\.[0-9]+)?)\s*\/\s*([+-]?\s*[0-9]+(?:\.[0-9]+)?)/
  );
  if (asym) {
    const nom = parseFloat(asym[1]);
    const plus = parseFloat(asym[2]);
    const lowerRaw = parseFloat(asym[3].replace(/\s+/g, ''));
    if (Number.isFinite(nom) && Number.isFinite(plus) && Number.isFinite(lowerRaw)) {
      const min = +(nom + (lowerRaw > 0 ? lowerRaw : lowerRaw)).toFixed(4);
      const max = +(nom + plus).toFixed(4);
      return { min: Math.min(min, max), max: Math.max(min, max) };
    }
  }

  // Pattern: 105 +/- 0.25 or 105 ± 0.25
  const sym = s.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:\+\/-|±)\s*([0-9]+(?:\.[0-9]+)?)/);
  if (sym) {
    const nom = parseFloat(sym[1]);
    const tol = parseFloat(sym[2]);
    if (Number.isFinite(nom) && Number.isFinite(tol)) {
      return { min: +(nom - tol).toFixed(4), max: +(nom + tol).toFixed(4) };
    }
  }

  // Pattern: 65.10 - 65.20 or 65.10 to 65.20
  const range = s.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:-|to|–)\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (range) {
    const a = parseFloat(range[1]);
    const b = parseFloat(range[2]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
      return { min: a, max: b };
    }
  }

  return { min: null, max: null };
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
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
  activeDrawingImageUrl,
  onRefresh,
  onSlotStatusSynced,
  onToast,
  onError,
}) => {
  const timerStorageKey = `wm_shopfloor_timer_v3_${companyKey}`;
  const opsStorageKey = `wm_shopfloor_operators_v1_${companyKey}`;

  const [mobileTab, setMobileTab] = useState<'timer' | 'log_qc'>('timer');
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [queueTab, setQueueTab] = useState<'active' | 'completed'>('active');
  const [onlyMyJobs, setOnlyMyJobs] = useState<boolean>(lockedWorkerMode);

  // Kiosk Mode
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

  // Inline Calibration & Insert Life Counter
  const [workerExpSetup, setWorkerExpSetup] = useState(30);
  const [workerExpCycle, setWorkerExpCycle] = useState(6.0);
  const [insertPiecesUsed, setInsertPiecesUsed] = useState(0);
  const [insertLifeLimit, setInsertLifeLimit] = useState(60);
  const [insertChanges, setInsertChanges] = useState(0);
  const [editingCalibration, setEditingCalibration] = useState(false);

  // Counts, Scrap Reasons, Downtime, CTQ & Handover Note
  const [goodQty, setGoodQty] = useState(0);
  const [scrapQty, setScrapQty] = useState(0);
  const [scrapReasons, setScrapReasons] = useState<Record<string, number>>({});
  const [scrapPickerOpen, setScrapPickerOpen] = useState(false);
  const [downtimeReason, setDowntimeReason] = useState('');
  const [workerNotes, setWorkerNotes] = useState('');

  // CTQ Interval, Custom Limits, Logs, First-Piece Gate & Drawing Preview
  const [ctqReading, setCtqReading] = useState('');
  const [ctqLogs, setCtqLogs] = useState<MfgCtqLogItem[]>([]);
  const [ctqInterval, setCtqInterval] = useState<CtqIntervalKey>('60m');
  const [lastCtqAtMs, setLastCtqAtMs] = useState<number | null>(null);
  const [lastCtqPieceNo, setLastCtqPieceNo] = useState(0);
  const [customMinSpec, setCustomMinSpec] = useState('');
  const [customMaxSpec, setCustomMaxSpec] = useState('');

  const [firstPieceApproved, setFirstPieceApproved] = useState(false);
  const [firstPieceModalOpen, setFirstPieceModalOpen] = useState(false);
  const [firstPieceReading, setFirstPieceReading] = useState('');
  const [drawingModalOpen, setDrawingModalOpen] = useState(false);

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

  // Linked Raw Material Inspection Lot (auto-synced from Raw Material IQC tab)
  const linkedMaterialLot = useMemo(() => {
    const lots = state.rawMaterialLots || [];
    if (lots.length === 0) return null;
    if (activePo) {
      const byPo = lots.find(
        (l) =>
          l.po_id === activePo.id ||
          (l.po_number && l.po_number.toLowerCase() === activePo.po_number.toLowerCase())
      );
      if (byPo) return byPo;
    }
    const pNo = (activeSlotWo?.part_no || activePo?.part_no || '').trim().toLowerCase();
    if (pNo) {
      return lots.find((l) => l.part_no && l.part_no.toLowerCase() === pNo) || null;
    }
    return null;
  }, [state.rawMaterialLots, activePo, activeSlotWo]);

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

  // Control Plan CTQ link & auto tolerance limits
  const cpMatchesActivePart = Boolean(
    activeHeader.partNo &&
      activeSlotWo?.part_no &&
      activeHeader.partNo.trim().toLowerCase() === activeSlotWo.part_no.trim().toLowerCase()
  );
  const ctqCheckRow = cpMatchesActivePart
    ? activeControlPlanRows.find((r) => Boolean(r.specialChar)) || activeControlPlanRows[0] || null
    : null;

  const parsedLimits = useMemo(() => {
    if (customMinSpec.trim() !== '' || customMaxSpec.trim() !== '') {
      const mn = customMinSpec.trim() !== '' ? parseFloat(customMinSpec) : null;
      const mx = customMaxSpec.trim() !== '' ? parseFloat(customMaxSpec) : null;
      return {
        min: mn !== null && Number.isFinite(mn) ? mn : null,
        max: mx !== null && Number.isFinite(mx) ? mx : null,
      };
    }
    return parseToleranceLimits(ctqCheckRow?.specTolerance || '');
  }, [ctqCheckRow, customMinSpec, customMaxSpec]);

  const evaluateReading = (raw: string): 'PASS' | 'FAIL' | null => {
    if (parsedLimits.min === null && parsedLimits.max === null) return null;
    const num = parseFloat(raw.replace(/,/g, '.').trim());
    if (!Number.isFinite(num)) return null;
    if (parsedLimits.min !== null && num < parsedLimits.min) return 'FAIL';
    if (parsedLimits.max !== null && num > parsedLimits.max) return 'FAIL';
    return 'PASS';
  };

  const liveAutoCtq = useMemo(() => evaluateReading(ctqReading), [ctqReading, parsedLimits]);
  const liveFirstPcAuto = useMemo(
    () => evaluateReading(firstPieceReading),
    [firstPieceReading, parsedLimits]
  );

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
        setCtqInterval(saved.ctqInterval || '60m');
        setLastCtqAtMs(saved.lastCtqAtMs ?? null);
        setLastCtqPieceNo(saved.lastCtqPieceNo || 0);
        setScrapReasons(saved.scrapReasons || {});
        setFirstPieceApproved(Boolean(saved.firstPieceApproved));
        setInsertPiecesUsed(saved.insertPiecesUsed || 0);
        setInsertLifeLimit(saved.insertLifeLimit || 60);
        setInsertChanges(saved.insertChanges || 0);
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
        ctqInterval,
        lastCtqAtMs,
        lastCtqPieceNo,
        scrapReasons,
        firstPieceApproved,
        insertPiecesUsed,
        insertLifeLimit,
        insertChanges,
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
    ctqInterval,
    lastCtqAtMs,
    lastCtqPieceNo,
    scrapReasons,
    firstPieceApproved,
    insertPiecesUsed,
    insertLifeLimit,
    insertChanges,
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

  const totalProduced = goodQty + scrapQty;
  const progressPct = Math.min(100, Math.round((totalProduced / batchTarget) * 100));
  const liveCycleMinsPerPc =
    runSecs > 0 && goodQty > 0 ? +(runSecs / 60 / goodQty).toFixed(2) : null;

  // CTQ Due Calculation (supports both time intervals & piece intervals)
  const ctqDueInfo = useMemo(() => {
    const cfg = CTQ_INTERVALS.find((x) => x.id === ctqInterval) || CTQ_INTERVALS[1];
    if (cfg.pcs) {
      const pcsSince = Math.max(0, totalProduced - lastCtqPieceNo);
      const due = totalProduced > 0 && pcsSince >= cfg.pcs;
      return {
        due,
        hint: due ? `Due (${pcsSince} pcs since last)` : `Next in ${Math.max(0, cfg.pcs - pcsSince)} pcs`,
      };
    }
    const mins = cfg.mins || 60;
    const elapsedSinceMs = lastCtqAtMs ? nowMs - lastCtqAtMs : runSecs * 1000;
    const elapsedMins = Math.floor(elapsedSinceMs / 60000);
    const due = timerMode === 'running' && elapsedMins >= mins;
    const remMins = Math.max(0, mins - elapsedMins);
    return {
      due,
      hint: due ? `Due (${elapsedMins}m elapsed)` : timerMode === 'running' ? `Next in ${remMins}m` : cfg.label,
    };
  }, [ctqInterval, totalProduced, lastCtqPieceNo, lastCtqAtMs, nowMs, runSecs, timerMode]);

  const insertPct = insertLifeLimit > 0 ? Math.round((insertPiecesUsed / insertLifeLimit) * 100) : 0;

  function commitCurrentModeTime() {
    if (timerMode === 'idle' || !modeStartedAtMs) return;
    const delta = Math.max(0, Math.floor((Date.now() - modeStartedAtMs) / 1000));
    if (timerMode === 'setup') setSetupBaseSecs((s) => s + delta);
    else if (timerMode === 'running') setRunBaseSecs((s) => s + delta);
    else if (timerMode === 'paused') setDowntimeBaseSecs((s) => s + delta);
  }

  async function executeTimerAction(nextMode: 'setup' | 'running' | 'paused') {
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
    if (nextMode === 'running') {
      setQaHoldActive(false);
      if (!lastCtqAtMs) setLastCtqAtMs(now);
    }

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

  async function handleTimerAction(nextMode: 'setup' | 'running' | 'paused') {
    if (nextMode === 'running' && !firstPieceApproved && activeSlot && timerMode !== 'running') {
      setFirstPieceReading('');
      setFirstPieceModalOpen(true);
      return;
    }
    await executeTimerAction(nextMode);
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
    setScrapReasons({});
    setDowntimeReason('');
    setCtqLogs([]);
    setLastCtqAtMs(null);
    setLastCtqPieceNo(0);
    setFirstPieceApproved(false);
    setInsertPiecesUsed(0);
    setInsertChanges(0);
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

  function recordCtqEntry(
    rawReading: string,
    requestedStatus: 'PASS' | 'FAIL',
    isFirstPiece = false
  ): boolean {
    const reading = rawReading.trim();
    if (!reading) {
      onError('Enter the measured gauge reading first.');
      return false;
    }
    const autoVerdict = evaluateReading(reading);
    if (requestedStatus === 'PASS' && autoVerdict === 'FAIL') {
      onError(
        `Reading ${reading} is outside tolerance (${parsedLimits.min ?? '—'} to ${parsedLimits.max ?? '—'}). Mark as FAIL or re-check gauge.`
      );
      return false;
    }
    const finalStatus = requestedStatus;
    const charLabel = ctqCheckRow
      ? `${ctqCheckRow.productChar} ${ctqCheckRow.specTolerance}`
      : `${activeSlotWo?.part_no || 'Part'} CTQ`;
    const pieceNo = isFirstPiece ? Math.max(1, totalProduced) : totalProduced;
    const now = Date.now();
    const entry: MfgCtqLogItem = {
      id: crypto.randomUUID(),
      at: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      atIso: new Date(now).toISOString(),
      pieceNo,
      reading,
      status: finalStatus,
      characteristic: charLabel,
      minSpec: parsedLimits.min,
      maxSpec: parsedLimits.max,
      isFirstPiece,
    };
    setCtqLogs((prev) => [entry, ...prev]);
    setLastCtqAtMs(now);
    setLastCtqPieceNo(pieceNo);

    if (finalStatus === 'FAIL') {
      setQaHoldActive(true);
      setDowntimeReason('QC Check');
      if (timerMode !== 'paused') {
        void executeTimerAction('paused');
      }
      onError(`QA HOLD: CTQ reading ${reading} @ ${pieceNo} pcs marked FAIL — machine paused.`);
    } else {
      onToast(
        isFirstPiece
          ? `1st Piece approved (${reading} PASS) — production unlocked.`
          : `CTQ logged @ ${pieceNo} pcs: ${reading} PASS`
      );
    }
    return true;
  }

  function handleLogCtq(status: 'PASS' | 'FAIL') {
    if (recordCtqEntry(ctqReading, status, false)) {
      setCtqReading('');
    }
  }

  function handleExportInspectionCsv() {
    const savedLogsForSlot = activeSlot
      ? state.workerLogs
          .filter((l) => l.schedule_slot_id === activeSlot.id)
          .flatMap((l) => (Array.isArray(l.ctq_logs) ? l.ctq_logs : []))
      : [];
    const seen = new Set<string>();
    const allEntries: MfgCtqLogItem[] = [];
    for (const item of [...ctqLogs, ...savedLogsForSlot]) {
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        allEntries.push(item);
      }
    }
    if (allEntries.length === 0) {
      onError('No CTQ inspection readings logged yet for this job.');
      return;
    }

    const headers = [
      'Company',
      'PO Number',
      'Part No',
      'Heat / Lot No',
      'Raw Material IQC',
      'Operation',
      'Machine',
      'Operator',
      'Time',
      'Piece #',
      'Type',
      'Characteristic',
      'Min Spec',
      'Max Spec',
      'Measured Reading',
      'Result',
    ];
    const poNum = activePo?.po_number || activeSlotWo?.wo_number || 'WO';
    const opLabel = activeSlot ? `Op ${activeSlot.op_no} ${activeSlot.operation_name}` : '';
    const rows = allEntries.map((c) => [
      companyName,
      poNum,
      activeSlotWo?.part_no || activePo?.part_no || '',
      linkedMaterialLot?.heat_lot_no || '',
      linkedMaterialLot ? `${linkedMaterialLot.grn_number} (${linkedMaterialLot.status.toUpperCase()})` : 'Not Linked',
      opLabel,
      activeSlotMachine?.machine_code || '',
      workerName || 'Operator',
      c.at,
      c.pieceNo ?? 0,
      c.isFirstPiece ? 'First Piece' : 'In-Process',
      c.characteristic,
      c.minSpec ?? '',
      c.maxSpec ?? '',
      c.reading,
      c.status,
    ]);

    const scrapSummary = Object.entries(scrapReasons)
      .filter(([, cnt]) => cnt > 0)
      .map(([r, cnt]) => `${r}: ${cnt}`)
      .join(' | ');
    if (scrapSummary) {
      rows.push([]);
      rows.push(['Scrap Summary', scrapSummary, '', '', '', '', '', '', '', '', '', '', '', '']);
    }

    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `InProcess_CTQ_${poNum.replace(/[^A-Z0-9_-]/gi, '')}_Op${activeSlot?.op_no || '0'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`Exported ${allEntries.length} CTQ readings to CSV.`);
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
        .map((c) => `${c.at} @${c.pieceNo}pcs ${c.reading} (${c.status})`)
        .join('; ');
      const scrapSummary = Object.entries(scrapReasons)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k}×${n}`)
        .join(', ');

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
        notes: [
          workerNotes.trim(),
          ctqSummary ? `CTQ: ${ctqSummary}` : '',
          scrapSummary ? `Scrap: ${scrapSummary}` : '',
        ]
          .filter(Boolean)
          .join(' | '),
        ctqLogs,
        scrapReasons,
        firstPieceApproved,
        insertChanges,
        markCompleted,
      });

      if (markCompleted) {
        setTimerMode('idle');
        setModeStartedAtMs(null);
        setSetupBaseSecs(0);
        setRunBaseSecs(0);
        setDowntimeBaseSecs(0);
        setGoodQty(0);
        setScrapQty(0);
        setScrapReasons({});
        setDowntimeReason('');
        setWorkerNotes('');
        setCtqLogs([]);
        setLastCtqAtMs(null);
        setLastCtqPieceNo(0);
        setFirstPieceApproved(false);
        setInsertPiecesUsed(0);
        setInsertChanges(0);
        setQaHoldActive(false);
        try {
          localStorage.removeItem(timerStorageKey);
        } catch {
          // ignore
        }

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
          : 'Shift progress & CTQ inspection log saved.'
      );
    } catch (err: any) {
      onError(err?.message || 'Failed to save worker log');
    } finally {
      setSaving(false);
    }
  }

  function handleLoadSampleShift() {
    const now = Date.now();
    const fmt = (minsAgo: number) =>
      new Date(now - minsAgo * 60000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    const iso = (minsAgo: number) => new Date(now - minsAgo * 60000).toISOString();

    const target = Math.max(10, batchTarget);
    const sampleGood = Math.min(48, Math.max(1, target - 2));
    const sampleScrap = Math.min(2, Math.max(0, target - sampleGood));
    const charName = ctqCheckRow
      ? `${ctqCheckRow.productChar} ${ctqCheckRow.specTolerance}`
      : 'Cross Bore ID Ø65.1 +0.1/0';
    const minL = parsedLimits.min ?? 65.1;
    const maxL = parsedLimits.max ?? 65.2;

    if (parsedLimits.min == null && parsedLimits.max == null) {
      setCustomMinSpec('65.10');
      setCustomMaxSpec('65.20');
    }

    setTimerMode('running');
    setModeStartedAtMs(now);
    setSetupBaseSecs(22 * 60);
    setRunBaseSecs(108 * 60);
    setDowntimeBaseSecs(8 * 60);
    setDowntimeReason('Tool Change');
    setGoodQty(sampleGood);
    setScrapQty(sampleScrap);
    setScrapReasons(
      sampleScrap >= 2
        ? { Oversize: 1, 'Surface Finish': 1 }
        : sampleScrap === 1
          ? { Oversize: 1 }
          : {}
    );
    setFirstPieceApproved(true);
    setInsertLifeLimit(60);
    setInsertPiecesUsed(Math.min(52, sampleGood + sampleScrap));
    setInsertChanges(1);
    setCtqInterval('30m');
    setLastCtqAtMs(now - 5 * 60000);
    setLastCtqPieceNo(sampleGood + sampleScrap);
    setWorkerNotes(
      'Sample shift: Carbide insert showing slight flank wear near 50 pcs — indexed insert #1 after 1st setup; monitor bore ID closely.'
    );
    setCtqLogs([
      {
        id: 'sample-ctq-4',
        at: fmt(5),
        atIso: iso(5),
        pieceNo: sampleGood + sampleScrap,
        reading: '65.18',
        status: 'PASS',
        characteristic: charName,
        minSpec: minL,
        maxSpec: maxL,
        isFirstPiece: false,
      },
      {
        id: 'sample-ctq-3',
        at: fmt(35),
        atIso: iso(35),
        pieceNo: Math.max(1, Math.round((sampleGood + sampleScrap) * 0.68)),
        reading: '65.16',
        status: 'PASS',
        characteristic: charName,
        minSpec: minL,
        maxSpec: maxL,
        isFirstPiece: false,
      },
      {
        id: 'sample-ctq-2',
        at: fmt(65),
        atIso: iso(65),
        pieceNo: Math.max(1, Math.round((sampleGood + sampleScrap) * 0.36)),
        reading: '65.14',
        status: 'PASS',
        characteristic: charName,
        minSpec: minL,
        maxSpec: maxL,
        isFirstPiece: false,
      },
      {
        id: 'sample-ctq-1',
        at: fmt(105),
        atIso: iso(105),
        pieceNo: 1,
        reading: '65.13',
        status: 'PASS',
        characteristic: charName,
        minSpec: minL,
        maxSpec: maxL,
        isFirstPiece: true,
      },
    ]);
    onToast('Loaded sample shop-floor shift with 4 CTQ readings, scrap reasons & insert counter. Click "CSV" to download!');
  }

  function adjustGood(delta: number) {
    const maxGood = Math.max(0, batchTarget - scrapQty);
    const next = Math.max(0, Math.min(maxGood, goodQty + delta));
    const added = Math.max(0, next - goodQty);
    setGoodQty(next);
    if (added > 0) setInsertPiecesUsed((p) => p + added);
  }

  function addScrapWithReason(reason: string) {
    const maxScrap = Math.max(0, batchTarget - goodQty);
    if (scrapQty >= maxScrap) {
      onError(`Good + Scrap cannot exceed batch qty (${batchTarget}).`);
      setScrapPickerOpen(false);
      return;
    }
    setScrapQty((v) => v + 1);
    setInsertPiecesUsed((p) => p + 1);
    setScrapReasons((prev) => ({ ...prev, [reason]: (prev[reason] || 0) + 1 }));
    setScrapPickerOpen(false);
    onToast(`Logged +1 Scrap (${reason})`);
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

      <div className="border-t border-[#F0ECE4] pt-3">
        <button
          type="button"
          onClick={() => {
            setQaHoldActive(true);
            setDowntimeReason('QC Check');
            if (activeSlot && timerMode !== 'paused') {
              void executeTimerAction('paused');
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
      {/* Slim Utility Bar: Pace + Drawing Preview + Operator Pill + Kiosk + Queue Toggle */}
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
          {/* 1-Tap Load Sample Shift Data */}
          <button
            type="button"
            onClick={handleLoadSampleShift}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-medium text-[#52525B] transition hover:border-[#D4CFC4] hover:bg-white hover:text-[#18181B]"
            title="Load sample timer, CTQ readings, scrap reasons & insert counter"
          >
            <span>Load Sample</span>
          </button>

          {/* 1-Tap Drawing & Specs Preview */}
          <button
            type="button"
            onClick={() => setDrawingModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] transition hover:border-[#D4CFC4] hover:text-[#18181B]"
            title="View Ballooned Drawing & Control Plan Specs"
          >
            <FileImage className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Drawing &amp; Specs</span>
          </button>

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

      {/* Owner Instructions Banner */}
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
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F0ECE4] pb-5">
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
                  {activePo?.promised_ship_date && <span>· Ship {activePo.promised_ship_date}</span>}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Raw Material IQC Traceability Pill */}
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    linkedMaterialLot?.status === 'approved'
                      ? 'bg-emerald-50 text-emerald-700'
                      : linkedMaterialLot?.status === 'rejected'
                        ? 'bg-rose-50 text-rose-700'
                        : 'border border-amber-200 bg-amber-50/70 text-amber-800'
                  }`}
                  title={
                    linkedMaterialLot
                      ? `${linkedMaterialLot.grn_number} · ${linkedMaterialLot.supplier_name} · ${linkedMaterialLot.hardness_actual || linkedMaterialLot.material_grade}`
                      : 'Raw Material Inward Inspection pending'
                  }
                >
                  {linkedMaterialLot?.status === 'approved'
                    ? `Mat OK${linkedMaterialLot.heat_lot_no ? ` · ${linkedMaterialLot.heat_lot_no}` : ''}`
                    : linkedMaterialLot?.status === 'rejected'
                      ? 'Mat Rejected!'
                      : 'Mat IQC Pending'}
                </span>

                {/* First-Piece Status Pill */}
                <button
                  type="button"
                  onClick={() => {
                    if (!firstPieceApproved) {
                      setFirstPieceReading('');
                      setFirstPieceModalOpen(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    firstPieceApproved
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'border border-[#EAE6DE] bg-[#FAF9F6] text-[#71717A] hover:text-[#18181B]'
                  }`}
                  title="First-Piece Inspection Approval"
                >
                  {firstPieceApproved && <CheckCircle2 className="h-3 w-3" />}
                  {firstPieceApproved ? '1st Pc OK' : '1st Pc Pending'}
                </button>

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
            </div>

            {/* 2. Restrained Timer + 4 Clean Action Buttons */}
            <div className={`${mobileTab === 'timer' ? 'block' : 'hidden xl:block'}`}>
              <div className="flex flex-col gap-4 border-b border-[#F0ECE4] py-6 sm:flex-row sm:items-center sm:justify-between">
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

              {/* 3. Single Unified Batch Progress Section */}
              <div className="border-b border-[#F0ECE4] py-6">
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
                    onChange={(e) => {
                      const next = Math.min(
                        Math.max(0, batchTarget - scrapQty),
                        Math.max(0, Number(e.target.value) || 0)
                      );
                      const added = Math.max(0, next - goodQty);
                      setGoodQty(next);
                      if (added > 0) setInsertPiecesUsed((p) => p + added);
                    }}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>

                {/* Clean Tactile Stepper Row + Scrap Reason Popover */}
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
                        const next = Math.max(0, Math.min(maxGood, Math.round(Number(e.target.value) || 0)));
                        const added = Math.max(0, next - goodQty);
                        setGoodQty(next);
                        if (added > 0) setInsertPiecesUsed((p) => p + added);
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
                      onClick={() => adjustGood(Math.max(0, batchTarget - scrapQty - goodQty))}
                      className="h-8 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 text-xs font-medium text-[#52525B] hover:text-[#18181B]"
                    >
                      All
                    </button>
                  </div>

                  {/* Scrap Stepper with Reason Picker Popover */}
                  <div className="relative flex items-center gap-1.5">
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
                      onClick={() => setScrapPickerOpen((v) => !v)}
                      className="h-8 rounded-lg border border-[#EAE6DE] bg-[#F8F7F4] px-3 text-xs font-medium text-[#52525B] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                    >
                      +1 Scrap{scrapQty > 0 ? ` (${scrapQty})` : ''}
                    </button>

                    {scrapPickerOpen && (
                      <div className="absolute bottom-10 right-0 z-40 w-48 rounded-xl border border-[#E6E2D8] bg-white p-2 shadow-xl">
                        <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold text-[#71717A]">
                          <span>Scrap Reason</span>
                          <button type="button" onClick={() => setScrapPickerOpen(false)}>
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {SCRAP_REASONS.map((reason) => (
                            <button
                              key={reason}
                              type="button"
                              onClick={() => addScrapWithReason(reason)}
                              className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium text-[#18181B] hover:bg-rose-50 hover:text-rose-700"
                            >
                              <span>{reason}</span>
                              {scrapReasons[reason] ? (
                                <span className="text-[10px] text-[#A1A1AA]">
                                  ×{scrapReasons[reason]}
                                </span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Scrap Reason Summary Tags (only shown when scrap reasons exist) */}
                {Object.values(scrapReasons).some((v) => v > 0) && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {Object.entries(scrapReasons)
                      .filter(([, cnt]) => cnt > 0)
                      .map(([reason, cnt]) => (
                        <span
                          key={reason}
                          className="rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700"
                        >
                          {reason} ×{cnt}
                        </span>
                      ))}
                  </div>
                )}
              </div>
            </div>

            {/* 4. Quiet 2-Column Utility Footer: Downtime + Insert Life & Calibration + Smart CTQ Check */}
            <div
              className={`grid grid-cols-1 gap-6 pt-5 lg:grid-cols-2 ${
                mobileTab === 'log_qc' ? 'grid' : 'hidden xl:grid'
              }`}
            >
              {/* Left: Downtime Chips + Inline Setup/Cycle + Tool/Insert Life Counter */}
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
                            void executeTimerAction('paused');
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

                {/* Inline Calibration + Tool/Insert Life Counter */}
                {!editingCalibration ? (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-1 text-xs text-[#71717A]">
                    <span className="tabular-nums">
                      Setup <strong className="font-medium text-[#18181B]">{workerExpSetup}m</strong> · Cycle{' '}
                      <strong className="font-medium text-[#18181B]">{workerExpCycle}m/pc</strong>
                    </span>
                    <span className="text-[#D4CFC4]">|</span>
                    <span
                      className={`tabular-nums ${
                        insertPct >= 100
                          ? 'font-semibold text-rose-700'
                          : insertPct >= 85
                            ? 'font-semibold text-amber-700'
                            : ''
                      }`}
                    >
                      Insert{' '}
                      <strong className="font-medium">
                        {insertPiecesUsed}/{insertLifeLimit}
                      </strong>{' '}
                      pcs
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setInsertPiecesUsed(0);
                        setInsertChanges((c) => c + 1);
                        onToast('Carbide insert changed — counter reset to 0.');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#EAE6DE] bg-[#FAF9F6] px-1.5 py-0.5 text-[10px] font-medium text-[#52525B] hover:text-[#18181B]"
                      title="Reset insert life counter after changing insert"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCalibration(true)}
                      className="inline-flex items-center rounded-md p-1 text-[#71717A] hover:bg-[#F4F2ED] hover:text-[#18181B]"
                      title="Edit Setup, Cycle, Insert Life & CTQ Spec Limits"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-[#EAE6DE] bg-[#FAF9F6] p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1 text-[#71717A]">
                        Setup (m)
                        <input
                          type="number"
                          min={0}
                          max={240}
                          value={workerExpSetup}
                          onChange={(e) => setWorkerExpSetup(Math.max(0, Number(e.target.value) || 0))}
                          className="w-14 rounded-md border border-[#E6E2D8] bg-white px-2 py-1 text-center font-medium text-[#18181B] tabular-nums outline-none"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 text-[#71717A]">
                        Cycle (m)
                        <input
                          type="number"
                          min={0.5}
                          max={60}
                          step={0.5}
                          value={workerExpCycle}
                          onChange={(e) =>
                            setWorkerExpCycle(Math.max(0.5, Number(e.target.value) || 0.5))
                          }
                          className="w-14 rounded-md border border-[#E6E2D8] bg-white px-2 py-1 text-center font-medium text-[#18181B] tabular-nums outline-none"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 text-[#71717A]">
                        Insert Life
                        <input
                          type="number"
                          min={5}
                          max={1000}
                          value={insertLifeLimit}
                          onChange={(e) =>
                            setInsertLifeLimit(Math.max(5, Number(e.target.value) || 60))
                          }
                          className="w-14 rounded-md border border-[#E6E2D8] bg-white px-2 py-1 text-center font-medium text-[#18181B] tabular-nums outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1 text-[#71717A]">
                        CTQ Min
                        <input
                          value={customMinSpec}
                          onChange={(e) => setCustomMinSpec(e.target.value)}
                          placeholder={parsedLimits.min != null ? String(parsedLimits.min) : 'e.g. 65.10'}
                          className="w-20 rounded-md border border-[#E6E2D8] bg-white px-2 py-1 text-center font-mono text-[11px] text-[#18181B] outline-none"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 text-[#71717A]">
                        Max
                        <input
                          value={customMaxSpec}
                          onChange={(e) => setCustomMaxSpec(e.target.value)}
                          placeholder={parsedLimits.max != null ? String(parsedLimits.max) : 'e.g. 65.20'}
                          className="w-20 rounded-md border border-[#E6E2D8] bg-white px-2 py-1 text-center font-mono text-[11px] text-[#18181B] outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setEditingCalibration(false)}
                        className="ml-auto rounded-md bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Smart In-Process CTQ Check (Interval + Due Alert + Auto Pass/Fail + CSV Export) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#18181B]">CTQ Check</span>
                    <select
                      aria-label="CTQ Inspection Interval"
                      value={ctqInterval}
                      onChange={(e) => setCtqInterval(e.target.value as CtqIntervalKey)}
                      className="rounded-md border border-[#E6E2D8] bg-[#FAF9F6] px-1.5 py-0.5 text-[11px] font-medium text-[#52525B] outline-none"
                    >
                      {CTQ_INTERVALS.map((iv) => (
                        <option key={iv.id} value={iv.id}>
                          {iv.label}
                        </option>
                      ))}
                    </select>
                    {ctqDueInfo.due && (
                      <span className="animate-pulse rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        CTQ Due
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleExportInspectionCsv}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#71717A] hover:text-[#18181B]"
                    title="Export In-Process CTQ Inspection Sheet (.csv)"
                  >
                    <Download className="h-3 w-3" />
                    CSV
                  </button>
                </div>

                {/* Linked Spec / Min-Max Hint */}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#71717A]">
                  <span className="truncate">
                    {ctqCheckRow
                      ? `#${ctqCheckRow.balloonNo} ${ctqCheckRow.productChar} ${ctqCheckRow.specTolerance}`
                      : parsedLimits.min != null || parsedLimits.max != null
                        ? `Spec: ${parsedLimits.min ?? '—'} to ${parsedLimits.max ?? '—'} mm`
                        : ctqDueInfo.hint}
                  </span>
                  {liveAutoCtq && (
                    <span
                      className={`font-semibold ${
                        liveAutoCtq === 'PASS' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {liveAutoCtq === 'PASS' ? 'In Spec ✓' : 'Out of Spec !'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={ctqReading}
                    onChange={(e) => setCtqReading(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && ctqReading.trim()) {
                        handleLogCtq(liveAutoCtq || 'PASS');
                      }
                    }}
                    placeholder="Gauge reading (mm)"
                    className={`h-9 min-w-[130px] flex-1 rounded-lg border bg-white px-3 text-xs text-[#18181B] outline-none placeholder:text-[#A1A1AA] ${
                      liveAutoCtq === 'FAIL'
                        ? 'border-rose-400 focus:border-rose-500'
                        : liveAutoCtq === 'PASS'
                          ? 'border-emerald-400 focus:border-emerald-500'
                          : 'border-[#E6E2D8] focus:border-[#18181B]'
                    }`}
                  />
                  <div className="inline-flex overflow-hidden rounded-lg border border-[#E6E2D8] bg-[#FAF9F6]">
                    <button
                      type="button"
                      onClick={() => handleLogCtq('PASS')}
                      className={`h-9 px-3 text-xs font-semibold transition ${
                        liveAutoCtq === 'PASS'
                          ? 'bg-emerald-600 text-white'
                          : 'text-[#18181B] hover:bg-emerald-50 hover:text-emerald-700'
                      }`}
                    >
                      Pass
                    </button>
                    <div className="w-px bg-[#E6E2D8]" />
                    <button
                      type="button"
                      onClick={() => handleLogCtq('FAIL')}
                      className={`h-9 px-3 text-xs font-medium transition ${
                        liveAutoCtq === 'FAIL'
                          ? 'bg-rose-600 text-white'
                          : 'text-[#71717A] hover:bg-rose-50 hover:text-rose-700'
                      }`}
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

                {/* Timestamped + Piece-Tagged CTQ History Chips */}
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
                        {c.at} · {c.isFirstPiece ? '1st Pc' : `@${c.pieceNo} pcs`} · {c.reading}{' '}
                        {c.status}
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

      {/* FIRST-PIECE INSPECTION APPROVAL MODAL (Setup → Run Gate) */}
      {firstPieceModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/40 p-4 backdrop-blur-xs"
          onClick={() => setFirstPieceModalOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#EAE6DE] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#18181B]">First-Piece Inspection</h3>
              <button
                type="button"
                onClick={() => setFirstPieceModalOpen(false)}
                className="rounded-md p-1 text-[#A1A1AA] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#71717A]">
              Verify the 1st machined piece before starting full production run.
              {ctqCheckRow && (
                <span className="mt-1 block font-medium text-[#18181B]">
                  CTQ: #{ctqCheckRow.balloonNo} {ctqCheckRow.productChar} {ctqCheckRow.specTolerance}
                </span>
              )}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                value={firstPieceReading}
                onChange={(e) => setFirstPieceReading(e.target.value)}
                placeholder="1st piece gauge reading (mm)"
                autoFocus
                className="flex-1 rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#18181B] outline-none focus:border-[#18181B]"
              />
              {liveFirstPcAuto && (
                <span
                  className={`text-xs font-semibold ${
                    liveFirstPcAuto === 'PASS' ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {liveFirstPcAuto}
                </span>
              )}
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setFirstPieceModalOpen(false);
                  void executeTimerAction('running');
                }}
                className="rounded-xl border border-[#E6E2D8] bg-white px-3 py-2 text-xs font-medium text-[#71717A] hover:text-[#18181B]"
              >
                Skip &amp; Run
              </button>
              <button
                type="button"
                onClick={() => {
                  if (recordCtqEntry(firstPieceReading, 'PASS', true)) {
                    setFirstPieceApproved(true);
                    setFirstPieceModalOpen(false);
                    void executeTimerAction('running');
                  }
                }}
                className="flex-1 rounded-xl bg-[#16A34A] py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Approve 1st Piece &amp; Run
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1-TAP BALLOONED DRAWING & CONTROL PLAN SPECS DRAWER */}
      {drawingModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex justify-end bg-zinc-950/40 backdrop-blur-xs"
          onClick={() => setDrawingModalOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAE6DE] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#18181B]">
                  Drawing &amp; Control Plan Reference
                </h3>
                <p className="text-xs text-[#71717A]">
                  {activeSlotWo?.part_no || activeHeader.partNo || 'Active Job'}
                  {activeSlot ? ` · Op ${activeSlot.op_no} ${activeSlot.operation_name}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawingModalOpen(false)}
                className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F2ED] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {activeDrawingImageUrl ? (
                <div className="overflow-hidden rounded-xl border border-[#EAE6DE] bg-[#FAF9F6] p-2">
                  <img
                    src={activeDrawingImageUrl}
                    alt="Engineering Drawing"
                    className="max-h-[45vh] w-full object-contain"
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#D4CFC4] bg-[#FAF9F6] p-6 text-center text-xs text-[#71717A]">
                  No drawing loaded in the current PPAP workspace. Open &quot;1. Drawing &amp; Balloons&quot;
                  to load a blueprint for instant operator preview.
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-semibold text-[#18181B]">
                  Control Plan Characteristics ({activeControlPlanRows.length})
                </h4>
                {activeControlPlanRows.length === 0 ? (
                  <p className="text-xs text-[#71717A]">
                    No Control Plan rows loaded for this part yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-[#EAE6DE]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#EAE6DE] bg-[#FAF9F6] text-[11px] font-semibold text-[#71717A]">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Characteristic</th>
                          <th className="px-3 py-2">Spec / Tolerance</th>
                          <th className="px-3 py-2">Gauge</th>
                          <th className="px-3 py-2">Freq</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0ECE4]">
                        {activeControlPlanRows.slice(0, 30).map((r, i) => (
                          <tr key={`${r.balloonNo}-${i}`} className="hover:bg-[#FAF9F6]">
                            <td className="px-3 py-2 font-mono font-semibold text-[#18181B]">
                              {r.balloonNo}
                            </td>
                            <td className="px-3 py-2 text-[#18181B]">
                              {r.productChar}
                              {r.specialChar && (
                                <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-bold text-amber-900">
                                  CTQ
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[#18181B]">{r.specTolerance}</td>
                            <td className="px-3 py-2 text-[#71717A]">{r.evaluationTechnique}</td>
                            <td className="px-3 py-2 text-[#71717A]">{r.sampleSize}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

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
