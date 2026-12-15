import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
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
import { renderDrawingFile, buildHybridCrops, rotateRenderedDrawing } from './lib/pdfRenderer';
import {
  extractCombinedDrawing,
  extractDimensionsFromTile,
  fetchPlantKnowledgeBase,
  generatePfmeaWithAI,
  saveDrawingToSupabase,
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
  renderBalloonedCanvasToDataUrl,
} from './lib/balloonPlacer';
import { exportDimensionalResultExcel, exportProcessFlowExcel } from './lib/excelExporter';
import { BalloonCanvas } from './components/BalloonCanvas';
import { DimensionalTable } from './components/DimensionalTable';
import { ProcessFlowPanel } from './components/ProcessFlowPanel';
import { KnowledgeBasePanel } from './components/KnowledgeBasePanel';
import { ComparePanel } from './components/ComparePanel';
import { PfmeaControlPlanPanel } from './components/PfmeaControlPlanPanel';
import { PpapPackagePanel } from './components/PpapPackagePanel';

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
  const [header, setHeader] = useState<DrawingHeader>(initialSession?.header || DEFAULT_HEADER);
  const [balloons, setBalloons] = useState<BalloonItem[]>(() =>
    initialSession?.balloons?.length ? initialSession.balloons : createDefaultVisualRows()
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [analysisMode, setAnalysisMode] = useState<'single' | 'deep'>(
    initialSession?.analysisMode || 'single'
  );
  const [applyGeneralTol, setApplyGeneralTol] = useState(
    initialSession?.applyGeneralTol !== undefined ? Boolean(initialSession.applyGeneralTol) : true
  );

  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(initialSession?.savedId || null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'drawing' | 'pfd' | 'pfmea_cp' | 'package' | 'kb' | 'compare'>('drawing');
  const [workHistory, setWorkHistory] = useState<WorkHistoryItem[]>(() => loadWorkHistory());
  const [historyOpen, setHistoryOpen] = useState(false);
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

  async function refreshKnowledgeBase() {
    try {
      const kb = await fetchPlantKnowledgeBase();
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
    refreshKnowledgeBase();
  }, []);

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
    fetch('/api/local-drawings')
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then(async (d) => {
        const files: string[] = d.files || [];
        setLocalFiles(files);
        // Restore rendered drawing canvas if the saved local file exists
        if (initialSession?.selectedLocalFile && files.includes(initialSession.selectedLocalFile)) {
          try {
            const res = await fetch(
              `/api/local-drawings?file=${encodeURIComponent(initialSession.selectedLocalFile)}`
            );
            if (res.ok) {
              const blob = await res.blob();
              const rendered = await renderDrawingFile(blob, initialSession.selectedLocalFile);
              setDrawing(rendered);
            }
          } catch {
            // ignore restore error
          }
        }
      })
      .catch(() => {});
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
      setDrawing(rendered);
      setSavedId(null);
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
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedLocalFile('');
    await loadFileObject(file, file.name);
    e.target.value = '';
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

  async function runAutoBalloon() {
    if (!drawing) return;
    setErrorMsg(null);
    setBusyMsg('Layer 1: Preparing high-res drawing image…');

    try {
      const { fullOverviewDataUrl, tiles } = buildHybridCrops(drawing.canvas);

      // Step 1: Single combined Replicate call (Title Block + Full Sheet Dimensions)
      setBusyMsg('Layer 2: Analyzing drawing (1 API call via Replicate Gemini 3 Pro)…');
      const combined = await extractCombinedDrawing(fullOverviewDataUrl);

      const mergedHeader: DrawingHeader = {
        ...header,
        ...combined.header,
      };
      setHeader(mergedHeader);

      let allDetections: RawVisionDimension[] = [...combined.dimensions];

      // Optional Step 2: Deep mode runs 2x2 tiles SEQUENTIALLY (1 by 1) so Replicate never throttles
      if (analysisMode === 'deep') {
        for (let i = 0; i < tiles.length; i++) {
          const t = tiles[i];
          setBusyMsg(`Deep Scan: Analyzing quadrant ${i + 1}/${tiles.length} (${t.id})…`);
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
            // Keep already-extracted dimensions instead of failing the entire run
            console.warn(`Tile ${t.id} skipped:`, tileErr);
          }
        }
      }

      setBusyMsg('Layer 3: Deduplicating, Computing Tolerances & Solving Whitespace Balloons…');

      const cleanDims = filterAndDeduplicateDimensions(allDetections);
      const genTolDist = mergedHeader.generalTolDistance ?? null;
      const genTolAng = mergedHeader.generalTolAngle ?? null;

      const numberedItems: BalloonItem[] = cleanDims.map((d, idx) => {
        const parsed = parseToleranceAndLimits(d, genTolDist, genTolAng, applyGeneralTol);
        const gage = recommendGageAndLC(
          d.featureType,
          parsed.tolSpan,
          parsed.parameter,
          d.rawText,
          parsed.nomNum,
          d.threadType || ''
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
          isReference: Boolean(d.isReference),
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
          obs: ['', '', '', '', ''],
          remarks: [
            d.isReference ? 'As Forged (Ref)' : '',
            needsVerify && verifyNote ? verifyNote : '',
            gdtInfo,
          ]
            .filter(Boolean)
            .join(' | '),
        };
      });

      const placedItems = computeCollisionFreeBalloonPositions(drawing.canvas, numberedItems);
      const nextBalloons = [...createDefaultVisualRows(), ...placedItems];
      setBalloons(nextBalloons);
      // Reset downstream PFMEA & Control Plan whenever a fresh Auto-Balloon runs
      setPfmeaRows([]);
      setControlPlanRows(
        processSteps.length > 0
          ? generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, mergedHeader)
          : []
      );
      showToast(`Auto-ballooned ${placedItems.length} dimensions!`);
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
    setBalloons((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  function handleMoveBalloon(id: string, xNorm: number, yNorm: number) {
    setBalloons((prev) =>
      prev.map((b) => (b.id === id ? { ...b, balloonX: xNorm, balloonY: yNorm } : b))
    );
  }

  function handleDeleteBalloon(id: string) {
    setBalloons((prev) => renumberBalloons(prev.filter((b) => b.id !== id)));
    if (selectedId === id) setSelectedId(null);
  }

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
      obs: ['', '', '', '', ''],
      remarks: '',
    };
    setBalloons((prev) => renumberBalloons([...prev, newItem]));
    setSelectedId(newItem.id);
  }

  function handleRotateDrawing(angleDeg: 90 | -90 | 180) {
    if (!drawing) return;
    const rotated = rotateRenderedDrawing(drawing, angleDeg);
    setDrawing(rotated);

    const rotatePoint = (x: number, y: number): [number, number] => {
      if (angleDeg === 90) return [1000 - y, x];
      if (angleDeg === -90) return [y, 1000 - x];
      return [1000 - x, 1000 - y];
    };

    setBalloons((prev) =>
      prev.map((b) => {
        if (b.isVisual) return b;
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
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header)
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
    setBalloons((prev) => {
      const visuals = prev.filter((b) => b.isVisual);
      const dims = prev.filter((b) => !b.isVisual);
      return renumberBalloons(isVisual ? [...visuals, newItem, ...dims] : [...visuals, ...dims, newItem]);
    });
    setSelectedId(newItem.id);
  }

  function handleChangeProcessSteps(nextSteps: ProcessFlowStep[]) {
    setProcessSteps(nextSteps);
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
        ? generateControlPlanFromKnowledgeBase(nextSteps, syncedBalloons, toolingLibrary, header)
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
    if (processSteps.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header)
      );
    }
  }

  function handleBulkAssignOps(mappings: BalloonOpMappingResult[]) {
    const mapByNo = new Map(mappings.map((m) => [String(m.balloonNo), m]));
    const anchors = deterministicPfdAnchors(processSteps, balloons);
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

    const nextBalloons = balloons.map((b) => {
      if (b.isVisual) return b;
      const m = mapByNo.get(String(b.balloonNo));
      const anchored = anchors.get(String(b.balloonNo));
      if (!m && !anchored) return b;

      const opNo = anchored?.operationNo || m?.operationNo || b.operationNo;
      const opName = anchored?.operationName || m?.operationName || b.operationName;

      let nextFeatureType = b.featureType;
      if (m?.refinedFeatureType && validTypes.has(m.refinedFeatureType)) {
        // Prevent No-Ø linear dims from ever being turned into diameters
        const hasDiaSym = /[ØøΦφ]|\b(dia|hole|bore)\b/i.test(`${b.rawText || ''} ${b.specification}`);
        if (
          (m.refinedFeatureType !== 'inner_diameter' && m.refinedFeatureType !== 'outer_diameter') ||
          hasDiaSym
        ) {
          nextFeatureType = m.refinedFeatureType as BalloonItem['featureType'];
        }
      }

      const nextParam = m?.refinedParameter?.trim() || b.parameter;
      const nextIsRef = typeof m?.isAsForged === 'boolean' ? m.isAsForged : b.isReference;

      // Dynamically sync general-tolerance specification & Min/Max whenever Vision flips isReference
      // (e.g. machined parenthesized "(260)" -> isReference=false gets ±genTol; raw forging "163" -> isReference=true strips ±genTol)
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
          header.generalTolDistance ?? null,
          header.generalTolAngle ?? null,
          applyGeneralTol
        );
        nextSpec = reparsed.specification;
        nextMin = reparsed.minVal;
        nextMax = reparsed.maxVal;
      }

      // Re-evaluate Measuring Method & LC whenever Vision upgraded generic "Length" -> "Center Distance" or "Depth"
      let nextMethod = b.measuringMethod;
      let nextLc = b.leastCount;
      if (nextFeatureType !== b.featureType || nextParam !== b.parameter || nextMin !== b.minVal) {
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
          threadType
        );
        nextMethod = gage.measuringMethod;
        nextLc = gage.leastCount;
      }

      const nextRemarks = nextIsRef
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

    setBalloons(nextBalloons);
    if (processSteps.length > 0) {
      setControlPlanRows(
        generateControlPlanFromKnowledgeBase(processSteps, nextBalloons, toolingLibrary, header)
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
    return true;
  }

  function handleStartNewWork() {
    const archived = archiveCurrentWorkToHistory();
    setDrawing(null);
    setSelectedLocalFile('');
    setHeader({ ...DEFAULT_HEADER, inspectionDate: todayDDMMYYYY() });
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

    // 3. Re-render local PDF drawing if it came from DesignDrawing/
    if (item.selectedLocalFile) {
      setBusyMsg(`Restoring drawing ${item.selectedLocalFile}…`);
      try {
        const res = await fetch(`/api/local-drawings?file=${encodeURIComponent(item.selectedLocalFile)}`);
        if (res.ok) {
          const blob = await res.blob();
          const rendered = await renderDrawingFile(blob, item.selectedLocalFile);
          setDrawing(rendered);
        }
      } catch {
        // non-fatal
      } finally {
        setBusyMsg(null);
      }
    }
    showToast(`Loaded "${item.label}" from History (previous work saved to History)`);
  }

  function handleDeleteHistoryItem(historyId: string) {
    setWorkHistory((prev) => prev.filter((h) => h.historyId !== historyId));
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
    const url = renderBalloonedCanvasToDataUrl(drawing.canvas, balloons);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Ballooned_${(header.partNo || drawing.fileName).replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    a.click();
  }

  function handleExportPdf() {
    if (!drawing) return;
    exportBalloonedPdf(
      drawing.canvas,
      balloons,
      `Ballooned_${(header.partNo || drawing.fileName).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
    );
  }

  const [pfmeaAiBusy, setPfmeaAiBusy] = useState(false);

  async function handleRunAiPfmea() {
    if (processSteps.length === 0) {
      setErrorMsg('Load a Process Flow in Step 2 first.');
      return;
    }
    setPfmeaAiBusy(true);
    setBusyMsg('Tailoring PFMEA with Gemini 3 Pro (safe to switch tabs)…');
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
            generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header)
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
        generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header)
      );
    }
    setPackaging(createDefaultPackaging(header, balloons));
    setSpc((prev) => ({
      ...createDefaultSpcConfig(balloons),
      readings: prev.readings,
    }));
    setMsaStudies(createDefaultMsaConfigs(balloons, instruments, plantSettings, header.generalTolDistance));
    showToast('Synced PFMEA, Control Plan, Packaging, SPC & MSA from current Drawing + PFD!');
  }

  async function handleExportExcel(forceComplete = false) {
    const pngUrl = drawing ? renderBalloonedCanvasToDataUrl(drawing.canvas, balloons) : null;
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
        ? generateControlPlanFromKnowledgeBase(processSteps, balloons, toolingLibrary, header)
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

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      {/* Top Action Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-sm font-black text-white">
            PP
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">
              AI PPAP Auto-Ballooning &amp; Dimensional Result
            </h1>
            <p className="text-[11px] text-slate-500">
              WM Industries · Hybrid Vision + Whitespace Solver · Supabase Edge + Replicate
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Local DesignDrawing/ Quick-Picker */}
          {localFiles.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
              <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={selectedLocalFile}
                onChange={(e) => handleLoadLocalFile(e.target.value)}
                className="max-w-52 bg-transparent text-xs font-medium text-slate-700 focus:outline-none"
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

          {/* Upload PDF / PNG */}
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" />
            Upload PDF / PNG
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          {/* Mode Toggle */}
          <select
            value={analysisMode}
            onChange={(e) => setAnalysisMode(e.target.value as 'single' | 'deep')}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            title="Single Pass uses 1 API call (~$0.02); Deep Scan adds 4 sequential zoomed quadrants"
          >
            <option value="single">Single Pass (1 API Call)</option>
            <option value="deep">Deep Scan (5 Sequential Calls)</option>
          </select>

          {/* Auto-Balloon CTA */}
          <button
            type="button"
            disabled={!drawing || Boolean(busyMsg)}
            onClick={runAutoBalloon}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyMsg ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Auto-Balloon AI
          </button>

          <div className="h-5 w-px bg-slate-200" />

          {/* New Work, History, Save & Exports */}
          <button
            type="button"
            onClick={handleStartNewWork}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            title="Archive current work to History and start a fresh PPAP"
          >
            <FilePlus2 className="h-3.5 w-3.5 text-blue-600" />
            New Work
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            title="View and restore saved work history"
          >
            <History className="h-3.5 w-3.5 text-slate-600" />
            History ({workHistory.length})
          </button>
          <button
            type="button"
            disabled={Boolean(busyMsg)}
            onClick={handleSaveToSupabase}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </button>
          <button
            type="button"
            disabled={!drawing}
            onClick={handleExportPng}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            PNG
          </button>
          <button
            type="button"
            disabled={!drawing}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => handleExportExcel(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Excel (.xlsx)
          </button>
        </div>
      </header>

      {/* Metadata Bar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs">
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-500">Part No:</span>
          <input
            value={header.partNo}
            onChange={(e) => setHeader((h) => ({ ...h, partNo: e.target.value }))}
            placeholder="84101158"
            className="w-28 rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-500">Part Name:</span>
          <input
            value={header.partName}
            onChange={(e) => setHeader((h) => ({ ...h, partName: e.target.value }))}
            placeholder="BASE EYE Ø155 x 240 x Ø65 (MC)"
            className="w-60 rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-500">Model/Cast No:</span>
          <input
            value={header.modelNo}
            onChange={(e) => setHeader((h) => ({ ...h, modelNo: e.target.value }))}
            placeholder="14101158"
            className="w-24 rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-500">Rev:</span>
          <input
            value={header.drawingRev}
            onChange={(e) => setHeader((h) => ({ ...h, drawingRev: e.target.value }))}
            className="w-12 rounded border border-slate-200 bg-white px-2 py-0.5 text-center font-mono text-slate-800"
          />
        </label>
        <label className="flex items-center gap-1.5 text-slate-600">
          <input
            type="checkbox"
            checked={applyGeneralTol}
            onChange={(e) => handleToggleGeneralTol(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>
            {header.generalTolDistance != null
              ? `Apply General Tol (±${header.generalTolDistance})`
              : 'General Tol (Unreadable — Verify!)'}
          </span>
        </label>

        {busyMsg && (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-blue-100 px-3 py-0.5 text-xs font-semibold text-blue-800">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {busyMsg}
          </span>
        )}
        {toastMsg && !busyMsg && (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toastMsg}
          </span>
        )}
        {errorMsg && (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-3 py-0.5 text-xs font-semibold text-rose-800">
            <AlertCircle className="h-3.5 w-3.5" />
            {errorMsg}
          </span>
        )}
      </div>

      {/* Guided PPAP Workflow Step Bar */}
      <nav
        aria-label="PPAP Workflow Steps"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-1.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('drawing')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'drawing'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>1. Drawing &amp; Balloons</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                activeTab === 'drawing' ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {balloons.filter((b) => !b.isVisual).length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pfd')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'pfd'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>2. Process Flow &amp; Op Mapping</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                activeTab === 'pfd' ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {processSteps.length} ops
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pfmea_cp')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'pfmea_cp'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>3. PFMEA &amp; Control Plan</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                activeTab === 'pfmea_cp' ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {pfmeaRows.length}/{controlPlanRows.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('package')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'package'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <FileCheck2 className="h-3.5 w-3.5" />
            <span>4. Complete PPAP (PSW / SPC / MSA)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('kb')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'kb'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>5. Knowledge Base</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                activeTab === 'kb' ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {instruments.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'compare'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" />
            <span>6. Compare</span>
          </button>
        </div>
      </nav>

      {/* Main Workspace */}
      {activeTab === 'drawing' && (
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
          <section className="min-h-0 lg:col-span-6">
            <BalloonCanvas
              drawing={drawing}
              balloons={balloons}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onMoveBalloon={handleMoveBalloon}
              onAddBalloonAt={handleAddBalloonAt}
              onRotateDrawing={handleRotateDrawing}
            />
          </section>
          <section className="min-h-0 lg:col-span-6">
            <DimensionalTable
              balloons={balloons}
              selectedId={selectedId}
              onSelect={setSelectedId}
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
            fmeaLibrary={fmeaLibrary}
            toolingLibrary={toolingLibrary}
            pfmeaRows={pfmeaRows}
            controlPlanRows={controlPlanRows}
            aiBusy={pfmeaAiBusy}
            onChangePfmea={setPfmeaRows}
            onChangeControlPlan={setControlPlanRows}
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
            settings={plantSettings}
            instruments={instruments}
            fmeaLibrary={fmeaLibrary}
            toolingLibrary={toolingLibrary}
            onRefresh={refreshKnowledgeBase}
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
    </div>
  );
}
