import React, { useEffect, useRef, useState } from 'react';
import { UserButton, useUser } from '@clerk/react';
import { isAdminEmail, logFeatureUsage } from './lib/adminTelemetry';
import { AdminDashboardPanel } from './components/AdminDashboardPanel';
import {
  Upload,
  Sparkles,
  FileSpreadsheet,
  Download,
  FileText,
  Save,
  FolderOpen,
  Loader2,
  CheckCircle2,
  AlertCircle,
  GitBranch,
  Database,
  Crosshair,
  History,
  FilePlus2,
  GitCompare,
  X,
  Trash2,
  ShieldAlert,
  FileCheck2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Layers,
  Tag,
  Box,
  SlidersHorizontal,
  Activity,
  MoreHorizontal,
  Table2,
  Image as ImageIcon,
  PlayCircle,
  Zap,
  FlaskConical,
  Factory,
  ReceiptText,
  Eye,
} from 'lucide-react';
import ExcelJS from 'exceljs';
import type {
  BalloonItem,
  ControlPlanRow,
  DrawingHeader,
  FmeaLibraryItem,
  InstrumentItem,
  MsaStudyConfig,
  PackagingConfig,
  PfmeaRow,
  PlantSettings,
  PpapIndexItem,
  ProcessFlowStep,
  ProcessFlowTemplate,
  PswConfig,
  RawVisionDimension,
  RenderedDrawing,
  SpcConfig,
  ToolingLibraryItem,
} from './types';
import {
  renderDrawingFile,
  renderDrawingFiles,
  buildHybridCrops,
  rotateRenderedDrawing,
} from './lib/pdfRenderer';
import {
  extractCombinedDrawing,
  extractDimensionsFromTile,
  extractMultiPageDrawing,
  extractProcessFlowAI,
  fetchPlantKnowledgeBase,
  generatePfmeaWithAI,
  mapBalloonsToOpsAI,
  resolveCompanyKeyForEmail,
  saveDrawingToSupabase,
  WM_COMPANY_KEY,
  type BalloonOpMappingResult,
} from './lib/supabase';
import {
  createDefaultVisualRows,
  filterAndDeduplicateDimensions,
  normalizeCtq,
  parseToleranceAndLimits,
  recommendGageAndLC,
} from './lib/engineeringRules';
import {
  createDefaultIndexItems,
  createDefaultMsaConfigs,
  createDefaultPackaging,
  createDefaultPsw,
  createDefaultSpcConfig,
  deterministicPfdAnchors,
  generateControlPlanFromKnowledgeBase,
  generatePfmeaFromKnowledgeBase,
  isControlPlanSyncedWithPfd,
} from './lib/ppapGenerators';
import {
  computeCollisionFreeBalloonPositions,
  exportBalloonedPdf,
  exportMultiPageBalloonedPdf,
  renderBalloonedCanvasToDataUrl,
} from './lib/balloonPlacer';
import { snapDimensionsToPdfText, type SnapDiagnostics } from './lib/pdfTextSnapper';
import { exportDimensionalResultExcel, exportProcessFlowExcel } from './lib/excelExporter';
import { BalloonCanvas } from './components/BalloonCanvas';
import { DimensionalTable } from './components/DimensionalTable';
import { ProcessFlowPanel } from './components/ProcessFlowPanel';
import { KnowledgeBasePanel } from './components/KnowledgeBasePanel';
import { ComparePanel } from './components/ComparePanel';
import { PfmeaControlPlanPanel } from './components/PfmeaControlPlanPanel';
import { PpapPackagePanel } from './components/PpapPackagePanel';
import { AutoPipelinePanel, type AutoPipelineSummary } from './components/AutoPipelinePanel';
import { AutoPfdLabPanel } from './components/AutoPfdLabPanel';
import { ProcessDrawingPanel } from './components/ProcessDrawingPanel';
import { FactoryOsPanel } from './components/FactoryOsPanel';
import { FactoryVisionPanel } from './components/FactoryVisionPanel';
import { RfqQuotePanel } from './components/RfqQuotePanel';
import { GuidedDemoTour, type DemoStep } from './components/GuidedDemoTour';
import {
  deletePersistedDrawing,
  loadPersistedDrawing,
  savePersistedDrawing,
} from './lib/drawingStore';

function todayDDMMYYYY() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

const DEFAULT_HEADER: DrawingHeader = {
  partNo: '',
  partName: '',
  modelNo: '',
  drawingRev: '00',
  revDate: '',
  customerName: 'Galipoglu Hidromas India Mfg Pvt Ltd.',
  supplierName: 'W M INDUSTRIES',
  supplierCode: 'WMI',
  material: '',
  weightKg: '',
  generalTolDistance: 0.25,
  generalTolAngle: 0.5,
  generalTolReadable: true,
  notes: [],
  qty: "05 No's",
  inspectionDate: todayDDMMYYYY(),
};

const LOCAL_STORAGE_KEY = 'ppap_wm_active_session_v1';
const HISTORY_STORAGE_KEY = 'ppap_wm_work_history_v1';

interface PersistedSession {
  selectedLocalFile: string;
  fileName: string;
  header: DrawingHeader;
  balloons: BalloonItem[];
  processSteps?: ProcessFlowStep[];
  pfmeaRows?: PfmeaRow[];
  controlPlanRows?: ControlPlanRow[];
  indexItems?: PpapIndexItem[];
  psw?: PswConfig;
  packaging?: PackagingConfig;
  spc?: SpcConfig;
  msaStudies?: MsaStudyConfig[];
  analysisMode: 'single' | 'deep';
  applyGeneralTol: boolean;
  savedId: string | null;
}

interface WorkHistoryItem extends PersistedSession {
  historyId: string;
  savedAt: string;
  label: string;
}

function loadWorkHistory(): WorkHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadPersistedSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as PersistedSession;
  } catch {
    return null;
  }
}

export default function App() {
  const initialSession = loadPersistedSession();

  const [localFiles, setLocalFiles] = useState<string[]>([]);
  const [selectedLocalFile, setSelectedLocalFile] = useState(initialSession?.selectedLocalFile || '');
  const [drawing, setDrawing] = useState<RenderedDrawing | null>(null);
  const [drawingPages, setDrawingPages] = useState<RenderedDrawing[]>([]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [balloonScale, setBalloonScale] = useState<number>(() => {
    try {
      const saved = parseFloat(localStorage.getItem('wm_ppap_balloon_scale_v1') || '');
      if (Number.isFinite(saved) && saved >= 0.4 && saved <= 1.5) return saved;
    } catch {
      // ignore
    }
    return 1;
  });

  function updateBalloonScale(next: number) {
    const clamped = Math.max(0.4, Math.min(1.5, +next.toFixed(2)));
    setBalloonScale(clamped);
    try {
      localStorage.setItem('wm_ppap_balloon_scale_v1', String(clamped));
    } catch {
      // ignore
    }
  }
  const [header, setHeader] = useState<DrawingHeader>(initialSession?.header || DEFAULT_HEADER);
  const [balloons, setBalloons] = useState<BalloonItem[]>(() =>
    initialSession?.balloons?.length ? initialSession.balloons : createDefaultVisualRows()
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [analysisMode, setAnalysisMode] = useState<'single' | 'deep'>(
    initialSession?.analysisMode || 'single'
  );
  const [multiPageMode, setMultiPageMode] = useState<'per_page_memory' | 'multi_page_all'>('per_page_memory');
  const [lastRunDiagnostics, setLastRunDiagnostics] = useState<{
    timestamp: string;
    mode: string;
    pageCount: number;
    totalBalloons: number;
    lastExportPdfBytes?: number;
    pages: SnapDiagnostics[];
  } | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [applyGeneralTol, setApplyGeneralTol] = useState(
    initialSession?.applyGeneralTol !== undefined ? Boolean(initialSession.applyGeneralTol) : true
  );

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(initialSession?.savedId || null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  type AppTabId = 'rfq_quote' | 'factory_os' | 'factory_vision' | 'auto_ppap' | 'pfd_lab' | 'process_drawings' | 'drawing' | 'pfd' | 'pfmea_cp' | 'package' | 'kb' | 'compare' | 'admin';
  const VALID_TABS: ReadonlySet<string> = new Set([
    'rfq_quote', 'factory_os', 'factory_vision', 'auto_ppap', 'pfd_lab', 'process_drawings', 'drawing', 'pfd', 'pfmea_cp', 'package', 'kb', 'compare', 'admin',
  ]);
  const [activeTab, setActiveTab] = useState<AppTabId>(() => {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.has(hash)) return hash as AppTabId;
      const saved = localStorage.getItem('wm_ppap_active_tab_v1') || '';
      if (VALID_TABS.has(saved)) return saved as AppTabId;
    } catch {
      // ignore
    }
    return 'drawing';
  });

  useEffect(() => {
    try {
      if (window.location.hash !== `#${activeTab}`) {
        window.history.replaceState(null, '', `#${activeTab}`);
      }
      localStorage.setItem('wm_ppap_active_tab_v1', activeTab);
    } catch {
      // ignore
    }
  }, [activeTab]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.has(hash)) setActiveTab(hash as AppTabId);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const { user: clerkUser } = useUser();
  const userEmail = clerkUser?.primaryEmailAddress?.emailAddress || '';
  const isAdmin = isAdminEmail(userEmail);
  const companyKey = resolveCompanyKeyForEmail(userEmail);
  const isWmProfile = companyKey === WM_COMPANY_KEY;
  const tabStartRef = useRef<{ tab: string; enteredAt: number }>({
    tab: 'drawing',
    enteredAt: Date.now(),
  });
  const [workHistory, setWorkHistory] = useState<WorkHistoryItem[]>(() => loadWorkHistory());
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [editBarOpen, setEditBarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [metadataOpen, setMetadataOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [mobileDrawingView, setMobileDrawingView] = useState<'canvas' | 'table'>('canvas');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(() => {
    try {
      return localStorage.getItem('wm_ppap_demo_seen_v1') !== '1';
    } catch {
      return false;
    }
  });
  const [demoStep, setDemoStep] = useState(0);
  const undoStackRef = useRef<BalloonItem[][]>([]);
  const redoStackRef = useRef<BalloonItem[][]>([]);
  const dragSnapshotRef = useRef<BalloonItem[] | null>(null);
  const [, setHistoryTick] = useState(0);

  function clearBalloonHistory() {
    undoStackRef.current = [];
    redoStackRef.current = [];
    dragSnapshotRef.current = null;
    setHistoryTick((t) => t + 1);
  }

  function syncDownstreamFromBalloons(nextBalloons: BalloonItem[], syncCp: boolean) {
    if (syncCp && processSteps.length > 0 && controlPlanRows.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header, plantSettings)
      );
    }
    setSpc((prev) => ({
      ...createDefaultSpcConfig(nextBalloons),
      readings: prev.readings,
    }));
    const hasManualMsa = msaStudies.some((m) => (m.readings?.length ?? 0) > 0);
    if (!hasManualMsa) {
      setMsaStudies(
        createDefaultMsaConfigs(nextBalloons, instruments, plantSettings, header.generalTolDistance)
      );
    }
  }

  function commitBalloons(nextBalloons: BalloonItem[], syncCp = false) {
    undoStackRef.current = [...undoStackRef.current.slice(-49), balloons];
    redoStackRef.current = [];
    setHistoryTick((t) => t + 1);
    setBalloons(nextBalloons);
    syncDownstreamFromBalloons(nextBalloons, syncCp);
  }

  function handleUndo() {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const prevBalloons = stack[stack.length - 1];
    undoStackRef.current = stack.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current.slice(-49), balloons];
    setHistoryTick((t) => t + 1);
    setBalloons(prevBalloons);
    if (selectedId && !prevBalloons.some((b) => b.id === selectedId)) {
      setSelectedId(null);
    }
    syncDownstreamFromBalloons(prevBalloons, true);
    showToast('Undid balloon change');
  }

  function handleRedo() {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const nextBalloons = stack[stack.length - 1];
    redoStackRef.current = stack.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current.slice(-49), balloons];
    setHistoryTick((t) => t + 1);
    setBalloons(nextBalloons);
    if (selectedId && !nextBalloons.some((b) => b.id === selectedId)) {
      setSelectedId(null);
    }
    syncDownstreamFromBalloons(nextBalloons, true);
    showToast('Redid balloon change');
  }

  function handleMoveStart() {
    dragSnapshotRef.current = balloons;
  }

  function handleMoveEnd() {
    const snap = dragSnapshotRef.current;
    dragSnapshotRef.current = null;
    if (!snap) return;
    const changed = snap.some((b, i) => {
      const cur = balloons[i];
      return !cur || cur.id !== b.id || cur.balloonX !== b.balloonX || cur.balloonY !== b.balloonY;
    });
    if (changed) {
      undoStackRef.current = [...undoStackRef.current.slice(-49), snap];
      redoStackRef.current = [];
      setHistoryTick((t) => t + 1);
    }
  }
  const [demoEvents, setDemoEvents] = useState({
    drawingLoadCount: 0,
    autoBalloonRunCount: 0,
    pfdLoadCount: 0,
    autoMapRunCount: 0,
    pfmeaGenCount: 0,
    exportCount: 0,
  });

  function startDemoTour() {
    setMobileMoreOpen(false);
    setDemoStep(0);
    setDemoOpen(true);
  }

  function closeDemoTour() {
    setDemoOpen(false);
    try {
      localStorage.setItem('wm_ppap_demo_seen_v1', '1');
    } catch {
      // ignore storage quota errors
    }
  }

  function handlePrepareDemoStep(step: DemoStep) {
    if (step.tab) setActiveTab(step.tab);
    if (typeof step.requireEditBar === 'boolean') setEditBarOpen(step.requireEditBar);
    if (typeof step.requireMetadata === 'boolean') setMetadataOpen(step.requireMetadata);
  }
  const [processSteps, setProcessSteps] = useState<ProcessFlowStep[]>(
    initialSession?.processSteps || []
  );
  const [pfmeaRows, setPfmeaRows] = useState<PfmeaRow[]>(initialSession?.pfmeaRows || []);
  const [controlPlanRows, setControlPlanRows] = useState<ControlPlanRow[]>(
    initialSession?.controlPlanRows || []
  );
  const [indexItems, setIndexItems] = useState<PpapIndexItem[]>(
    () => initialSession?.indexItems || createDefaultIndexItems()
  );
  const [psw, setPsw] = useState<PswConfig>(
    () => initialSession?.psw || createDefaultPsw(initialSession?.header || DEFAULT_HEADER)
  );
  const [packaging, setPackaging] = useState<PackagingConfig>(
    () =>
      initialSession?.packaging ||
      createDefaultPackaging(initialSession?.header || DEFAULT_HEADER, initialSession?.balloons || [])
  );
  const [spc, setSpc] = useState<SpcConfig>(
    () => initialSession?.spc || createDefaultSpcConfig(initialSession?.balloons || [])
  );
  const [msaStudies, setMsaStudies] = useState<MsaStudyConfig[]>(
    () => initialSession?.msaStudies || createDefaultMsaConfigs(initialSession?.balloons || [], [], null)
  );

  // Track time spent per feature tab
  useEffect(() => {
    const TAB_LABELS: Record<string, string> = {
      drawing: '1. Drawing & Balloons',
      pfd: '2. Process Flow & Op Mapping',
      pfmea_cp: '3. PFMEA & Control Plan',
      package: '4. Complete PPAP',
      kb: '5. Knowledge Base',
      compare: '6. Compare',
      admin: '7. Admin Dashboard',
    };
    const prev = tabStartRef.current;
    if (prev.tab !== activeTab) {
      const elapsedSec = Math.round((Date.now() - prev.enteredAt) / 1000);
      if (elapsedSec >= 2) {
        logFeatureUsage({
          featureName: TAB_LABELS[prev.tab] || prev.tab,
          actionDetail: 'Tab session',
          durationSeconds: elapsedSec,
          partNo: header.partNo || undefined,
        });
      }
      tabStartRef.current = { tab: activeTab, enteredAt: Date.now() };
    }
  }, [activeTab]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      const cur = tabStartRef.current;
      const elapsedSec = Math.round((Date.now() - cur.enteredAt) / 1000);
      if (elapsedSec >= 2) {
        logFeatureUsage({
          featureName: cur.tab,
          actionDetail: 'Window close / exit',
          durationSeconds: elapsedSec,
          partNo: header.partNo || undefined,
        });
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [header.partNo]);

  // Persist work history to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(workHistory));
    } catch {
      // ignore quota error
    }
  }, [workHistory]);

  // Plant Knowledge Base state (live from Supabase)
  const [plantSettings, setPlantSettings] = useState<PlantSettings | null>(null);
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [fmeaLibrary, setFmeaLibrary] = useState<FmeaLibraryItem[]>([]);
  const [toolingLibrary, setToolingLibrary] = useState<ToolingLibraryItem[]>([]);
  const [pfdTemplates, setPfdTemplates] = useState<ProcessFlowTemplate[]>([]);

  async function refreshKnowledgeBase(targetKey = companyKey) {
    try {
      const kb = await fetchPlantKnowledgeBase(targetKey);
      setPlantSettings(kb.settings);
      setInstruments(kb.instruments);
      setFmeaLibrary(kb.fmeaLibrary);
      setToolingLibrary(kb.toolingLibrary);
      setPfdTemplates(kb.pfdTemplates);
    } catch {
      // non-fatal if offline
    }
  }

  useEffect(() => {
    refreshKnowledgeBase(companyKey);
  }, [companyKey]);

  // Auto-save working session to localStorage so refresh never loses data
  useEffect(() => {
    try {
      const payload: PersistedSession = {
        selectedLocalFile,
        fileName: drawing?.fileName || initialSession?.fileName || '',
        header,
        balloons,
        processSteps,
        pfmeaRows,
        controlPlanRows,
        indexItems,
        psw,
        packaging,
        spc,
        msaStudies,
        analysisMode,
        applyGeneralTol,
        savedId,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    selectedLocalFile,
    drawing?.fileName,
    header,
    balloons,
    processSteps,
    pfmeaRows,
    controlPlanRows,
    indexItems,
    psw,
    packaging,
    spc,
    msaStudies,
    analysisMode,
    applyGeneralTol,
    savedId,
  ]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let restored = false;
      try {
        const r = await fetch('/api/local-drawings');
        const d = r.ok ? await r.json() : { files: [] };
        const files: string[] = d.files || [];
        if (!cancelled) setLocalFiles(files);
        // Restore rendered drawing canvas if the saved local file exists
        if (initialSession?.selectedLocalFile && files.includes(initialSession.selectedLocalFile)) {
          const res = await fetch(
            `/api/local-drawings?file=${encodeURIComponent(initialSession.selectedLocalFile)}`
          );
          if (res.ok) {
            const blob = await res.blob();
            const rendered = await renderDrawingFile(blob, initialSession.selectedLocalFile);
            if (!cancelled) {
              setDrawing(rendered);
              savePersistedDrawing('active', rendered);
              restored = true;
            }
          }
        }
      } catch {
        // ignore local server errors (e.g. GitHub Pages)
      }
      // Fallback: restore any uploaded PDF/PNG drawing from IndexedDB
      if (!restored && !cancelled) {
        const savedDrawing = await loadPersistedDrawing('active');
        if (savedDrawing && !cancelled) {
          setDrawing((cur) => cur || savedDrawing);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }

  async function loadFileObject(file: File | Blob, fileName: string) {
    setErrorMsg(null);
    setBusyMsg(`Rendering ${fileName} at high DPI…`);
    try {
      const rendered = await renderDrawingFile(file, fileName);
      setDrawingPages([rendered]);
      setActivePageIndex(0);
      setDrawing(rendered);
      savePersistedDrawing('active', rendered);
      setDemoEvents((ev) => ({ ...ev, drawingLoadCount: ev.drawingLoadCount + 1 }));
      setSavedId(null);
      clearBalloonHistory();
      setBalloons(createDefaultVisualRows());
      setHeader({ ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() });
      // Clear downstream part-specific tables so stale rows from a previous part never leak
      setProcessSteps([]);
      setPfmeaRows([]);
      setControlPlanRows([]);
      setSpc(createDefaultSpcConfig([]));
      setMsaStudies(createDefaultMsaConfigs([], instruments, plantSettings));
      setSelectedId(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to render drawing');
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    if (fileList.length === 0) return;
    setSelectedLocalFile('');
    e.target.value = '';

    setErrorMsg(null);
    setBusyMsg(
      fileList.length > 1
        ? `Rendering ${Math.min(5, fileList.length)} drawing images at high DPI…`
        : `Rendering ${fileList[0].name} at high DPI…`
    );
    try {
      const { pages, truncated } = await renderDrawingFiles(fileList, 5);
      if (pages.length === 0) return;
      setDrawingPages(pages);
      setActivePageIndex(0);
      setDrawing(pages[0]);
      savePersistedDrawing('active', pages[0]);
      setDemoEvents((ev) => ({ ...ev, drawingLoadCount: ev.drawingLoadCount + 1 }));
      setSavedId(null);
      clearBalloonHistory();
      setBalloons(createDefaultVisualRows());
      setHeader({ ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() });
      setProcessSteps([]);
      setPfmeaRows([]);
      setControlPlanRows([]);
      setSpc(createDefaultSpcConfig([]));
      setMsaStudies(createDefaultMsaConfigs([], instruments, plantSettings));
      setSelectedId(null);
      if (pages.length > 1) {
        showToast(
          truncated
            ? `Loaded first 5 pages (max 5 supported). Click Auto-Balloon to analyze all 5 pages!`
            : `Loaded ${pages.length} drawing pages! Click Auto-Balloon to analyze all ${pages.length} pages.`
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to render drawing');
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleLoadLocalFile(name: string) {
    setSelectedLocalFile(name);
    if (!name) return;
    setBusyMsg(`Loading ${name} from DesignDrawing/…`);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/local-drawings?file=${encodeURIComponent(name)}`);
      if (!res.ok) throw new Error(`Could not load ${name}`);
      const blob = await res.blob();
      await loadFileObject(blob, name);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load local drawing');
      setBusyMsg(null);
    }
  }

  function buildBalloonItemsFromDims(
    targetDrawing: RenderedDrawing,
    cleanDims: RawVisionDimension[],
    mergedHeader: DrawingHeader,
    pageIndex: number
  ): { nextBalloons: BalloonItem[]; placedCount: number } {
    const genTolDist = mergedHeader.generalTolDistance ?? null;
    const genTolAng = mergedHeader.generalTolAngle ?? null;

    const numberedItems: BalloonItem[] = cleanDims.map((d, idx) => {
      const hasParensInRaw = /\(\s*[ØøΦφR]?\s*\d+(?:[.,]\d+)?\s*\)?/.test((d.rawText || '').trim()) && /^\(/.test((d.rawText || '').trim());
      const effectiveDim: RawVisionDimension = hasParensInRaw ? { ...d, isReference: true } : d;
      const parsed = parseToleranceAndLimits(effectiveDim, genTolDist, genTolAng, applyGeneralTol);
      const gage = recommendGageAndLC(
        effectiveDim.featureType,
        parsed.tolSpan,
        parsed.parameter,
        effectiveDim.rawText,
        parsed.nomNum,
        effectiveDim.threadType || '',
        Boolean(effectiveDim.isReference)
      );

      const needsVerify = Boolean(d.needsVerification || parsed.flagGeneralTolMissing);
      const verifyNote = parsed.flagGeneralTolMissing
        ? 'General tolerance unreadable in title block — verify manually'
        : d.verificationNote || '';

      const gdtInfo =
        d.featureType === 'gdt'
          ? `GD&T: ${parsed.gdtType || parsed.parameter} | Tol: ${parsed.gdtTolerance || d.nominal}${parsed.gdtModifier ? ` (${parsed.gdtModifier})` : ''}${parsed.gdtDatum ? ` | Datum: ${parsed.gdtDatum}` : ''}`
          : '';

      return {
        id: crypto.randomUUID(),
        balloonNo: String(idx + 1),
        sortOrder: idx + 1,
        isVisual: false,
        parameter: parsed.parameter,
        specification: parsed.specification,
        nominal: d.nominal || '',
        tolerance: d.tolerance || '',
        minVal: parsed.minVal,
        maxVal: parsed.maxVal,
        measuringMethod: gage.measuringMethod,
        leastCount: gage.leastCount,
        ctq: normalizeCtq(d.ctq),
        featureType: d.featureType || 'other',
        isReference: Boolean(effectiveDim.isReference),
        isTyp: Boolean(d.isTyp),
        needsVerification: needsVerify,
        verificationNote: verifyNote,
        rawText: d.rawText || '',
        gdtType: parsed.gdtType,
        gdtSymbol: parsed.gdtSymbol,
        gdtTolerance: parsed.gdtTolerance,
        gdtDatum: parsed.gdtDatum,
        gdtModifier: parsed.gdtModifier,
        acceptanceCriteria: parsed.acceptanceCriteria,
        bbox: d.bbox,
        pageIndex,
        obs: ['', '', '', '', ''],
        remarks: [
          effectiveDim.isReference ? 'As Forged (Ref)' : '',
          needsVerify && verifyNote ? verifyNote : '',
          gdtInfo,
        ]
          .filter(Boolean)
          .join(' | '),
      };
    });

    const placedItems = computeCollisionFreeBalloonPositions(targetDrawing.canvas, numberedItems);
    const nextBalloons = [...createDefaultVisualRows(), ...placedItems];
    return { nextBalloons, placedCount: placedItems.length };
  }

  async function executeAutoBalloonFor(
    targetDrawing: RenderedDrawing,
    baseHeader: DrawingHeader,
    onStage?: (msg: string) => void,
    tileNote?: string,
    pageIndex = 0
  ): Promise<{
    mergedHeader: DrawingHeader;
    nextBalloons: BalloonItem[];
    placedCount: number;
    diagnostics: SnapDiagnostics;
  }> {
    onStage?.('Layer 1: Preparing high-res drawing image…');
    const { fullOverviewDataUrl, tiles } = buildHybridCrops(targetDrawing.canvas);

    onStage?.('Layer 2: Analyzing drawing…');
    const combined = await extractCombinedDrawing(fullOverviewDataUrl, tileNote);

    const mergedHeader: DrawingHeader = {
      ...baseHeader,
      ...combined.header,
    };
    setHeader(mergedHeader);

    let allDetections: RawVisionDimension[] = [...combined.dimensions];

    if (analysisMode === 'deep') {
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        onStage?.(`Deep Scan: Analyzing quadrant ${i + 1}/${tiles.length} (${t.id})…`);
        try {
          const tileDims = await extractDimensionsFromTile(t.dataUrl, `Zoomed tile: ${t.label}`);
          const mapped = tileDims.map((d) => {
            const [ty1, tx1, ty2, tx2] = d.bbox;
            const gx1 = t.x0 + (tx1 / 1000) * (t.x1 - t.x0);
            const gy1 = t.y0 + (ty1 / 1000) * (t.y1 - t.y0);
            const gx2 = t.x0 + (tx2 / 1000) * (t.x1 - t.x0);
            const gy2 = t.y0 + (ty2 / 1000) * (t.y1 - t.y0);
            return {
              ...d,
              bbox: [gy1, gx1, gy2, gx2] as [number, number, number, number],
            };
          });
          allDetections = [...allDetections, ...mapped];
        } catch (tileErr) {
          console.warn(`Tile ${t.id} skipped:`, tileErr);
        }
      }
    }

    onStage?.('Layer 3: Snapping to PDF Vector Text, Deduplicating & Solving Balloons…');

    const { dimensions: snappedDims, diagnostics } = snapDimensionsToPdfText(
      allDetections,
      targetDrawing.textItems,
      pageIndex
    );
    const cleanDims = filterAndDeduplicateDimensions(snappedDims);
    const { nextBalloons, placedCount } = buildBalloonItemsFromDims(
      targetDrawing,
      cleanDims,
      mergedHeader,
      pageIndex
    );
    return { mergedHeader, nextBalloons, placedCount, diagnostics };
  }

  async function runAutoBalloon() {
    const pages = drawingPages.length > 0 ? drawingPages : drawing ? [drawing] : [];
    if (pages.length === 0) return;
    setErrorMsg(null);
    setBusyMsg(
      pages.length > 1
        ? multiPageMode === 'multi_page_all'
          ? `Analyzing all ${pages.length} pages together in 1 call…`
          : `Page 1/${pages.length}: Preparing high-res drawing image…`
        : 'Layer 1: Preparing high-res drawing image…'
    );

    try {
      let combinedHeader: DrawingHeader = { ...header };
      const allNumbered: BalloonItem[] = [];
      const pageDiagnostics: SnapDiagnostics[] = [];

      if (pages.length > 1 && multiPageMode === 'multi_page_all') {
        setBusyMsg(`Sending all ${pages.length} sheets together in 1 request…`);
        const overviewUrls = pages.map((pg) => buildHybridCrops(pg.canvas).fullOverviewDataUrl);
        const multiRes = await extractMultiPageDrawing(
          overviewUrls,
          `This drawing has ${pages.length} sheets (pageIndex 0..${pages.length - 1}).`
        );
        combinedHeader = { ...combinedHeader, ...multiRes.header };
        setHeader(combinedHeader);

        for (let p = 0; p < pages.length; p++) {
          const rawForPage = multiRes.dimensions.filter((d) => (d.pageIndex ?? 0) === p);
          const { dimensions: snapped, diagnostics } = snapDimensionsToPdfText(
            rawForPage,
            pages[p].textItems,
            p
          );
          pageDiagnostics.push(diagnostics);
          const clean = filterAndDeduplicateDimensions(snapped);
          const { nextBalloons } = buildBalloonItemsFromDims(pages[p], clean, combinedHeader, p);
          allNumbered.push(...nextBalloons.filter((b) => !b.isVisual));
        }
      } else {
        const seenSpecsSummary: string[] = [];
        for (let p = 0; p < pages.length; p++) {
          const pageDrawing = pages[p];
          const prefix = pages.length > 1 ? `Page ${p + 1}/${pages.length}: ` : '';
          const crossPageNote =
            p > 0
              ? `Sheet ${p + 1} of ${pages.length}. Sheet 1 already extracted the Title Block, "UNLESS OTHERWISE SPECIFIED" General Notes, and these specs: [${seenSpecsSummary
                  .slice(0, 45)
                  .join(', ')}]. Extract ONLY NEW dimensions unique to Sheet ${p + 1}. Ignore repeated General Notes, repeated reference dims like (235), and ECN Revision Table rows. If this sheet is a visual/cross-section only with NO new dimensions, return "dimensions": [].`
              : pages.length > 1
                ? `Sheet 1 of ${pages.length} (Overview sheet). Ignore ECN Revision History Table rows and Revision Triangles (R3).`
                : undefined;

          const { mergedHeader, nextBalloons, diagnostics } = await executeAutoBalloonFor(
            pageDrawing,
            combinedHeader,
            (msg) => setBusyMsg(`${prefix}${msg}`),
            crossPageNote,
            p
          );
          pageDiagnostics.push(diagnostics);
          if (p === 0) {
            combinedHeader = mergedHeader;
          } else {
            combinedHeader = {
              ...combinedHeader,
              partNo: combinedHeader.partNo || mergedHeader.partNo,
              partName: combinedHeader.partName || mergedHeader.partName,
              modelNo: combinedHeader.modelNo || mergedHeader.modelNo,
              material: combinedHeader.material || mergedHeader.material,
              generalTolDistance: combinedHeader.generalTolDistance ?? mergedHeader.generalTolDistance,
              generalTolAngle: combinedHeader.generalTolAngle ?? mergedHeader.generalTolAngle,
            };
          }
          const pageItems = nextBalloons
            .filter((b) => !b.isVisual)
            .map((b) => ({ ...b, pageIndex: p }));
          pageItems.forEach((b) => {
            if (b.rawText || b.specification) seenSpecsSummary.push(b.rawText || b.specification);
          });
          allNumbered.push(...pageItems);
        }
      }

      setHeader(combinedHeader);
      const finalBalloons = renumberBalloons([...createDefaultVisualRows(), ...allNumbered]);
      commitBalloons(finalBalloons);

      const runDiag = {
        timestamp: new Date().toISOString(),
        mode: pages.length > 1 ? multiPageMode : analysisMode,
        pageCount: pages.length,
        totalBalloons: allNumbered.length,
        pages: pageDiagnostics,
      };
      setLastRunDiagnostics(runDiag);
      try {
        localStorage.setItem('wm_ppap_last_diagnostics_v1', JSON.stringify(runDiag));
      } catch {
        // ignore
      }

      const maxPerPage = Math.max(
        0,
        ...pages.map((_, idx) => allNumbered.filter((b) => (b.pageIndex ?? 0) === idx).length)
      );
      if (balloonScale === 1 && maxPerPage > 30) {
        updateBalloonScale(maxPerPage > 45 ? 0.6 : 0.75);
      }
      setPfmeaRows([]);
      setControlPlanRows(
        processSteps.length > 0
          ? generateControlPlanFromKnowledgeBase(processSteps, finalBalloons, toolingLibrary, combinedHeader, plantSettings)
          : []
      );
      setDemoEvents((ev) => ({ ...ev, autoBalloonRunCount: ev.autoBalloonRunCount + 1 }));
      const totalSnapped = pageDiagnostics.reduce((s, d) => s + d.snappedCount, 0);
      const totalDropped = pageDiagnostics.reduce(
        (s, d) => s + d.droppedEcnOrNotesCount + d.droppedHallucinationCount,
        0
      );
      showToast(
        pages.length > 1
          ? `Auto-ballooned ${allNumbered.length} dims across ${pages.length} pages (${totalSnapped} snapped to PDF text, ${totalDropped} noise/hallucinations filtered)!`
          : `Auto-ballooned ${allNumbered.length} dimensions (${totalSnapped} snapped to PDF text)!`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Auto-ballooning failed');
    } finally {
      setBusyMsg(null);
    }
  }

  function renumberBalloons(list: BalloonItem[]): BalloonItem[] {
    let vCount = 0;
    let nCount = 0;
    return list.map((item) => {
      if (item.isVisual) {
        vCount += 1;
        return { ...item, balloonNo: `A${vCount}`, sortOrder: -100 + vCount };
      }
      nCount += 1;
      return { ...item, balloonNo: String(nCount), sortOrder: nCount };
    });
  }

  function handleUpdateBalloon(id: string, patch: Partial<BalloonItem>) {
    const nextBalloons = balloons.map((b) => (b.id === id ? { ...b, ...patch } : b));
    const affectsCp =
      'parameter' in patch ||
      'specification' in patch ||
      'ctq' in patch ||
      'measuringMethod' in patch ||
      'operationNo' in patch ||
      'isReference' in patch ||
      'featureType' in patch;
    commitBalloons(nextBalloons, affectsCp);
  }

  function handleMoveBalloon(id: string, xNorm: number, yNorm: number) {
    setBalloons((prev) =>
      prev.map((b) => (b.id === id ? { ...b, balloonX: xNorm, balloonY: yNorm } : b))
    );
  }

  function handleDeleteBalloon(id: string) {
    const nextBalloons = renumberBalloons(balloons.filter((b) => b.id !== id));
    commitBalloons(nextBalloons, true);
    if (selectedId === id) setSelectedId(null);
  }

  // Drawing workspace keyboard shortcuts: Undo/Redo, Save, Delete, Arrow nudge, Prev/Next balloon
  useEffect(() => {
    if (activeTab !== 'drawing') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      if (mod && lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && lower === 'z' && e.shiftKey) || (mod && lower === 'y')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && lower === 's') {
        e.preventDefault();
        void handleSaveToSupabase();
        return;
      }

      if (mod || e.altKey) return;

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        const targetBalloon = balloons.find((b) => b.id === selectedId);
        if (!targetBalloon) return;
        e.preventDefault();
        handleDeleteBalloon(selectedId);
        showToast(`Deleted Balloon #${targetBalloon.balloonNo}`);
        return;
      }

      if (e.key === '[' || e.key === ']') {
        const numbered = balloons.filter((b) => !b.isVisual);
        if (numbered.length === 0) return;
        e.preventDefault();
        const idx = numbered.findIndex((b) => b.id === selectedId);
        const nextIdx =
          e.key === ']'
            ? idx < 0
              ? 0
              : (idx + 1) % numbered.length
            : idx <= 0
              ? numbered.length - 1
              : idx - 1;
        setSelectedId(numbered[nextIdx].id);
        return;
      }

      if (
        selectedId &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        const sel = balloons.find((b) => b.id === selectedId);
        if (!sel || sel.isVisual || sel.balloonX == null || sel.balloonY == null) return;
        e.preventDefault();
        const step = e.shiftKey ? 8 : 2;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const nx = Math.max(10, Math.min(990, +(sel.balloonX + dx).toFixed(1)));
        const ny = Math.max(10, Math.min(990, +(sel.balloonY + dy).toFixed(1)));
        commitBalloons(
          balloons.map((b) => (b.id === selectedId ? { ...b, balloonX: nx, balloonY: ny } : b))
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, selectedId, balloons, processSteps, controlPlanRows, toolingLibrary, header]);

  function handleAddBalloonAt(xNorm: number, yNorm: number) {
    const newItem: BalloonItem = {
      id: crypto.randomUUID(),
      balloonNo: '0',
      sortOrder: 999,
      isVisual: false,
      parameter: 'New Dimension',
      specification: '',
      nominal: '',
      tolerance: '',
      minVal: '-',
      maxVal: '-',
      measuringMethod: 'Vernier caliper',
      leastCount: 'LC: 0.01',
      ctq: '',
      featureType: 'other',
      isReference: false,
      bbox: [yNorm - 15, xNorm - 15, yNorm + 15, xNorm + 15],
      balloonX: xNorm,
      balloonY: yNorm,
      pageIndex: activePageIndex,
      obs: ['', '', '', '', ''],
      remarks: '',
    };
    commitBalloons(renumberBalloons([...balloons, newItem]));
    setSelectedId(newItem.id);
  }

  function handleRotateDrawing(angleDeg: 90 | -90 | 180) {
    if (!drawing) return;
    const rotated = rotateRenderedDrawing(drawing, angleDeg);
    setDrawing(rotated);
    if (drawingPages.length > 0) {
      setDrawingPages((prev) => prev.map((pg, idx) => (idx === activePageIndex ? rotated : pg)));
    }
    if (activePageIndex === 0) savePersistedDrawing('active', rotated);

    const rotatePoint = (x: number, y: number): [number, number] => {
      if (angleDeg === 90) return [1000 - y, x];
      if (angleDeg === -90) return [y, 1000 - x];
      return [1000 - x, 1000 - y];
    };

    setBalloons((prev) =>
      prev.map((b) => {
        if (b.isVisual || (b.pageIndex ?? 0) !== activePageIndex) return b;
        let nextBbox = b.bbox;
        if (b.bbox) {
          const [ymin, xmin, ymax, xmax] = b.bbox;
          const [nx1, ny1] = rotatePoint(xmin, ymin);
          const [nx2, ny2] = rotatePoint(xmax, ymax);
          nextBbox = [
            Math.min(ny1, ny2),
            Math.min(nx1, nx2),
            Math.max(ny1, ny2),
            Math.max(nx1, nx2),
          ];
        }
        let nextX = b.balloonX;
        let nextY = b.balloonY;
        if (b.balloonX != null && b.balloonY != null) {
          [nextX, nextY] = rotatePoint(b.balloonX, b.balloonY);
        }
        return { ...b, bbox: nextBbox, balloonX: nextX, balloonY: nextY };
      })
    );
    showToast(`Rotated drawing ${angleDeg > 0 ? `+${angleDeg}°` : `${angleDeg}°`}`);
  }

  function handleToggleGeneralTol(checked: boolean) {
    setApplyGeneralTol(checked);
    const genDist = header.generalTolDistance ?? null;
    const genAng = header.generalTolAngle ?? null;
    const nextBalloons = balloons.map((b) => {
      if (b.isVisual || b.tolerance.trim() !== '') return b;
      if (['gdt', 'thread', 'surface_finish', 'process', 'chamfer', 'radius'].includes(b.featureType)) {
        return b;
      }
      const parsed = parseToleranceAndLimits(
        {
          parameter: b.parameter,
          rawText: b.rawText || b.specification,
          nominal: b.nominal,
          tolerance: b.tolerance,
          featureType: b.featureType,
          ctq: b.ctq,
          isReference: b.isReference,
          isTyp: b.isTyp,
          bbox: b.bbox || [0, 0, 0, 0],
        },
        genDist,
        genAng,
        checked
      );
      return {
        ...b,
        specification: parsed.specification,
        minVal: parsed.minVal,
        maxVal: parsed.maxVal,
      };
    });
    setBalloons(nextBalloons);
    if (processSteps.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header, plantSettings)
      );
    }
  }

  function handleAddTableRow(isVisual: boolean) {
    const newItem: BalloonItem = {
      id: crypto.randomUUID(),
      balloonNo: isVisual ? 'A' : '0',
      sortOrder: isVisual ? -1 : 999,
      isVisual,
      parameter: isVisual ? 'Visual Check' : 'Dimension',
      specification: '',
      nominal: '',
      tolerance: '',
      minVal: '-',
      maxVal: '-',
      measuringMethod: isVisual ? 'Visual' : 'Vernier caliper',
      leastCount: isVisual ? '' : 'LC: 0.01',
      ctq: '',
      featureType: isVisual ? 'visual' : 'other',
      isReference: false,
      balloonX: isVisual ? null : 500,
      balloonY: isVisual ? null : 500,
      obs: ['', '', '', '', ''],
      remarks: '',
    };
    const visuals = balloons.filter((b) => b.isVisual);
    const dims = balloons.filter((b) => !b.isVisual);
    commitBalloons(
      renumberBalloons(isVisual ? [...visuals, newItem, ...dims] : [...visuals, ...dims, newItem])
    );
    setSelectedId(newItem.id);
  }

  function handleChangeProcessSteps(nextSteps: ProcessFlowStep[]) {
    setProcessSteps(nextSteps);
    if (nextSteps.length > 0) {
      setDemoEvents((ev) => ({ ...ev, pfdLoadCount: ev.pfdLoadCount + 1 }));
    }
    const validOps = new Set(nextSteps.map((s) => String(s.step)));
    const anchors = deterministicPfdAnchors(nextSteps, balloons);

    const syncedBalloons = balloons.map((b) => {
      if (b.isVisual) return b;
      const anchored = anchors.get(String(b.balloonNo));
      if (anchored) {
        return { ...b, operationNo: anchored.operationNo, operationName: anchored.operationName };
      }
      if (b.operationNo && !validOps.has(String(b.operationNo))) {
        return { ...b, operationNo: undefined, operationName: undefined };
      }
      return b;
    });
    setBalloons(syncedBalloons);

    // Always keep Control Plan 1-to-1 synced with the active PFD
    setControlPlanRows(
      nextSteps.length > 0
        ? generateControlPlanFromKnowledgeBase(nextSteps, syncedBalloons, toolingLibrary, header, plantSettings)
        : []
    );
    // If PFMEA had operations from a different PFD, clear stale PFMEA rows
    setPfmeaRows((prev) =>
      prev.length > 0 && prev.every((r) => validOps.has(String(r.opNo))) ? prev : []
    );
  }

  function handleAssignBalloonOp(balloonId: string, operationNo: string, operationName: string) {
    const nextBalloons = balloons.map((b) =>
      b.id === balloonId ? { ...b, operationNo, operationName } : b
    );
    setBalloons(nextBalloons);
    setDemoEvents((ev) => ({ ...ev, autoMapRunCount: ev.autoMapRunCount + 1 }));
    if (processSteps.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header, plantSettings)
      );
    }
  }

  function applyBalloonOpMappings(
    currentBalloons: BalloonItem[],
    currentSteps: ProcessFlowStep[],
    mappings: BalloonOpMappingResult[],
    currentHeader: DrawingHeader
  ): BalloonItem[] {
    const mapByNo = new Map(
      mappings.map((m) => [String(m.balloonNo).trim().replace(/^#/, ''), m])
    );
    const validStepMap = new Map(currentSteps.map((s) => [String(s.step), s]));
    const anchors = deterministicPfdAnchors(currentSteps, currentBalloons);
    const validTypes = new Set([
      'inner_diameter',
      'outer_diameter',
      'bore',
      'length',
      'center_distance',
      'depth',
      'thread',
      'gdt',
      'radius',
      'chamfer',
      'angle',
      'surface_finish',
      'process',
      'other',
    ]);

    return currentBalloons.map((b) => {
      if (b.isVisual) return b;
      const m = mapByNo.get(String(b.balloonNo).trim());
      const anchored = anchors.get(String(b.balloonNo).trim());
      if (!m && !anchored) return b;

      const rawAiOp = m?.operationNo ? String(m.operationNo).replace(/\D+/g, '') : '';
      const validAiStep = rawAiOp ? validStepMap.get(rawAiOp) : undefined;
      const validAnchorStep = anchored?.operationNo ? validStepMap.get(String(anchored.operationNo)) : undefined;
      const resolvedStep = validAnchorStep || validAiStep;
      const opNo = resolvedStep ? String(resolvedStep.step) : b.operationNo;
      const opName = resolvedStep ? resolvedStep.operation : b.operationName;

      let nextFeatureType = b.featureType;
      if (m?.refinedFeatureType && validTypes.has(m.refinedFeatureType)) {
        const hasDiaSym = /[ØøΦφ]|\b(dia|hole|bore)\b/i.test(`${b.rawText || ''} ${b.specification}`);
        if (
          (m.refinedFeatureType !== 'inner_diameter' && m.refinedFeatureType !== 'outer_diameter') ||
          hasDiaSym
        ) {
          nextFeatureType = m.refinedFeatureType as BalloonItem['featureType'];
        }
      }

      const nextParam = m?.refinedParameter?.trim() || b.parameter;
      const isAsForged = typeof m?.isAsForged === 'boolean' ? m.isAsForged : b.isReference;
      const trimmedRaw = (b.rawText || '').trim();
      const hasParensInRaw =
        /^\(\s*[ØøΦφR]?\s*\d+(?:[.,]\d+)?\s*\)?$/.test(trimmedRaw) ||
        /\(\s*[ØøΦφR]?\s*\d+(?:[.,]\d+)?\s*\)/.test(trimmedRaw);
      const nextIsRef = isAsForged || hasParensInRaw;

      let nextSpec = b.specification;
      let nextMin = b.minVal;
      let nextMax = b.maxVal;
      if (
        (nextIsRef !== b.isReference || nextFeatureType !== b.featureType) &&
        b.tolerance.trim() === '' &&
        !['gdt', 'thread', 'surface_finish', 'process', 'chamfer', 'radius'].includes(nextFeatureType)
      ) {
        const reparsed = parseToleranceAndLimits(
          {
            parameter: nextParam,
            rawText: b.rawText || b.specification,
            nominal: b.nominal,
            tolerance: b.tolerance,
            featureType: nextFeatureType,
            ctq: b.ctq,
            isReference: nextIsRef,
            isTyp: b.isTyp,
            bbox: b.bbox || [0, 0, 0, 0],
          },
          currentHeader.generalTolDistance ?? null,
          currentHeader.generalTolAngle ?? null,
          applyGeneralTol
        );
        nextSpec = reparsed.specification;
        nextMin = reparsed.minVal;
        nextMax = reparsed.maxVal;
      }

      let nextMethod = b.measuringMethod;
      let nextLc = b.leastCount;
      if (
        nextFeatureType !== b.featureType ||
        nextParam !== b.parameter ||
        nextMin !== b.minVal ||
        isAsForged !== b.isReference
      ) {
        const nomNum = parseFloat((b.nominal || nextSpec || '').replace(/[^\d.-]/g, ''));
        const minN = parseFloat(nextMin);
        const maxN = parseFloat(nextMax);
        const span = Number.isFinite(minN) && Number.isFinite(maxN) ? Math.abs(maxN - minN) : null;
        const threadType = b.measuringMethod.toLowerCase().includes('ring')
          ? 'external'
          : b.measuringMethod.toLowerCase().includes('plug')
            ? 'internal'
            : '';
        const gage = recommendGageAndLC(
          nextFeatureType,
          span,
          nextParam,
          b.rawText || nextSpec,
          Number.isFinite(nomNum) ? nomNum : null,
          threadType,
          isAsForged
        );
        nextMethod = gage.measuringMethod;
        nextLc = gage.leastCount;
      }

      const nextRemarks = isAsForged
        ? b.remarks.includes('As Forged')
          ? b.remarks
          : ['As Forged (Ref)', b.remarks].filter(Boolean).join(' | ')
        : b.remarks.replace(/\s*\|\s*As Forged \(Ref\)|As Forged \(Ref\)\s*\|\s*|As Forged \(Ref\)/g, '').trim();

      return {
        ...b,
        operationNo: opNo,
        operationName: opName,
        parameter: nextParam,
        specification: nextSpec,
        minVal: nextMin,
        maxVal: nextMax,
        featureType: nextFeatureType,
        isReference: nextIsRef,
        measuringMethod: nextMethod,
        leastCount: nextLc,
        remarks: nextRemarks,
      };
    });
  }

  function handleBulkAssignOps(mappings: BalloonOpMappingResult[]) {
    const nextBalloons = applyBalloonOpMappings(balloons, processSteps, mappings, header);
    setBalloons(nextBalloons);
    setDemoEvents((ev) => ({ ...ev, autoMapRunCount: ev.autoMapRunCount + 1 }));
    if (processSteps.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header, plantSettings)
      );
    }
  }

  function hasActiveWork(): boolean {
    const numBalloons = balloons.filter((b) => !b.isVisual).length;
    return Boolean(
      drawing ||
        selectedLocalFile ||
        header.partNo.trim() ||
        numBalloons > 0 ||
        processSteps.length > 0
    );
  }

  function archiveCurrentWorkToHistory(): boolean {
    if (!hasActiveWork()) return false;
    const label =
      header.partNo.trim() ||
      drawing?.fileName ||
      selectedLocalFile ||
      header.partName.trim() ||
      'Untitled PPAP';
    const entry: WorkHistoryItem = {
      historyId: crypto.randomUUID(),
      savedAt: new Date().toISOString(),
      label,
      selectedLocalFile,
      fileName: drawing?.fileName || selectedLocalFile || '',
      header: { ...header },
      balloons: balloons.map((b) => ({ ...b, obs: [...b.obs] as [string, string, string, string, string] })),
      processSteps: processSteps.map((s) => ({ ...s })),
      pfmeaRows: pfmeaRows.map((r) => ({ ...r })),
      controlPlanRows: controlPlanRows.map((r) => ({ ...r })),
      indexItems: indexItems.map((i) => ({ ...i })),
      psw: { ...psw },
      packaging: { ...packaging },
      spc: { ...spc, readings: [...spc.readings] },
      msaStudies: msaStudies.map((m) => ({ ...m })),
      analysisMode,
      applyGeneralTol,
      savedId,
    };
    setWorkHistory((prev) => [entry, ...prev].slice(0, 40));
    if (drawing) {
      savePersistedDrawing(entry.historyId, drawing);
    }
    return true;
  }

  function handleStartNewWork() {
    const archived = archiveCurrentWorkToHistory();
    setDrawing(null);
    setDrawingPages([]);
    setActivePageIndex(0);
    deletePersistedDrawing('active');
    setSelectedLocalFile('');
    setHeader({ ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() });
    clearBalloonHistory();
    setBalloons(createDefaultVisualRows());
    setProcessSteps([]);
    setPfmeaRows([]);
    setControlPlanRows([]);
    setIndexItems(createDefaultIndexItems());
    setPsw(createDefaultPsw(DEFAULT_HEADER));
    setPackaging(createDefaultPackaging(DEFAULT_HEADER, []));
    setSpc(createDefaultSpcConfig([]));
    setMsaStudies(createDefaultMsaConfigs([], instruments, plantSettings));
    setSelectedId(null);
    setSavedId(null);
    setErrorMsg(null);
    setActiveTab('drawing');
    showToast(archived ? 'Previous work archived to History — started New Work!' : 'Started New Work!');
  }

  async function handleLoadFromHistory(item: WorkHistoryItem) {
    // 1. Archive current work into history before clearing (if non-empty)
    archiveCurrentWorkToHistory();

    // 2. Clear & load selected historical item
    setHistoryOpen(false);
    setErrorMsg(null);
    setSelectedId(null);
    setDrawing(null);
    setSelectedLocalFile(item.selectedLocalFile || '');
    setHeader(item.header || { ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() });
    clearBalloonHistory();
    setBalloons(item.balloons?.length ? item.balloons : createDefaultVisualRows());
    setProcessSteps(item.processSteps || []);
    setPfmeaRows(item.pfmeaRows || []);
    setControlPlanRows(item.controlPlanRows || []);
    setIndexItems(item.indexItems || createDefaultIndexItems());
    setPsw(item.psw || createDefaultPsw(item.header || DEFAULT_HEADER));
    setPackaging(item.packaging || createDefaultPackaging(item.header || DEFAULT_HEADER, item.balloons || []));
    setSpc(item.spc || createDefaultSpcConfig(item.balloons || []));
    setMsaStudies(item.msaStudies || createDefaultMsaConfigs(item.balloons || [], instruments, plantSettings));
    setAnalysisMode(item.analysisMode || 'single');
    setApplyGeneralTol(item.applyGeneralTol !== undefined ? item.applyGeneralTol : true);
    setSavedId(item.savedId || null);

    // 3. Restore drawing image from IndexedDB first, or re-render from local DesignDrawing/
    let restoredDrawing = await loadPersistedDrawing(item.historyId);
    if (!restoredDrawing && item.selectedLocalFile) {
      setBusyMsg(`Restoring drawing ${item.selectedLocalFile}…`);
      try {
        const res = await fetch(`/api/local-drawings?file=${encodeURIComponent(item.selectedLocalFile)}`);
        if (res.ok) {
          const blob = await res.blob();
          restoredDrawing = await renderDrawingFile(blob, item.selectedLocalFile);
        }
      } catch {
        // non-fatal
      } finally {
        setBusyMsg(null);
      }
    }
    if (restoredDrawing) {
      setDrawing(restoredDrawing);
      savePersistedDrawing('active', restoredDrawing);
    } else {
      deletePersistedDrawing('active');
    }
    showToast(`Loaded "${item.label}" from History (previous work saved to History)`);
  }

  function handleDeleteHistoryItem(historyId: string) {
    setWorkHistory((prev) => prev.filter((h) => h.historyId !== historyId));
    deletePersistedDrawing(historyId);
  }

  async function handleSaveToSupabase() {
    const archived = archiveCurrentWorkToHistory();
    if (!drawing) {
      if (archived) showToast('Saved current work to History!');
      return;
    }
    setBusyMsg('Saving to History & Supabase (shahi motors)…');
    setErrorMsg(null);
    try {
      const id = await saveDrawingToSupabase(
        drawing.fileName,
        header,
        balloons,
        drawing.width,
        drawing.height,
        savedId
      );
      setSavedId(id);
      showToast('Saved to History & Supabase successfully!');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Supabase save failed (saved locally to History)');
    } finally {
      setBusyMsg(null);
    }
  }

  function handleExportPng() {
    if (!drawing) return;
    const pageBalloons = balloons.filter(
      (b) => !b.isVisual && (b.pageIndex ?? 0) === activePageIndex
    );
    const url = renderBalloonedCanvasToDataUrl(drawing.canvas, pageBalloons, '#1d4ed8', balloonScale);
    const pageSuffix = drawingPages.length > 1 ? `_P${activePageIndex + 1}` : '';
    const a = document.createElement('a');
    a.href = url;
    a.download = `Ballooned_${(header.partNo || drawing.fileName).replace(/[^a-zA-Z0-9_-]/g, '_')}${pageSuffix}.png`;
    a.click();
  }

  function handleExportPdf() {
    const pages = drawingPages.length > 0 ? drawingPages : drawing ? [drawing] : [];
    if (pages.length === 0) return;
    const fileName = `Ballooned_${(header.partNo || pages[0].fileName).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    const { sizeBytes } =
      pages.length === 1
        ? exportBalloonedPdf(pages[0].canvas, balloons, fileName, balloonScale)
        : exportMultiPageBalloonedPdf(
            pages.map((pg, idx) => ({
              canvas: pg.canvas,
              items: balloons.filter((b) => !b.isVisual && (b.pageIndex ?? 0) === idx),
            })),
            fileName,
            balloonScale
          );
    setLastRunDiagnostics((prev) => (prev ? { ...prev, lastExportPdfBytes: sizeBytes } : prev));
    const sizeLabel =
      sizeBytes >= 1024 * 1024
        ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.round(sizeBytes / 1024)} KB`;
    showToast(`Exported compressed ${fileName} (${sizeLabel})`);
  }

  const [pfmeaAiBusy, setPfmeaAiBusy] = useState(false);

  async function handleRunAiPfmea() {
    if (processSteps.length === 0) {
      setErrorMsg('Load a Process Flow in Step 2 first.');
      return;
    }
    setPfmeaAiBusy(true);
    setBusyMsg('Tailoring PFMEA (safe to switch tabs)…');
    setErrorMsg(null);
    try {
      const aiRows = await generatePfmeaWithAI({
        partName: header.partName,
        material: header.material,
        steps: processSteps,
        balloons: balloons.filter((b) => !b.isVisual),
        fmeaLibrary,
      });
      if (aiRows.length > 0) {
        setPfmeaRows(aiRows);
        if (!isControlPlanSyncedWithPfd(controlPlanRows, processSteps)) {
          setControlPlanRows(
            generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header, plantSettings)
          );
        }
        showToast(`AI tailored ${aiRows.length} part-specific PFMEA rows!`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'AI PFMEA tailoring failed');
    } finally {
      setPfmeaAiBusy(false);
      setBusyMsg(null);
    }
  }

  function handleSyncCompletePackage() {
    const validOps = new Set(processSteps.map((s) => String(s.step)));
    if (
      processSteps.length > 0 &&
      (pfmeaRows.length === 0 || !pfmeaRows.every((r) => validOps.has(String(r.opNo))))
    ) {
      setPfmeaRows(generatePfmeaFromKnowledgeBase(processSteps, balloons, fmeaLibrary));
    }
    if (processSteps.length > 0) {
      // Always refresh Control Plan from active PFD + mapped balloons on Sync All Sheets
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header, plantSettings)
      );
    }
    setPackaging(createDefaultPackaging(header, balloons));
    setIndexItems((prev) => {
      const bySr = new Map(prev.map((i) => [i.srNo, i.applicable]));
      return createDefaultIndexItems().map((def) => ({
        ...def,
        applicable: bySr.get(def.srNo) ?? def.applicable,
      }));
    });
    setSpc((prev) => ({
      ...createDefaultSpcConfig(balloons),
      readings: prev.readings,
    }));
    setMsaStudies(createDefaultMsaConfigs(balloons, instruments, plantSettings, header.generalTolDistance));
    showToast('Synced PFMEA, Control Plan, Packaging, SPC & MSA from current Drawing + PFD!');
  }

  async function runFullAutoPipeline(
    drawingFile: File,
    pfdFile: File,
    onProgress: (stageIdx: number, detail: string) => void
  ): Promise<AutoPipelineSummary> {
    setErrorMsg(null);
    setSelectedLocalFile('');
    setSavedId(null);
    setSelectedId(null);

    // Stage 0: Render Drawing & Run Auto-Balloon AI
    onProgress(0, `Rendering ${drawingFile.name} at high DPI…`);
    const rendered = await renderDrawingFile(drawingFile, drawingFile.name);
    setDrawing(rendered);
    savePersistedDrawing('active', rendered);

    const baseHeader: DrawingHeader = { ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() };
    setHeader(baseHeader);
    clearBalloonHistory();
    setBalloons(createDefaultVisualRows());
    setProcessSteps([]);
    setPfmeaRows([]);
    setControlPlanRows([]);

    const { mergedHeader, nextBalloons, placedCount } = await executeAutoBalloonFor(
      rendered,
      baseHeader,
      (msg) => onProgress(0, msg)
    );
    setBalloons(nextBalloons);
    setDemoEvents((ev) => ({
      ...ev,
      drawingLoadCount: ev.drawingLoadCount + 1,
      autoBalloonRunCount: ev.autoBalloonRunCount + 1,
    }));

    // Stage 1: Extract Process Flow Diagram (PFD)
    onProgress(1, `Reading ${pfdFile.name}…`);
    const lowerPfd = pfdFile.name.toLowerCase();
    let extractedSteps: ProcessFlowStep[] = [];
    if (lowerPfd.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await pfdFile.arrayBuffer());
      const ws =
        wb.worksheets.find((s) => s.name.toLowerCase().includes('process')) || wb.worksheets[0];
      const lines: string[] = [];
      ws.eachRow((row) => {
        const vals = (row.values as any[])
          .slice(1)
          .map((v) => (v && typeof v === 'object' && 'text' in v ? v.text : String(v ?? '')).trim())
          .filter(Boolean);
        if (vals.length) lines.push(vals.join(' | '));
      });
      onProgress(1, 'Extracting Process Flow steps…');
      extractedSteps = await extractProcessFlowAI({ pfdText: lines.join('\n') });
    } else if (lowerPfd.endsWith('.csv') || lowerPfd.endsWith('.txt')) {
      const text = await pfdFile.text();
      onProgress(1, 'Extracting Process Flow steps…');
      extractedSteps = await extractProcessFlowAI({ pfdText: text });
    } else {
      const renderedPfd = await renderDrawingFile(pfdFile, pfdFile.name);
      onProgress(1, 'Extracting Process Flow from image…');
      extractedSteps = await extractProcessFlowAI({ imageDataUrl: renderedPfd.dataUrl });
    }

    if (extractedSteps.length === 0) {
      throw new Error(`No process flow steps were detected in ${pfdFile.name}.`);
    }
    setProcessSteps(extractedSteps);

    // Stage 2: Auto-Map Balloons to PFD Operations
    const numberedBalloons = nextBalloons.filter((b) => !b.isVisual);
    onProgress(
      2,
      `Mapping ${numberedBalloons.length} balloons across ${extractedSteps.length} operations…`
    );
    const balloonedImgUrl = renderBalloonedCanvasToDataUrl(rendered.canvas, nextBalloons);
    const mappings = await mapBalloonsToOpsAI(
      mergedHeader.partName,
      extractedSteps,
      numberedBalloons,
      balloonedImgUrl
    );
    const mappedBalloons = applyBalloonOpMappings(
      nextBalloons,
      extractedSteps,
      mappings,
      mergedHeader
    );
    setBalloons(mappedBalloons);
    setDemoEvents((ev) => ({ ...ev, autoMapRunCount: ev.autoMapRunCount + 1 }));

    // Stage 3: Build Control Plan & Generate AI PFMEA (fallback to KB PFMEA if AI returns empty/fails)
    onProgress(3, 'Generating Control Plan & AI PFMEA…');
    const nextCp = generateControlPlanFromKnowledgeBase(
      extractedSteps,
      mappedBalloons,
      toolingLibrary,
      mergedHeader,
      plantSettings
    );
    setControlPlanRows(nextCp);

    let nextPfmea: PfmeaRow[] = [];
    try {
      nextPfmea = await generatePfmeaWithAI({
        partName: mergedHeader.partName,
        material: mergedHeader.material,
        steps: extractedSteps,
        balloons: mappedBalloons.filter((b) => !b.isVisual),
        fmeaLibrary,
      });
    } catch (pfmeaErr) {
      console.warn('AI PFMEA failed, falling back to Knowledge Base PFMEA:', pfmeaErr);
    }
    if (nextPfmea.length === 0) {
      nextPfmea = generatePfmeaFromKnowledgeBase(extractedSteps, mappedBalloons, fmeaLibrary);
    }
    setPfmeaRows(nextPfmea);

    // Stage 4: Assemble Complete PPAP Package (Packaging, Index, SPC, MSA, PSW)
    onProgress(4, 'Assembling Complete PPAP (PSW, Index, Packaging, SPC & MSA)…');
    setPackaging(createDefaultPackaging(mergedHeader, mappedBalloons));
    setIndexItems((prev) => {
      const bySr = new Map(prev.map((i) => [i.srNo, i.applicable]));
      return createDefaultIndexItems().map((def) => ({
        ...def,
        applicable: bySr.get(def.srNo) ?? def.applicable,
      }));
    });
    setSpc(createDefaultSpcConfig(mappedBalloons));
    setMsaStudies(
      createDefaultMsaConfigs(mappedBalloons, instruments, plantSettings, mergedHeader.generalTolDistance)
    );
    setPsw(createDefaultPsw(mergedHeader));

    const mappedCount = mappedBalloons.filter((b) => !b.isVisual && Boolean(b.operationNo)).length;
    showToast(
      `Auto PPAP complete: ${placedCount} balloons, ${extractedSteps.length} ops, ${nextCp.length} CP rows, ${nextPfmea.length} PFMEA rows!`
    );

    return {
      partNo: mergedHeader.partNo,
      partName: mergedHeader.partName,
      balloonCount: placedCount,
      opCount: extractedSteps.length,
      mappedCount,
      cpCount: nextCp.length,
      pfmeaCount: nextPfmea.length,
    };
  }

  async function handleExportExcel(forceComplete = false) {
    const pngUrl = drawing
      ? renderBalloonedCanvasToDataUrl(
          drawing.canvas,
          balloons.filter((b) => !b.isVisual && (b.pageIndex ?? 0) === activePageIndex),
          '#1d4ed8',
          balloonScale
        )
      : null;
    const validOps = new Set(processSteps.map((s) => String(s.step)));
    const pfmeaMatchesPfd =
      pfmeaRows.length > 0 && pfmeaRows.every((r) => validOps.has(String(r.opNo)));
    const cpMatchesPfd = isControlPlanSyncedWithPfd(controlPlanRows, processSteps);

    const effectivePfmea =
      forceComplete && !pfmeaMatchesPfd && processSteps.length > 0
        ? generatePfmeaFromKnowledgeBase(processSteps, balloons, fmeaLibrary)
        : pfmeaRows;
    const effectiveCp =
      (forceComplete || controlPlanRows.length > 0) && !cpMatchesPfd && processSteps.length > 0
        ? generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header, plantSettings)
        : controlPlanRows;

    if (forceComplete && effectivePfmea !== pfmeaRows) setPfmeaRows(effectivePfmea);
    if (forceComplete && effectiveCp !== controlPlanRows) setControlPlanRows(effectiveCp);

    const { savedPath, sheetCount, fileName } = await exportDimensionalResultExcel(
      header,
      balloons,
      pngUrl,
      {
        processSteps,
        instruments,
        plantSettings,
        pfmeaRows: effectivePfmea,
        controlPlanRows: effectiveCp,
        indexItems,
        psw,
        packaging,
        spc,
        msaStudies,
        completeMode: forceComplete,
      }
    );
    setDemoEvents((ev) => ({ ...ev, exportCount: ev.exportCount + 1 }));
    showToast(
      savedPath
        ? `Exported ${fileName} (${sheetCount} sheets) & saved to outputs/`
        : `Exported ${fileName} (${sheetCount} sheets)`
    );
  }

  async function handleExportPfdOnly() {
    if (processSteps.length === 0) return;
    await exportProcessFlowExcel(header, processSteps, plantSettings);
    showToast('Exported Process Flow (.xlsx) & saved to outputs/');
  }

  const numberedBalloonCount = balloons.filter((b) => !b.isVisual).length;

  const sidebarGroups: Array<{
    groupLabel: string;
    items: Array<{
      id: 'rfq_quote' | 'factory_os' | 'factory_vision' | 'auto_ppap' | 'pfd_lab' | 'process_drawings' | 'drawing' | 'pfd' | 'pfmea_cp' | 'package' | 'kb' | 'compare' | 'admin';
      stepNum?: string;
      label: string;
      shortLabel: string;
      badge?: string;
      icon: React.ComponentType<{ className?: string }>;
      accent?: 'blue' | 'emerald' | 'slate';
    }>;
  }> = [
    {
      groupLabel: 'Sales & Planning',
      items: [
        {
          id: 'rfq_quote',
          label: 'RFQ & Quotes',
          shortLabel: 'RFQ Quote',
          badge: 'QUOTE',
          icon: ReceiptText,
          accent: 'emerald',
        },
        {
          id: 'factory_os',
          label: 'Factory OS',
          shortLabel: 'Factory OS',
          badge: 'OS',
          icon: Factory,
          accent: 'emerald',
        },
        {
          id: 'factory_vision',
          label: 'CCTV & YOLO Vision',
          shortLabel: 'CCTV Vision',
          badge: 'YOLO',
          icon: Eye,
          accent: 'emerald',
        },
      ],
    },
    {
      groupLabel: 'Quality & PPAP',
      items: [
        {
          id: 'auto_ppap',
          label: 'Auto PPAP (1-Step)',
          shortLabel: 'Auto PPAP',
          badge: 'AUTO',
          icon: Zap,
          accent: 'emerald',
        },
        {
          id: 'drawing',
          stepNum: '1',
          label: '1. Drawing & Balloons',
          shortLabel: 'Drawing & Balloons',
          badge: String(numberedBalloonCount),
          icon: Crosshair,
          accent: 'blue',
        },
        {
          id: 'pfd',
          stepNum: '2',
          label: '2. Process Flow',
          shortLabel: 'Process Flow & Ops',
          badge: `${processSteps.length} ops`,
          icon: GitBranch,
          accent: 'blue',
        },
        {
          id: 'process_drawings',
          label: 'Process Drawings',
          shortLabel: 'Process Drawings',
          badge: 'AI A3',
          icon: Layers,
          accent: 'emerald',
        },
        {
          id: 'pfmea_cp',
          stepNum: '3',
          label: '3. PFMEA & Control Plan',
          shortLabel: 'PFMEA & Control Plan',
          badge: `${pfmeaRows.length}/${controlPlanRows.length}`,
          icon: ShieldAlert,
          accent: 'blue',
        },
        {
          id: 'package',
          stepNum: '4',
          label: '4. Complete PPAP',
          shortLabel: 'Complete PPAP',
          icon: FileCheck2,
          accent: 'blue',
        },
        {
          id: 'compare',
          label: 'Compare PPAP',
          shortLabel: 'Compare',
          icon: GitCompare,
          accent: 'slate',
        },
        {
          id: 'pfd_lab',
          label: 'Auto PFD (Lab)',
          shortLabel: 'Auto PFD Lab',
          badge: 'LAB',
          icon: FlaskConical,
          accent: 'slate',
        },
      ],
    },
    {
      groupLabel: 'Plant Setup',
      items: [
        {
          id: 'kb',
          label: 'Knowledge Base',
          shortLabel: 'Knowledge Base',
          badge: String(instruments.length),
          icon: Database,
          accent: 'slate',
        },
      ],
    },
    ...(isAdmin
      ? [
          {
            groupLabel: 'System',
            items: [
              {
                id: 'admin' as const,
                label: 'Admin & Telemetry',
                shortLabel: 'Admin Dashboard',
                icon: Activity,
                accent: 'slate' as const,
              },
            ],
          },
        ]
      : []),
  ];

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[#F8F7F4]">
      {/* Collapsible Dark Charcoal Left Sidebar (Desktop) */}
      <aside
        aria-label="Manufacturing OS Navigation Sidebar"
        className={`relative z-20 hidden shrink-0 flex-col bg-[#111318] text-zinc-300 transition-[width] duration-200 ease-out md:flex ${
          sidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {/* Brand Header */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-white/10 ${
            sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-4'
          }`}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[#111318]">
            <Factory className="h-4 w-4" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold tracking-tight text-white">
                {plantSettings?.supplier_name || (isWmProfile ? 'WM Industries' : 'Manufacturing OS')}
              </div>
              <div className="truncate text-[10px] text-zinc-400">Manufacturing OS &amp; PPAP</div>
            </div>
          )}
        </div>

        {/* Circular Collapse / Expand Edge Handle */}
        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          aria-expanded={!sidebarCollapsed}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute -right-3 top-4 z-30 flex h-6 w-6 items-center justify-center rounded-full border border-[#EAE6DE] bg-white text-zinc-600 shadow-sm transition-colors hover:bg-[#FAF9F6] hover:text-zinc-900"
        >
          {sidebarCollapsed ? (
            <ChevronRight className="h-3.5 w-3.5" />
          ) : (
            <ChevronLeft className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Lifecycle-Grouped Vertical Navigation */}
        <nav
          aria-label="Manufacturing OS Sections"
          className="flex flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-4"
        >
          {sidebarGroups.map((group, gIdx) => (
            <div key={group.groupLabel} className="space-y-1">
              {!sidebarCollapsed ? (
                <div className="mb-1 px-2.5 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                  {group.groupLabel}
                </div>
              ) : (
                gIdx > 0 && <div className="mx-2 my-1.5 h-px bg-white/10" />
              )}

              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                const tourIdMap: Partial<Record<typeof item.id, string>> = {
                  drawing: 'step-drawing',
                  pfd: 'step-pfd',
                  pfmea_cp: 'step-pfmea',
                  package: 'step-package',
                };

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-tour={tourIdMap[item.id]}
                    onClick={() => setActiveTab(item.id)}
                    title={item.badge ? `${item.label} (${item.badge})` : item.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={`group relative flex items-center rounded-xl transition-colors ${
                      sidebarCollapsed
                        ? 'mx-auto h-10 w-10 justify-center'
                        : 'w-full justify-between gap-2 px-3 py-2 text-left'
                    } ${
                      isActive
                        ? 'bg-white text-[#18181B] shadow-xs'
                        : 'text-zinc-400 hover:bg-white/8 hover:text-white'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          isActive ? 'text-[#18181B]' : 'text-zinc-400 group-hover:text-white'
                        }`}
                      />
                      {!sidebarCollapsed && (
                        <span className="truncate text-xs font-medium">{item.label}</span>
                      )}
                    </div>

                    {!sidebarCollapsed && item.badge && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          isActive
                            ? 'bg-[#F4F2ED] text-[#18181B]'
                            : 'bg-white/8 text-zinc-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}

                    {sidebarCollapsed && item.badge && (
                      <span
                        className={`absolute -top-0.5 -right-0.5 min-w-[16px] rounded-full px-1 py-px text-center text-[9px] font-bold leading-tight ${
                          isActive
                            ? 'bg-[#18181B] text-white'
                            : 'bg-zinc-700 text-zinc-200 ring-1 ring-[#111318]'
                        }`}
                      >
                        {item.badge.replace(' ops', '')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom Guided Demo + Account Area */}
        <div className="border-t border-white/10 p-2.5">
          <button
            type="button"
            onClick={startDemoTour}
            title="Start Interactive Demo Walkthrough"
            className={`mb-2 flex items-center rounded-xl bg-blue-600/20 text-blue-300 transition-colors hover:bg-blue-600/30 hover:text-white ${
              sidebarCollapsed
                ? 'mx-auto h-10 w-10 justify-center'
                : 'w-full gap-2.5 px-3 py-2 text-left text-xs font-semibold'
            }`}
          >
            <PlayCircle className="h-[18px] w-[18px] shrink-0 text-blue-400" />
            {!sidebarCollapsed && <span className="truncate">Guided Demo</span>}
          </button>

          <div
            className={`flex items-center px-0.5 pt-1 ${
              sidebarCollapsed ? 'justify-center' : 'gap-2.5'
            }`}
            title="Account & Sign Out"
          >
            <UserButton />
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-slate-100">
                  {clerkUser?.fullName || clerkUser?.username || 'Workspace User'}
                </div>
                <div className="truncate text-[10px] text-slate-400">
                  {clerkUser?.primaryEmailAddress?.emailAddress || ''}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {['drawing', 'pfd', 'pfmea_cp', 'package', 'compare'].includes(activeTab) && (
          <>
        {/* Collapsible Upper Edit Bar (Click anywhere on top to open, centered arrow) */}
        <header
          data-tour="edit-bar-area"
          className="shrink-0 border-b border-slate-200/80 bg-white"
        >
          {editBarOpen ? (
            <div id="upper-edit-bar">
              <div className="flex max-h-[42dvh] flex-wrap items-center gap-2 overflow-y-auto px-3 py-2 md:max-h-none md:overflow-visible md:px-4">
                {/* Local DesignDrawing/ Quick-Picker */}
                {localFiles.length > 0 && (
                  <div className="flex w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 sm:w-auto md:py-1.5">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <select
                      value={selectedLocalFile}
                      onChange={(e) => handleLoadLocalFile(e.target.value)}
                      className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-700 focus:outline-none sm:max-w-56"
                      aria-label="Pick drawing from DesignDrawing folder"
                    >
                      <option value="">Pick from DesignDrawing/ ({localFiles.length})</option>
                      {localFiles.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Upload PDF / PNG (supports multi-page PDF or up to 5 images) */}
                <label
                  data-tour="upload-drawing"
                  title="Upload a PDF (up to 5 pages) or select up to 5 PNG/JPG images at once"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 md:py-1.5"
                >
                  <Upload className="h-3.5 w-3.5 text-slate-500" />
                  Upload PDF / PNG (1–5)
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                {/* Mode Toggle */}
                <select
                  value={analysisMode}
                  onChange={(e) => setAnalysisMode(e.target.value as 'single' | 'deep')}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-blue-400 focus:outline-none md:py-1.5"
                  title="Single Pass uses 1 API call; Deep Scan adds 4 sequential zoomed quadrants"
                >
                  <option value="single">Single Pass (1 API Call)</option>
                  <option value="deep">Deep Scan (5 Sequential Calls)</option>
                </select>

                {/* Multi-Page Strategy Toggle (shown when 2–5 pages are loaded) */}
                {drawingPages.length > 1 && (
                  <select
                    value={multiPageMode}
                    onChange={(e) =>
                      setMultiPageMode(e.target.value as 'per_page_memory' | 'multi_page_all')
                    }
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-xs font-semibold text-indigo-800 focus:border-indigo-400 focus:outline-none md:py-1.5"
                    title="Choose how multi-page drawings are analyzed"
                  >
                    <option value="per_page_memory">1-by-1 Page + Memory (Best)</option>
                    <option value="multi_page_all">All Pages in 1 Call</option>
                  </select>
                )}

                {/* Auto-Balloon CTA */}
                <button
                  type="button"
                  data-tour="auto-balloon"
                  disabled={!drawing || Boolean(busyMsg)}
                  onClick={runAutoBalloon}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 md:py-1.5"
                >
                  {busyMsg ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Auto-Balloon
                </button>

                <div className="hidden h-5 w-px bg-slate-200 sm:block" />

                {/* New Work, History, Save & Exports */}
                <button
                  type="button"
                  onClick={handleStartNewWork}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 md:py-1.5"
                  title="Archive current work to History and start a fresh PPAP"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-blue-600" />
                  New Work
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 md:py-1.5"
                  title="View and restore saved work history"
                >
                  <History className="h-3.5 w-3.5 text-slate-500" />
                  History ({workHistory.length})
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMsg)}
                  onClick={handleSaveToSupabase}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 md:py-1.5"
                >
                  <Save className="h-3.5 w-3.5 text-slate-500" />
                  Save
                </button>
                <button
                  type="button"
                  disabled={!drawing}
                  onClick={handleExportPng}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 md:py-1.5"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  PNG
                </button>
                <button
                  type="button"
                  disabled={!drawing}
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 md:py-1.5"
                >
                  <FileText className="h-3.5 w-3.5 text-slate-500" />
                  PDF
                </button>
                {lastRunDiagnostics && (
                  <button
                    type="button"
                    onClick={() => setDiagnosticsOpen(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 md:py-1.5"
                    title="Inspect PDF snapping stats, dropped hallucinations, drift & output JSON"
                  >
                    <Activity className="h-3.5 w-3.5 text-amber-600" />
                    Run Log
                  </button>
                )}
                <button
                  type="button"
                  data-tour="export-excel"
                  onClick={() => handleExportExcel(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 md:py-1.5"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Excel (.xlsx)
                </button>

                <button
                  type="button"
                  onClick={startDemoTour}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 md:py-1.5"
                  title="Launch interactive step-by-step walkthrough"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  Demo
                </button>
              </div>

              {/* Centered Pull-Up Collapse Handle */}
              <button
                type="button"
                onClick={() => setEditBarOpen(false)}
                aria-expanded={true}
                aria-controls="upper-edit-bar"
                title="Click to collapse edit tools"
                className="flex w-full items-center justify-center gap-1 border-t border-slate-100 bg-slate-50/70 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            /* Full-Width Clickable Top Bar with Centered Down Arrow */
            <div
              role="button"
              tabIndex={0}
              aria-expanded={false}
              aria-controls="upper-edit-bar"
              onClick={() => setEditBarOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setEditBarOpen(true);
                }
              }}
              title="Click anywhere on top to open Edit Tools"
              className="grid w-full cursor-pointer grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-1.5 transition-colors hover:bg-slate-50 md:px-4"
            >
              {/* Left: Active Drawing Name */}
              <div className="min-w-0 truncate text-left text-xs font-medium text-slate-500">
                {selectedLocalFile || drawing?.fileName || ''}
              </div>

              {/* Center: Prominent Centered Arrow */}
              <div className="inline-flex items-center gap-1.5 justify-self-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 shadow-2xs">
                <SlidersHorizontal className="h-3 w-3 text-blue-600" />
                <span>Edit Tools</span>
                <ChevronDown className="h-3.5 w-3.5 text-blue-600" />
              </div>

              {/* Right: Status Pills + Quick Demo Button */}
              <div className="flex shrink-0 items-center justify-end gap-1.5">
                {busyMsg && (
                  <span className="inline-flex max-w-32 items-center gap-1 truncate rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 sm:max-w-none sm:text-xs">
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    <span className="truncate">{busyMsg}</span>
                  </span>
                )}
                {toastMsg && !busyMsg && (
                  <span className="inline-flex max-w-32 items-center gap-1 truncate rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 sm:max-w-none sm:text-xs">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    <span className="truncate">{toastMsg}</span>
                  </span>
                )}
                {errorMsg && (
                  <span className="inline-flex max-w-32 items-center gap-1 truncate rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 sm:max-w-none sm:text-xs">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span className="truncate">{errorMsg}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    startDemoTour();
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100"
                  title="Start interactive step-by-step demo"
                >
                  <PlayCircle className="h-3 w-3" />
                  <span className="hidden sm:inline">Demo</span>
                </button>
              </div>
            </div>
          )}
        </header>

        {/* Collapsible Mockup-Inspired Metadata Summary Card Strip */}
        <div className="shrink-0 px-2.5 pt-2 md:px-3 md:pt-3">
          <div
            data-tour="metadata-bar"
            className="rounded-xl border border-slate-200/80 bg-white shadow-2xs"
          >
            {metadataOpen ? (
              <div
                id="metadata-summary-bar"
                className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3 py-2.5 md:px-4"
              >
                <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-2">
                  <label className="flex items-center gap-2">
                    <Layers className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="flex min-w-0 flex-col">
                      <span className="text-[10px] font-medium text-slate-400">Part No.</span>
                      <input
                        value={header.partNo}
                        onChange={(e) => setHeader((h) => ({ ...h, partNo: e.target.value }))}
                        placeholder="84101158"
                        className="w-full bg-transparent font-mono text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:rounded focus:bg-slate-50 focus:outline-none sm:w-28"
                      />
                    </div>
                  </label>

                  <div className="hidden h-7 w-px bg-slate-200/80 sm:block" />

                  <label className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
                    <Tag className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[10px] font-medium text-slate-400">Part Name</span>
                      <input
                        value={header.partName}
                        onChange={(e) => setHeader((h) => ({ ...h, partName: e.target.value }))}
                        placeholder="BASE EYE Ø155 x 240 x Ø65 (MC)"
                        className="w-full bg-transparent text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:rounded focus:bg-slate-50 focus:outline-none sm:w-64"
                      />
                    </div>
                  </label>

                  <div className="hidden h-7 w-px bg-slate-200/80 sm:block" />

                  <label className="flex items-center gap-2">
                    <Box className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="flex min-w-0 flex-col">
                      <span className="text-[10px] font-medium text-slate-400">Model/Cast No.</span>
                      <input
                        value={header.modelNo}
                        onChange={(e) => setHeader((h) => ({ ...h, modelNo: e.target.value }))}
                        placeholder="14101158"
                        className="w-full bg-transparent font-mono text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:rounded focus:bg-slate-50 focus:outline-none sm:w-24"
                      />
                    </div>
                  </label>

                  <div className="hidden h-7 w-px bg-slate-200/80 sm:block" />

                  <label className="flex items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="flex min-w-0 flex-col">
                      <span className="text-[10px] font-medium text-slate-400">Rev.</span>
                      <input
                        value={header.drawingRev}
                        onChange={(e) => setHeader((h) => ({ ...h, drawingRev: e.target.value }))}
                        className="w-full bg-transparent font-mono text-xs font-bold text-slate-900 focus:rounded focus:bg-slate-50 focus:outline-none sm:w-12"
                      />
                    </div>
                  </label>
                </div>

                <div className="ml-auto flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
                  {editBarOpen && busyMsg && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {busyMsg}
                    </span>
                  )}
                  {editBarOpen && toastMsg && !busyMsg && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {toastMsg}
                    </span>
                  )}
                  {editBarOpen && errorMsg && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700">
                      <AlertCircle className="h-3.5 w-3.5" />
                      {errorMsg}
                    </span>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleGeneralTol(!applyGeneralTol)}
                      aria-pressed={applyGeneralTol}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        applyGeneralTol
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70'
                          : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
                      }`}
                    >
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${
                          applyGeneralTol ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      />
                      <span>
                        {header.generalTolDistance != null
                          ? `General Tol (±${header.generalTolDistance})`
                          : 'General Tol (Verify!)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setMetadataOpen(false)}
                      aria-expanded={true}
                      aria-controls="metadata-summary-bar"
                      title="Collapse part info"
                      className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <button
                  type="button"
                  onClick={() => setMetadataOpen(true)}
                  aria-expanded={false}
                  aria-controls="metadata-summary-bar"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="shrink-0 font-mono text-xs font-bold text-slate-900">
                    {header.partNo || 'No Part No'}
                  </span>
                  {header.partName && (
                    <span className="truncate text-xs text-slate-500">· {header.partName}</span>
                  )}
                  {header.drawingRev && (
                    <span className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 sm:inline">
                      Rev {header.drawingRev}
                    </span>
                  )}
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleGeneralTol(!applyGeneralTol)}
                    aria-pressed={applyGeneralTol}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                      applyGeneralTol
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    <span>
                      {header.generalTolDistance != null ? `±${header.generalTolDistance}` : 'Tol'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMetadataOpen(true)}
                    aria-expanded={false}
                    aria-controls="metadata-summary-bar"
                    title="Expand part info"
                    className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:bg-slate-100"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
          </>
        )}

        {/* Main Workspace */}
      {activeTab === 'rfq_quote' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <RfqQuotePanel
            companyKey={companyKey}
            companyName={
              plantSettings?.supplier_name ||
              (isWmProfile ? 'WM Industries' : companyKey.replace(/^user:/, ''))
            }
            plantSettings={plantSettings}
            onConvertedToPo={() => setActiveTab('factory_os')}
            onToast={showToast}
            onError={(msg) => setErrorMsg(msg)}
          />
        </main>
      )}

      {activeTab === 'factory_os' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <FactoryOsPanel
            companyKey={companyKey}
            companyName={
              plantSettings?.supplier_name ||
              (isWmProfile ? 'WM Industries' : companyKey.replace(/^user:/, ''))
            }
            currentUserName={clerkUser?.fullName || clerkUser?.firstName || ''}
            activeHeader={header}
            activePfdSteps={processSteps}
            activeControlPlanRows={controlPlanRows}
            activeDrawingImageUrl={drawing?.dataUrl || ''}
            onToast={showToast}
            onError={(msg) => setErrorMsg(msg)}
          />
        </main>
      )}

      {activeTab === 'factory_vision' && (
        <main className="min-h-0 flex-1 overflow-y-auto bg-[#F7F5F0]">
          <FactoryVisionPanel
            companyKey={companyKey}
            companyName={
              plantSettings?.supplier_name ||
              (isWmProfile ? 'WM Industries' : companyKey.replace(/^user:/, ''))
            }
            onToast={showToast}
          />
        </main>
      )}

      {activeTab === 'auto_ppap' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <AutoPipelinePanel
            analysisMode={analysisMode}
            onChangeAnalysisMode={setAnalysisMode}
            onRunPipeline={runFullAutoPipeline}
            onExportCompletePpap={() => handleExportExcel(true)}
            onNavigateTab={(tab) => setActiveTab(tab)}
            currentSummary={{
              hasDrawing: Boolean(drawing),
              partNo: header.partNo,
              partName: header.partName,
              balloonCount: numberedBalloonCount,
              opCount: processSteps.length,
              mappedCount: balloons.filter((b) => !b.isVisual && Boolean(b.operationNo)).length,
              cpCount: controlPlanRows.length,
              pfmeaCount: pfmeaRows.length,
            }}
          />
        </main>
      )}

      {activeTab === 'pfd_lab' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <AutoPfdLabPanel
            plantSettings={plantSettings}
            onSendStepsToWorkflow={(generatedSteps) => {
              handleChangeProcessSteps(generatedSteps);
              setActiveTab('pfd');
              showToast(`Loaded ${generatedSteps.length} generated PFD steps into Step 2!`);
            }}
            onToast={showToast}
          />
        </main>
      )}

      {activeTab === 'process_drawings' && (
        <main className="min-h-0 flex-1 overflow-y-auto bg-[#F7F5F0]">
          <ProcessDrawingPanel
            activeDrawing={drawing}
            activeHeader={header}
            activeSteps={processSteps}
            activeBalloons={balloons}
            plantSettings={plantSettings}
            onToast={showToast}
          />
        </main>
      )}

      {activeTab === 'drawing' && (
        <main
          data-tour="drawing-workspace"
          className="flex min-h-0 flex-1 flex-col gap-2 p-2.5 md:p-3 lg:grid lg:grid-cols-12 lg:gap-3"
        >
          {/* Mobile / Tablet Drawing vs Table Switcher */}
          <div className="flex shrink-0 items-center rounded-xl border border-slate-200/80 bg-white p-1 shadow-2xs lg:hidden">
            <button
              type="button"
              onClick={() => setMobileDrawingView('canvas')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                mobileDrawingView === 'canvas'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Drawing Canvas
            </button>
            <button
              type="button"
              onClick={() => setMobileDrawingView('table')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                mobileDrawingView === 'table'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Dimensions ({numberedBalloonCount})
            </button>
          </div>

          <section
            className={`min-h-0 flex-1 lg:col-span-6 lg:block ${
              mobileDrawingView === 'canvas' ? 'block' : 'hidden'
            }`}
          >
            <BalloonCanvas
              drawing={drawing}
              balloons={balloons}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onMoveBalloon={handleMoveBalloon}
              onMoveStart={handleMoveStart}
              onMoveEnd={handleMoveEnd}
              onAddBalloonAt={handleAddBalloonAt}
              onRotateDrawing={handleRotateDrawing}
              canUndo={undoStackRef.current.length > 0}
              canRedo={redoStackRef.current.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onDeleteSelected={
                selectedId
                  ? () => {
                      const target = balloons.find((b) => b.id === selectedId);
                      handleDeleteBalloon(selectedId);
                      if (target) showToast(`Deleted Balloon #${target.balloonNo}`);
                    }
                  : undefined
              }
              pageCount={drawingPages.length || (drawing ? 1 : 0)}
              activePageIndex={activePageIndex}
              onSelectPage={(idx) => {
                setActivePageIndex(idx);
                if (drawingPages[idx]) setDrawing(drawingPages[idx]);
              }}
              balloonScale={balloonScale}
              onChangeBalloonScale={updateBalloonScale}
            />
          </section>
          <section
            className={`min-h-0 flex-1 lg:col-span-6 lg:block ${
              mobileDrawingView === 'table' ? 'block' : 'hidden'
            }`}
          >
            <DimensionalTable
              balloons={balloons}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                const hit = balloons.find((b) => b.id === id);
                if (hit && !hit.isVisual && hit.pageIndex != null && drawingPages[hit.pageIndex]) {
                  setActivePageIndex(hit.pageIndex);
                  setDrawing(drawingPages[hit.pageIndex]);
                }
              }}
              onUpdate={handleUpdateBalloon}
              onDelete={handleDeleteBalloon}
              onAddRow={handleAddTableRow}
            />
          </section>
        </main>
      )}

      {activeTab === 'pfd' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <ProcessFlowPanel
            partName={header.partName}
            steps={processSteps}
            templates={pfdTemplates}
            balloons={balloons}
            getBalloonedImage={() =>
              drawing ? renderBalloonedCanvasToDataUrl(drawing.canvas, balloons) : null
            }
            onChangeSteps={handleChangeProcessSteps}
            onAssignBalloonOp={handleAssignBalloonOp}
            onBulkAssignOps={handleBulkAssignOps}
            onExportPfd={handleExportPfdOnly}
            onToast={showToast}
            onError={(msg) => setErrorMsg(msg)}
          />
        </main>
      )}

      {activeTab === 'pfmea_cp' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <PfmeaControlPlanPanel
            header={header}
            partName={header.partName}
            material={header.material}
            steps={processSteps}
            balloons={balloons}
            instruments={instruments}
            plantSettings={plantSettings}
            fmeaLibrary={fmeaLibrary}
            toolingLibrary={toolingLibrary}
            pfmeaRows={pfmeaRows}
            controlPlanRows={controlPlanRows}
            aiBusy={pfmeaAiBusy}
            onChangePfmea={(rows) => {
              setPfmeaRows(rows);
              if (rows.length > 0) setDemoEvents((ev) => ({ ...ev, pfmeaGenCount: ev.pfmeaGenCount + 1 }));
            }}
            onChangeControlPlan={(rows) => {
              setControlPlanRows(rows);
              if (rows.length > 0) setDemoEvents((ev) => ({ ...ev, pfmeaGenCount: ev.pfmeaGenCount + 1 }));
            }}
            onRunAiPfmea={handleRunAiPfmea}
            onToast={showToast}
            onError={(msg) => setErrorMsg(msg)}
          />
        </main>
      )}

      {activeTab === 'package' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <PpapPackagePanel
            header={header}
            balloons={balloons}
            processSteps={processSteps}
            pfmeaRows={pfmeaRows}
            controlPlanRows={controlPlanRows}
            instruments={instruments}
            plantSettings={plantSettings}
            indexItems={indexItems}
            psw={psw}
            packaging={packaging}
            spc={spc}
            msaStudies={msaStudies}
            onChangeBalloons={setBalloons}
            onChangeIndex={setIndexItems}
            onChangePsw={setPsw}
            onChangePackaging={setPackaging}
            onChangeSpc={setSpc}
            onChangeMsa={setMsaStudies}
            onAutoFillAll={handleSyncCompletePackage}
            onExportCompletePpap={() => handleExportExcel(true)}
            onToast={showToast}
          />
        </main>
      )}

      {activeTab === 'kb' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <KnowledgeBasePanel
            companyKey={companyKey}
            isWmProfile={isWmProfile}
            settings={plantSettings}
            instruments={instruments}
            fmeaLibrary={fmeaLibrary}
            toolingLibrary={toolingLibrary}
            onRefresh={() => refreshKnowledgeBase(companyKey)}
            onToast={showToast}
            onError={(msg) => setErrorMsg(msg)}
          />
        </main>
      )}
      {activeTab === 'compare' && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <ComparePanel header={header} balloons={balloons} processSteps={processSteps} />
        </main>
      )}
      {activeTab === 'admin' && isAdmin && (
        <main className="min-h-0 flex-1 overflow-hidden">
          <AdminDashboardPanel />
        </main>
      )}

        {/* Mobile Bottom Navigation Footer */}
        <nav
          aria-label="Mobile PPAP Navigation"
          className="shrink-0 border-t border-slate-800 bg-[#0F172A] px-1 pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] md:hidden"
        >
          <div className="grid grid-cols-5 gap-1">
            {[
              {
                id: 'drawing' as const,
                tourId: 'mobile-step-drawing',
                label: 'Drawing',
                icon: Crosshair,
                badge: numberedBalloonCount > 0 ? String(numberedBalloonCount) : undefined,
              },
              {
                id: 'pfd' as const,
                tourId: 'mobile-step-pfd',
                label: 'Flow',
                icon: GitBranch,
                badge: processSteps.length > 0 ? String(processSteps.length) : undefined,
              },
              {
                id: 'pfmea_cp' as const,
                tourId: 'mobile-step-pfmea',
                label: 'PFMEA',
                icon: ShieldAlert,
                badge: controlPlanRows.length > 0 ? String(controlPlanRows.length) : undefined,
              },
              {
                id: 'package' as const,
                tourId: 'mobile-step-package',
                label: 'PPAP',
                icon: FileCheck2,
              },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={item.tourId}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMoreOpen(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold transition-colors ${
                    isActive
                      ? 'bg-white text-blue-600 shadow-xs'
                      : 'text-slate-400 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="truncate leading-none">{item.label}</span>
                  {item.badge && (
                    <span
                      className={`absolute top-1 right-1.5 min-w-[16px] rounded-full px-1 py-px text-center text-[9px] font-bold leading-tight ${
                        isActive ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMobileMoreOpen((o) => !o)}
              aria-expanded={mobileMoreOpen}
              aria-label="More navigation steps and account"
              className={`relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold transition-colors ${
                mobileMoreOpen || activeTab === 'rfq_quote' || activeTab === 'factory_os' || activeTab === 'factory_vision' || activeTab === 'process_drawings' || activeTab === 'auto_ppap' || activeTab === 'pfd_lab' || activeTab === 'kb' || activeTab === 'compare' || activeTab === 'admin'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-400 hover:bg-white/10 hover:text-white'
              }`}
            >
              <MoreHorizontal className="h-[18px] w-[18px]" />
              <span className="truncate leading-none">More</span>
            </button>
          </div>
        </nav>
      </div>

      {/* Mobile More Navigation & Account Bottom Sheet */}
      {mobileMoreOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-slate-900/50 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-white px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">More Steps &amp; Workspace</h2>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('rfq_quote');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'rfq_quote'
                    ? 'bg-orange-50 text-orange-800'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <ReceiptText className="h-4 w-4" />
                  RFQ Quote Agent (DFM &amp; Costing)
                </span>
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                  QUOTE
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('factory_os');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'factory_os'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Factory className="h-4 w-4" />
                  Factory OS (PO, Machines &amp; Timer)
                </span>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  OS
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('factory_vision');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'factory_vision'
                    ? 'bg-orange-50 text-orange-800'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Eye className="h-4 w-4" />
                  CCTV &amp; YOLO Vision (Machines &amp; Workers)
                </span>
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                  YOLO
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('process_drawings');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'process_drawings'
                    ? 'bg-orange-50 text-orange-800'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Layers className="h-4 w-4" />
                  Process Drawings (2D A3 Control Plan)
                </span>
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                  AI A3
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('auto_ppap');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'auto_ppap'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Zap className="h-4 w-4" />
                  Auto PPAP (1-Step Dual Upload)
                </span>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                  AUTO
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('pfd_lab');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'pfd_lab'
                    ? 'bg-violet-50 text-violet-700'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <FlaskConical className="h-4 w-4" />
                  Auto PFD from Drawing (Testing)
                </span>
                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700">
                  LAB
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('kb');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'kb'
                    ? 'bg-blue-50 text-blue-700'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Database className="h-4 w-4" />
                  5. Knowledge Base
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 shadow-2xs">
                  {instruments.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('compare');
                  setMobileMoreOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                  activeTab === 'compare'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <GitCompare className="h-4 w-4" />
                  6. Compare
                </span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('admin');
                    setMobileMoreOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-xs font-semibold transition-colors ${
                    activeTab === 'admin'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Activity className="h-4 w-4" />
                    Admin Dashboard
                  </span>
                </button>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={startDemoTour}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white shadow-xs"
              >
                <PlayCircle className="h-4 w-4" />
                Start Interactive Guided Demo
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditBarOpen((v) => !v);
                  setMobileMoreOpen(false);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
                {editBarOpen ? 'Hide Edit Bar' : 'Show Edit Bar'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMetadataOpen((v) => !v);
                  setMobileMoreOpen(false);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700"
              >
                <Layers className="h-3.5 w-3.5 text-blue-600" />
                {metadataOpen ? 'Hide Part Info' : 'Show Part Info'}
              </button>
            </div>

            <div className="mt-3 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <UserButton />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-bold text-slate-900">
                  {clerkUser?.fullName || clerkUser?.username || 'Workspace User'}
                </div>
                <div className="truncate text-[11px] text-slate-500">
                  {clerkUser?.primaryEmailAddress?.emailAddress || ''}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Work History Slide-Over Drawer */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Saved Work History</h2>
                <p className="text-[11px] text-slate-500">
                  Loading an item automatically saves your current work here first.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-2 overflow-auto p-3">
              {workHistory.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-200 p-4 text-center">
                  <History className="h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-xs font-semibold text-slate-600">No History Yet</p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Click <strong>Save</strong> or <strong>New Work</strong> to archive your current session here.
                  </p>
                </div>
              ) : (
                workHistory.map((item) => {
                  const numDims = (item.balloons || []).filter((b) => !b.isVisual).length;
                  const numOps = (item.processSteps || []).length;
                  return (
                    <div
                      key={item.historyId}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 transition hover:border-blue-300"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">{item.label}</div>
                          <div className="truncate text-[11px] text-slate-500">
                            {item.header?.partName || item.fileName || 'Draft PPAP'}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800">
                              {numDims} balloons
                            </span>
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                              {numOps} ops
                            </span>
                            <span>{new Date(item.savedAt).toLocaleString()}</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleLoadFromHistory(item)}
                            className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteHistoryItem(item.historyId)}
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete from history"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Auto-Balloon Run Log & Output Diagnostics Modal */}
      {diagnosticsOpen && lastRunDiagnostics && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setDiagnosticsOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Auto-Balloon Output &amp; Snap Diagnostics</h2>
                <p className="text-xs text-slate-500">
                  Mode: <strong>{lastRunDiagnostics.mode}</strong> · {lastRunDiagnostics.pageCount} page(s) ·{' '}
                  {lastRunDiagnostics.totalBalloons} balloons
                  {lastRunDiagnostics.lastExportPdfBytes
                    ? ` · Last PDF: ${(lastRunDiagnostics.lastExportPdfBytes / (1024 * 1024)).toFixed(2)} MB`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(lastRunDiagnostics, null, 2));
                    showToast('Copied diagnostics JSON to clipboard!');
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Copy JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(lastRunDiagnostics, null, 2)], {
                      type: 'application/json',
                    });
                    const u = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = u;
                    a.download = `AutoBalloon_Diagnostics_${(header.partNo || 'run').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(u), 3000);
                  }}
                  className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Download JSON
                </button>
                <button
                  type="button"
                  onClick={() => setDiagnosticsOpen(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {lastRunDiagnostics.pages.map((pg) => (
                <div key={pg.pageIndex} className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">Sheet {pg.pageIndex + 1}</span>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                        PDF Text Items: {pg.pdfTextCount}
                      </span>
                      <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
                        Raw AI: {pg.rawAiCount}
                      </span>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                        Snapped: {pg.snappedCount} (avg drift {pg.avgDriftNorm})
                      </span>
                      <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                        Dropped ECN/Notes: {pg.droppedEcnOrNotesCount}
                      </span>
                      <span className="rounded bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                        Dropped Hallucinations: {pg.droppedHallucinationCount}
                      </span>
                    </div>
                  </div>
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50 p-2 font-mono text-[11px]">
                    {pg.events.length === 0 ? (
                      <div className="text-slate-400">No detections on this sheet (clean empty sheet).</div>
                    ) : (
                      pg.events.map((ev, i) => (
                        <div key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 py-1 last:border-none">
                          <span className="font-semibold text-slate-800">{ev.rawText}</span>
                          <span
                            className={
                              ev.action === 'snapped'
                                ? 'text-emerald-700'
                                : ev.action === 'kept_unsnapped'
                                  ? 'text-slate-500'
                                  : 'text-rose-600'
                            }
                          >
                            {ev.action}
                            {ev.driftNorm != null ? ` (drift ${ev.driftNorm} -> "${ev.matchedPdfText}")` : ''}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Interactive Step-by-Step Guided Demo */}
      <GuidedDemoTour
        open={demoOpen}
        stepIndex={demoStep}
        progress={{
          hasDrawing: Boolean(drawing),
          drawingName: selectedLocalFile || drawing?.fileName || '',
          isBusy: Boolean(busyMsg) || pfmeaAiBusy,
          busyMsg: busyMsg || (pfmeaAiBusy ? 'Generating PFMEA with AI…' : null),
          balloonCount: numberedBalloonCount,
          pfdStepCount: processSteps.length,
          mappedBalloonCount: balloons.filter((b) => !b.isVisual && Boolean(b.operationNo)).length,
          pfmeaCount: pfmeaRows.length,
          controlPlanCount: controlPlanRows.length,
          ...demoEvents,
        }}
        onStepChange={setDemoStep}
        onClose={closeDemoTour}
        onPrepareStep={handlePrepareDemoStep}
      />
    </div>
  );
}
