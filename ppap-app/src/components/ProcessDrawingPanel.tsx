import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Sparkles,
  Loader2,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ZoomIn,
  X,
  Plus,
  Trash2,
  Layers,
  CheckSquare,
  Square,
  GitMerge,
  Split,
  History,
  FlaskConical,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import type {
  BalloonItem,
  DrawingHeader,
  PlantSettings,
  ProcessFlowStep,
  RenderedDrawing,
} from '../types';
import { renderDrawingFile } from '../lib/pdfRenderer';
import { parseProcessFlowWithHeaderFromXlsx } from '../lib/excelParser';
import {
  extractProcessFlowAI,
  generateProcessDrawingSheetAI,
  planProcessDrawingsAI,
  type ProcessDrawingVisionPlan,
} from '../lib/supabase';

interface Props {
  activeDrawing: RenderedDrawing | null;
  activeHeader: DrawingHeader;
  activeSteps: ProcessFlowStep[];
  activeBalloons: BalloonItem[];
  plantSettings: PlantSettings | null;
  onToast: (msg: string) => void;
}

type OpCategory = 'incoming' | 'machining' | 'special_process' | 'non_drawing';

interface SheetGroup {
  id: string;
  stepIds: string[];
  selected: boolean;
}

interface ResolvedSheetPlan {
  id: string;
  steps: ProcessFlowStep[];
  primaryStepNo: number;
  opLabel: string;
  operation: string;
  machine: string;
  productChars: string;
  processChars: string;
  controlMethod: string;
  category: OpCategory;
  selected: boolean;
  isCombined: boolean;
}

interface GeneratedSheet {
  groupId: string;
  opLabel: string;
  operation: string;
  machine: string;
  status: 'idle' | 'generating' | 'ready' | 'error';
  imageUrl?: string;
  error?: string;
  customNote?: string;
}

interface ProcessDrawingHistoryItem {
  id: string;
  savedAt: string;
  partNo: string;
  partName: string;
  drawingRev: string;
  material: string;
  weightKg: string;
  docNo: string;
  pfdFileName: string;
  steps: ProcessFlowStep[];
  sheetGroups: SheetGroup[];
  sheets: Record<string, GeneratedSheet>;
}

const HISTORY_KEY = 'wm_ppap_process_drawing_history_v1';
const SAMPLE_DRAWING_URL = './samples/sample_base_eye_84101158.pdf';
const SAMPLE_PFD_URL = './samples/sample_base_eye_84101158_pfd.xlsx';

function loadHistory(): ProcessDrawingHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(items: ProcessDrawingHistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 15)));
  } catch {
    // ignore quota errors
  }
}

function classifyPfdStep(step: ProcessFlowStep): OpCategory {
  const op = step.operation.toLowerCase();
  if (
    op.includes('incoming') ||
    op.includes('inward') ||
    op.includes('raw material') ||
    step.symbol === 'receipt'
  ) {
    return 'incoming';
  }
  if (
    op.includes('storage') ||
    op.includes('store') ||
    op.includes('pack') ||
    op.includes('dispatch') ||
    op.includes('final inspection') ||
    op.includes('final audit') ||
    op.includes('pdi') ||
    op.includes('marking') ||
    op.includes('etch') ||
    op.includes('punch') ||
    op.includes('washing') ||
    op.includes('rust preventive') ||
    op.includes('oiling') ||
    step.symbol === 'store' ||
    step.symbol === 'handling'
  ) {
    return 'non_drawing';
  }
  if (
    op.includes('hardening') ||
    op.includes('induction') ||
    op.includes('heat treat') ||
    op.includes('plating') ||
    op.includes('coating') ||
    op.includes('zinc') ||
    op.includes('shot blast') ||
    step.symbol === 'outsourced' ||
    step.symbol === 'outsourced_inspect'
  ) {
    return 'special_process';
  }
  return 'machining';
}

function shouldDefaultSelect(cat: OpCategory): boolean {
  return cat === 'incoming' || cat === 'machining';
}

function buildInitialGroups(steps: ProcessFlowStep[]): SheetGroup[] {
  return steps.map((s) => {
    const cat = classifyPfdStep(s);
    return {
      id: `grp_${s.id}`,
      stepIds: [s.id],
      selected: shouldDefaultSelect(cat),
    };
  });
}

function canAutoCombine(a: ProcessFlowStep, b: ProcessFlowStep): boolean {
  if (classifyPfdStep(a) !== 'machining' || classifyPfdStep(b) !== 'machining') return false;
  const opA = a.operation.toLowerCase();
  const opB = b.operation.toLowerCase();
  const machA = a.machine.toLowerCase();
  const machB = b.machine.toLowerCase();

  const isRoughThenFinish = opA.includes('rough') && opB.includes('finish');
  if (isRoughThenFinish) {
    const sharedFeature = ['pin', 'bore', 'id', 'od', 'face', 'thread', 'turn'].some(
      (kw) => opA.includes(kw) && opB.includes(kw)
    );
    if (sharedFeature || machA === machB) return true;
  }

  if (
    machA === machB &&
    machA.includes('cnc turning') &&
    ((opA.includes('facing') && opB.includes('rough')) ||
      (opA.includes('rough') && opB.includes('turning')) ||
      (opA.includes('centre') && opB.includes('thread')))
  ) {
    return true;
  }

  return false;
}

function formatOpLabel(steps: ProcessFlowStep[]): string {
  const nums = steps
    .map((s) => String(s.step).padStart(2, '0'))
    .filter((v, i, arr) => arr.indexOf(v) === i);
  if (nums.length <= 1) return `OP${nums[0] || '10'}`;
  return `OP${nums.join('+')}`;
}

function cleanDisplayPartName(raw: string): string {
  let s = raw
    .replace(/\.(pdf|png|jpe?g)$/i, '')
    .replace(/^\d{6,10}\s*[-_–—]\s*/, '')
    .replace(/\s*\bREV[\s._-]*\d+\b.*$/i, '')
    .replace(/\s*\bEDITED\b.*$/i, '')
    .trim();
  if (s.includes('(') && !s.includes(')')) s = `${s})`;
  return s;
}

function resizeDataUrlForUpload(dataUrl: string, maxWidth = 1600): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / (img.width || maxWidth));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(dataUrl);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function fetchImageAsDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export const ProcessDrawingPanel: React.FC<Props> = ({
  activeDrawing,
  activeHeader,
  activeSteps,
  activeBalloons,
  plantSettings,
  onToast,
}) => {
  // Input 1: Engineering Drawing
  const [drawing, setDrawing] = useState<RenderedDrawing | null>(activeDrawing);
  const [drawingLoading, setDrawingLoading] = useState(false);
  const drawingInputRef = useRef<HTMLInputElement | null>(null);

  // Input 2: Process Flow Diagram steps & sheet groups
  const [pfdFileName, setPfdFileName] = useState<string>(
    activeSteps.length > 0 ? 'Loaded from Active Process Flow' : ''
  );
  const [steps, setSteps] = useState<ProcessFlowStep[]>(activeSteps);
  const [sheetGroups, setSheetGroups] = useState<SheetGroup[]>(() =>
    buildInitialGroups(activeSteps)
  );
  const [pfdLoading, setPfdLoading] = useState(false);
  const pfdInputRef = useRef<HTMLInputElement | null>(null);

  // Title Block Metadata
  const [partNo, setPartNo] = useState(activeHeader.partNo || '');
  const [partName, setPartName] = useState(activeHeader.partName || '');
  const [drawingRev, setDrawingRev] = useState(activeHeader.drawingRev || '00');
  const [material, setMaterial] = useState(activeHeader.material || '');
  const [weightKg, setWeightKg] = useState(activeHeader.weightKg || '');
  const [customerName, setCustomerName] = useState(
    activeHeader.customerName || plantSettings?.default_customer || 'Hidromas'
  );
  const [docNo, setDocNo] = useState('WMI/PCP');
  const [preparedBy, setPreparedBy] = useState(plantSettings?.prepared_by || 'Mr. Rakesh');
  const [approvedBy, setApprovedBy] = useState(plantSettings?.approved_by || 'Mr. Vinayak Aute');
  const [resolution, setResolution] = useState<'2K' | '4K'>('2K');

  // Mobile-friendly collapsible Title Block (expanded on desktop, collapsed on small phones)
  const [titleBlockOpen, setTitleBlockOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  // Generated Sheets State (keyed by SheetGroup.id)
  const [sheets, setSheets] = useState<Record<string, GeneratedSheet>>({});
  const [visionPlan, setVisionPlan] = useState<ProcessDrawingVisionPlan | null>(null);
  const [plannerWarning, setPlannerWarning] = useState<string | null>(null);
  const [planningStage, setPlanningStage] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [zoomSheet, setZoomSheet] = useState<GeneratedSheet | null>(null);
  const [regenNotes, setRegenNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  // History State
  const [history, setHistory] = useState<ProcessDrawingHistoryItem[]>(loadHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const autoSampleAttemptedRef = useRef(false);

  const stepById = useMemo(() => {
    const map = new Map<string, ProcessFlowStep>();
    for (const s of steps) map.set(s.id, s);
    return map;
  }, [steps]);

  const resolvedPlans: ResolvedSheetPlan[] = useMemo(() => {
    return sheetGroups
      .map((grp) => {
        const grpSteps = grp.stepIds
          .map((id) => stepById.get(id))
          .filter((s): s is ProcessFlowStep => Boolean(s))
          .sort((a, b) => a.step - b.step);
        if (grpSteps.length === 0) return null;

        const isCombined = grpSteps.length > 1;
        const opLabel = formatOpLabel(grpSteps);
        const operation = grpSteps.map((s) => s.operation).join(' + ');
        const machines = Array.from(new Set(grpSteps.map((s) => s.machine).filter(Boolean)));
        const machine = machines.join(' / ') || 'CNC / Machining';
        const productChars = isCombined
          ? grpSteps
              .map((s) => `OP${s.step}: ${s.productChars || 'As per drawing'}`)
              .join(' | ')
          : grpSteps[0].productChars || '';
        const processChars = isCombined
          ? grpSteps
              .map((s) => (s.processChars ? `OP${s.step}: ${s.processChars}` : ''))
              .filter(Boolean)
              .join(' | ')
          : grpSteps[0].processChars || '';
        const controlMethod = isCombined
          ? Array.from(new Set(grpSteps.map((s) => s.controlMethod).filter(Boolean))).join(' | ')
          : grpSteps[0].controlMethod || '';

        const primaryCat = grpSteps.some((s) => classifyPfdStep(s) === 'machining')
          ? 'machining'
          : classifyPfdStep(grpSteps[0]);

        return {
          id: grp.id,
          steps: grpSteps,
          primaryStepNo: grpSteps[0].step,
          opLabel,
          operation,
          machine,
          productChars,
          processChars,
          controlMethod,
          category: primaryCat,
          selected: grp.selected,
          isCombined,
        };
      })
      .filter((p): p is ResolvedSheetPlan => Boolean(p))
      .sort((a, b) => a.primaryStepNo - b.primaryStepNo);
  }, [sheetGroups, stepById]);

  const selectedPlans = useMemo(
    () => resolvedPlans.filter((p) => p.selected),
    [resolvedPlans]
  );

  const skippedCount = useMemo(
    () => resolvedPlans.filter((p) => !p.selected).length,
    [resolvedPlans]
  );

  const combinedSavedCount = useMemo(
    () => selectedPlans.reduce((acc, p) => acc + Math.max(0, p.steps.length - 1), 0),
    [selectedPlans]
  );

  const readySheets = useMemo(
    () =>
      selectedPlans
        .map((p) => sheets[p.id])
        .filter((sh): sh is GeneratedSheet => Boolean(sh && sh.status === 'ready' && sh.imageUrl)),
    [selectedPlans, sheets]
  );

  // Load Built-in Sample (Base Eye 155 — 84101158)
  const loadSamplePackage = useCallback(
    async (silent = false) => {
      setSampleLoading(true);
      setError(null);
      try {
        const [pdfResp, pfdResp] = await Promise.all([
          fetch(SAMPLE_DRAWING_URL),
          fetch(SAMPLE_PFD_URL),
        ]);
        if (!pdfResp.ok || !pfdResp.ok) {
          throw new Error('Sample files not found in /samples/.');
        }
        const [pdfBlob, pfdBuf] = await Promise.all([pdfResp.blob(), pfdResp.arrayBuffer()]);
        const pdfFile = new File([pdfBlob], '84101158-BASE EYE Ø155 x 240 x Ø65 (MC).pdf', {
          type: 'application/pdf',
        });

        const [rendered, parsedPfd] = await Promise.all([
          renderDrawingFile(pdfFile, pdfFile.name),
          parseProcessFlowWithHeaderFromXlsx(pfdBuf),
        ]);

        setDrawing(rendered);
        setSteps(parsedPfd.steps);
        setSheetGroups(buildInitialGroups(parsedPfd.steps));
        setPfdFileName('Sample: Base Eye 155 PFD (WMI/PFD/BE155)');
        setPartNo(parsedPfd.header.partNo || '84101158');
        setPartName(parsedPfd.header.partName || 'Base Eye 155X240X65 (MC)');
        setDrawingRev(parsedPfd.header.drawingRev || '00');
        setMaterial('SAE 1030/1035');
        setWeightKg('8.51');
        setDocNo(parsedPfd.header.docNo || 'WMI/PFD/BE155');
        if (parsedPfd.header.preparedBy) setPreparedBy(parsedPfd.header.preparedBy);
        if (parsedPfd.header.approvedBy) setApprovedBy(parsedPfd.header.approvedBy);
        setVisionPlan(null);
        setSheets({});
        if (!silent) {
          onToast('Loaded Sample: Base Eye 155 (84101158) 2D Drawing + PFD (3 sheets ready)');
        }
      } catch (err: any) {
        if (!silent) {
          setError(err?.message || 'Could not load sample package.');
        }
      } finally {
        setSampleLoading(false);
      }
    },
    [onToast]
  );

  // Auto-load built-in sample if user opens the tab with no drawing & no PFD loaded
  useEffect(() => {
    if (autoSampleAttemptedRef.current) return;
    if (!drawing && steps.length === 0) {
      autoSampleAttemptedRef.current = true;
      void loadSamplePackage(true);
    }
  }, [drawing, steps.length, loadSamplePackage]);

  const recordHistorySnapshot = useCallback(
    (
      nextSheets: Record<string, GeneratedSheet>,
      meta: {
        partNo: string;
        partName: string;
        drawingRev: string;
        material: string;
        weightKg: string;
        docNo: string;
      }
    ) => {
      const readyCount = Object.values(nextSheets).filter(
        (s) => s.status === 'ready' && s.imageUrl
      ).length;
      if (readyCount === 0) return;

      const entry: ProcessDrawingHistoryItem = {
        id: `pdh_${Date.now()}`,
        savedAt: new Date().toLocaleString(),
        partNo: meta.partNo || 'PART',
        partName: meta.partName || 'Process Drawing Package',
        drawingRev: meta.drawingRev || '00',
        material: meta.material || '',
        weightKg: meta.weightKg || '',
        docNo: meta.docNo || 'WMI/PCP',
        pfdFileName,
        steps,
        sheetGroups,
        sheets: nextSheets,
      };
      setHistory((prev) => {
        const updated = [entry, ...prev].slice(0, 15);
        saveHistory(updated);
        return updated;
      });
    },
    [pfdFileName, steps, sheetGroups]
  );

  function restoreHistoryItem(item: ProcessDrawingHistoryItem) {
    setPartNo(item.partNo);
    setPartName(item.partName);
    setDrawingRev(item.drawingRev);
    setMaterial(item.material);
    setWeightKg(item.weightKg);
    setDocNo(item.docNo);
    setPfdFileName(item.pfdFileName || 'Restored from History');
    setSteps(item.steps);
    setSheetGroups(item.sheetGroups);
    setSheets(item.sheets);
    setHistoryOpen(false);
    onToast(`Restored ${item.partNo} (${Object.keys(item.sheets).length} sheets) from History`);
  }

  function deleteHistoryItem(id: string) {
    setHistory((prev) => {
      const updated = prev.filter((x) => x.id !== id);
      saveHistory(updated);
      return updated;
    });
  }

  async function handleDrawingUpload(file: File) {
    setError(null);
    setDrawingLoading(true);
    try {
      const rendered = await renderDrawingFile(file, file.name);
      setDrawing(rendered);
      setVisionPlan(null);
      const partNoMatch = file.name.match(/^(\d{6,10})/);
      if (partNoMatch) setPartNo(partNoMatch[1]);
      setPartName(cleanDisplayPartName(file.name));
      onToast(`Loaded drawing: ${file.name}`);
    } catch (err: any) {
      setError(err?.message || 'Could not render engineering drawing.');
    } finally {
      setDrawingLoading(false);
    }
  }

  async function handlePfdUpload(file: File) {
    setError(null);
    setPfdLoading(true);
    try {
      const lower = file.name.toLowerCase();
      let parsed: ProcessFlowStep[] = [];
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const res = await parseProcessFlowWithHeaderFromXlsx(buf);
        parsed = res.steps;
        if (res.header.partNo) setPartNo(res.header.partNo);
        if (res.header.partName) setPartName(res.header.partName);
        if (res.header.drawingRev) setDrawingRev(res.header.drawingRev);
        if (res.header.docNo) setDocNo(res.header.docNo);
        if (res.header.preparedBy) setPreparedBy(res.header.preparedBy);
        if (res.header.approvedBy) setApprovedBy(res.header.approvedBy);
      } else {
        const rendered = await renderDrawingFile(file, file.name);
        parsed = await extractProcessFlowAI({ imageDataUrl: rendered.dataUrl });
      }

      if (parsed.length === 0) {
        setError('No process flow operations were found in the uploaded file.');
        return;
      }

      setSteps(parsed);
      setPfdFileName(file.name);
      const initialGroups = buildInitialGroups(parsed);
      setSheetGroups(initialGroups);
      setVisionPlan(null);
      setSheets({});

      const selectedCount = initialGroups.filter((g) => g.selected).length;
      const autoSkipped = initialGroups.length - selectedCount;
      onToast(
        `Extracted ${parsed.length} ops → ${selectedCount} drawing sheet(s) selected (${autoSkipped} skipped)`
      );
    } catch (err: any) {
      setError(err?.message || 'Could not parse Process Flow Diagram.');
    } finally {
      setPfdLoading(false);
    }
  }

  function toggleGroupSelect(groupId: string) {
    setSheetGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, selected: !g.selected } : g))
    );
  }

  function handleCombineWithPrevious(groupId: string) {
    const orderedIds = resolvedPlans.map((p) => p.id);
    const idx = orderedIds.indexOf(groupId);
    if (idx <= 0) return;
    const prevId = orderedIds[idx - 1];

    setSheetGroups((prev) => {
      const target = prev.find((g) => g.id === groupId);
      const above = prev.find((g) => g.id === prevId);
      if (!target || !above) return prev;
      const merged: SheetGroup = {
        id: above.id,
        stepIds: [...above.stepIds, ...target.stepIds],
        selected: above.selected || target.selected,
      };
      return prev
        .filter((g) => g.id !== groupId)
        .map((g) => (g.id === prevId ? merged : g));
    });
    setVisionPlan(null);
    onToast('Combined operations into 1 Process Drawing sheet');
  }

  function handleSplitGroup(groupId: string) {
    setSheetGroups((prev) => {
      const target = prev.find((g) => g.id === groupId);
      if (!target || target.stepIds.length <= 1) return prev;
      const splitItems: SheetGroup[] = target.stepIds.map((sid) => {
        const st = stepById.get(sid);
        return {
          id: `grp_${sid}`,
          stepIds: [sid],
          selected: st ? shouldDefaultSelect(classifyPfdStep(st)) : true,
        };
      });
      return prev.flatMap((g) => (g.id === groupId ? splitItems : [g]));
    });
    setVisionPlan(null);
    onToast('Split combined operations back into separate sheets');
  }

  function handleAutoCombineSameSetup() {
    if (resolvedPlans.length < 2) return;
    const nextGroups: SheetGroup[] = [];
    let mergeCount = 0;

    for (const plan of resolvedPlans) {
      const prev = nextGroups[nextGroups.length - 1];
      if (prev && prev.selected && plan.selected) {
        const lastPrevStep = stepById.get(prev.stepIds[prev.stepIds.length - 1]);
        const firstCurrStep = plan.steps[0];
        if (lastPrevStep && firstCurrStep && canAutoCombine(lastPrevStep, firstCurrStep)) {
          prev.stepIds = [...prev.stepIds, ...plan.steps.map((s) => s.id)];
          mergeCount++;
          continue;
        }
      }
      nextGroups.push({
        id: plan.id,
        stepIds: plan.steps.map((s) => s.id),
        selected: plan.selected,
      });
    }

    if (mergeCount === 0) {
      onToast(
        'No automatic Rough+Finish same-machine pairs found. Use "Combine ↑" on any row to merge manually.'
      );
      return;
    }

    setSheetGroups(nextGroups);
    setVisionPlan(null);
    const totalSel = nextGroups.filter((g) => g.selected).length;
    onToast(`Auto-combined ${mergeCount} same-setup operation(s) → now ${totalSel} sheet(s) total!`);
  }

  function addCustomStep() {
    const nextStep = steps.length > 0 ? Math.max(...steps.map((s) => s.step)) + 10 : 10;
    const newStep: ProcessFlowStep = {
      id: crypto.randomUUID(),
      step: nextStep,
      symbol: 'manufacture_inspect',
      operation: 'CNC Machining Operation',
      machine: 'CNC / HMC',
      productChars: 'Key dimensions as per drawing',
      processChars: 'Spindle speed, feed rate, tool life',
      controlMethod: 'First-Piece Setup Inspection & In-Process Check',
    };
    setSteps((prev) => [...prev, newStep]);
    setSheetGroups((prev) => [
      ...prev,
      { id: `grp_${newStep.id}`, stepIds: [newStep.id], selected: true },
    ]);
  }

  function removeGroup(groupId: string) {
    const target = sheetGroups.find((g) => g.id === groupId);
    if (!target) return;
    const removeIds = new Set(target.stepIds);
    setSteps((prev) => prev.filter((s) => !removeIds.has(s.id)));
    setSheetGroups((prev) => prev.filter((g) => g.id !== groupId));
  }

  async function generateSingleSheet(
    plan: ResolvedSheetPlan,
    sheetIndex: number,
    totalSheets: number,
    preparedDrawingDataUrl: string,
    extraNote = '',
    activeVisionPlan?: ProcessDrawingVisionPlan | null,
    headerOverride?: {
      partNo?: string;
      partName?: string;
      drawingRev?: string;
      material?: string;
      weightKg?: string;
    }
  ): Promise<GeneratedSheet> {
    const pendingSheet: GeneratedSheet = {
      groupId: plan.id,
      opLabel: plan.opLabel,
      operation: plan.operation,
      machine: plan.machine,
      status: 'generating',
      imageUrl: sheets[plan.id]?.imageUrl,
      customNote: extraNote,
    };
    setSheets((prev) => ({ ...prev, [plan.id]: pendingSheet }));

    try {
      const vp = activeVisionPlan ?? visionPlan;
      const plannedOp = vp?.operations?.find((o) => o.id === plan.id);
      const stepNumSet = new Set(plan.steps.map((s) => String(s.step)));
      const balloonSpecs = activeBalloons
        .filter((b) => stepNumSet.has(String(b.operationNo || '').replace(/\D/g, '')))
        .map((b) => ({
          balloonNo: b.balloonNo,
          parameter: b.parameter,
          specification: b.specification,
          measuringMethod: b.measuringMethod,
        }));

      const mappedSpecs =
        plannedOp?.controlRows && plannedOp.controlRows.length > 0
          ? plannedOp.controlRows
          : balloonSpecs;

      const combinedNote = plan.isCombined
        ? `COMBINED OPERATION SHEET covering ${plan.steps
            .map((s) => `OP${s.step} (${s.operation})`)
            .join(' and ')} in one single setup. Show all relevant 2D dimensions for both operations on this single A3 sheet.`
        : '';

      const imageUrl = await generateProcessDrawingSheetAI({
        drawingImageDataUrl: preparedDrawingDataUrl,
        partHeader: {
          partNo: headerOverride?.partNo || partNo,
          partName: headerOverride?.partName || partName,
          drawingRev: headerOverride?.drawingRev || drawingRev,
          material: headerOverride?.material || material,
          weightKg: headerOverride?.weightKg || weightKg,
          customerName,
          supplierName: plantSettings?.supplier_name || 'WM INDUSTRIES',
          preparedBy,
          approvedBy,
          docNo,
        },
        operation: {
          step: plan.primaryStepNo,
          opLabel: plan.opLabel,
          operation: plan.operation,
          machine: plan.machine,
          productChars: plan.productChars,
          processChars: plan.processChars,
          controlMethod: plan.controlMethod,
          sheetIndex,
          totalSheets,
        },
        mappedSpecs,
        engineeringContext: {
          partGeometrySummary: vp?.partGeometrySummary,
          viewsToDraw: plannedOp?.viewsToDraw,
          fixtureSetup: plannedOp?.fixtureSetup,
          excludeFeatures: plannedOp?.excludeFeatures,
        },
        extraNotes: [combinedNote, extraNote].filter(Boolean).join('\n'),
        resolution,
      });

      const doneSheet: GeneratedSheet = {
        groupId: plan.id,
        opLabel: plan.opLabel,
        operation: plan.operation,
        machine: plan.machine,
        status: 'ready',
        imageUrl,
        customNote: extraNote,
      };
      setSheets((prev) => ({ ...prev, [plan.id]: doneSheet }));
      return doneSheet;
    } catch (err: any) {
      const errSheet: GeneratedSheet = {
        groupId: plan.id,
        opLabel: plan.opLabel,
        operation: plan.operation,
        machine: plan.machine,
        status: 'error',
        error: err?.message || 'Generation failed',
        customNote: extraNote,
      };
      setSheets((prev) => ({ ...prev, [plan.id]: errSheet }));
      return errSheet;
    }
  }

  async function runVisionPlanner(targetPlans: ResolvedSheetPlan[]): Promise<ProcessDrawingVisionPlan | null> {
    if (!drawing || targetPlans.length === 0) return null;
    setPlannerWarning(null);
    setPlanningStage(true);
    try {
      const compactDrawing = await resizeDataUrlForUpload(drawing.dataUrl, 1600);
      const { plan: vp, model, error: planErr } = await planProcessDrawingsAI({
        drawingImageDataUrl: compactDrawing,
        operations: targetPlans.map((p) => ({
          id: p.id,
          step: p.primaryStepNo,
          opLabel: p.opLabel,
          operation: p.operation,
          machine: p.machine,
          productChars: p.productChars,
          processChars: p.processChars,
          controlMethod: p.controlMethod,
        })),
      });
      if (vp) {
        setVisionPlan(vp);
        if (!partNo && vp.header?.partNo) setPartNo(vp.header.partNo);
        if (!material && vp.header?.material) setMaterial(vp.header.material);
        if (!weightKg && vp.header?.weightKg) setWeightKg(vp.header.weightKg);
        onToast(`Mapped PFD specs via ${model || 'Flash-Lite'} — review or edit below before generating!`);
        return vp;
      }
      setPlannerWarning(
        `Pre-analysis (${model || 'Flash-Lite'}) did not return grounded specs${
          planErr ? `: ${planErr}` : ''
        }. Check your PFD or retry "Preview PFD Specs" before generating.`
      );
      return null;
    } finally {
      setPlanningStage(false);
    }
  }

  function updatePlannedRow(
    opId: string,
    rowIdx: number,
    field: 'parameter' | 'specification' | 'measuringMethod',
    value: string
  ) {
    setVisionPlan((prev) => {
      if (!prev?.operations) return prev;
      return {
        ...prev,
        operations: prev.operations.map((op) => {
          if (op.id !== opId) return op;
          const rows = [...(op.controlRows || [])];
          if (rows[rowIdx]) rows[rowIdx] = { ...rows[rowIdx], [field]: value };
          return { ...op, controlRows: rows };
        }),
      };
    });
  }

  function removePlannedRow(opId: string, rowIdx: number) {
    setVisionPlan((prev) => {
      if (!prev?.operations) return prev;
      return {
        ...prev,
        operations: prev.operations.map((op) => {
          if (op.id !== opId) return op;
          const rows = (op.controlRows || [])
            .filter((_, i) => i !== rowIdx)
            .map((r, i) => ({ ...r, balloonNo: String(i + 1) }));
          return { ...op, controlRows: rows };
        }),
      };
    });
  }

  function addPlannedRow(opId: string) {
    setVisionPlan((prev) => {
      if (!prev?.operations) return prev;
      return {
        ...prev,
        operations: prev.operations.map((op) => {
          if (op.id !== opId) return op;
          const rows = [...(op.controlRows || [])];
          rows.push({
            balloonNo: String(rows.length + 1),
            parameter: 'New Parameter',
            specification: 'As per Drg',
            measuringMethod: 'Vernier Caliper',
          });
          return { ...op, controlRows: rows };
        }),
      };
    });
  }

  async function handleGenerateAllParallel() {
    if (!drawing) {
      setError('Please upload an Engineering Drawing (or click "Load Sample") first.');
      return;
    }
    if (selectedPlans.length === 0) {
      setError('Please upload a Process Flow Diagram and select at least one operation.');
      return;
    }
    setError(null);
    setBatchRunning(true);
    try {
      const compactDrawing = await resizeDataUrlForUpload(drawing.dataUrl, 1600);

      // Reuse already-reviewed/edited visionPlan if it covers all selected ops, otherwise run Stage 1
      const hasAllPlanned =
        visionPlan &&
        selectedPlans.every((p) => visionPlan.operations?.some((o) => o.id === p.id));
      const vp = hasAllPlanned ? visionPlan : await runVisionPlanner(selectedPlans);

      const resolvedHeader = {
        partNo: partNo || vp?.header?.partNo || '',
        partName: partName || vp?.header?.partName || '',
        drawingRev: drawingRev || vp?.header?.drawingRev || '00',
        material: material || vp?.header?.material || '',
        weightKg: weightKg || vp?.header?.weightKg || '',
      };

      // Stage 2: Render pure 2D A3 sheets in parallel
      const results = await Promise.all(
        selectedPlans.map((plan, idx) =>
          generateSingleSheet(
            plan,
            idx + 1,
            selectedPlans.length,
            compactDrawing,
            regenNotes[plan.id] || '',
            vp,
            resolvedHeader
          )
        )
      );

      const sheetMap: Record<string, GeneratedSheet> = {};
      for (const r of results) sheetMap[r.groupId] = r;
      recordHistorySnapshot(sheetMap, {
        ...resolvedHeader,
        docNo,
      });

      const okCount = results.filter((r) => r.status === 'ready').length;
      onToast(`Generated ${okCount}/${selectedPlans.length} 2D Process Control Plan sheet(s) & saved to History!`);
    } finally {
      setPlanningStage(false);
      setBatchRunning(false);
    }
  }

  async function handleRegenerateOne(plan: ResolvedSheetPlan, idx: number) {
    if (!drawing) return;
    const compactDrawing = await resizeDataUrlForUpload(drawing.dataUrl, 1600);
    let vp = visionPlan;
    if (!vp || !vp.operations?.some((o) => o.id === plan.id)) {
      vp = await runVisionPlanner([plan]);
    }
    const updated = await generateSingleSheet(
      plan,
      idx + 1,
      selectedPlans.length,
      compactDrawing,
      regenNotes[plan.id] || '',
      vp
    );
    if (updated.status === 'ready') {
      const merged = { ...sheets, [plan.id]: updated };
      recordHistorySnapshot(merged, {
        partNo,
        partName,
        drawingRev,
        material,
        weightKg,
        docNo,
      });
    }
    onToast(`Regenerated ${plan.opLabel} Process Control Plan sheet.`);
  }

  async function handleDownloadPng(sheet: GeneratedSheet) {
    if (!sheet.imageUrl) return;
    try {
      const dataUrl = await fetchImageAsDataUrl(sheet.imageUrl);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `PCP_${sheet.opLabel}_${(partNo || 'Part').replace(/\s+/g, '_')}.png`;
      a.click();
    } catch {
      window.open(sheet.imageUrl, '_blank');
    }
  }

  async function handleExportAllPdf() {
    if (readySheets.length === 0) return;
    setExportingPdf(true);
    try {
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();

      for (let i = 0; i < readySheets.length; i++) {
        if (i > 0) pdf.addPage('a3', 'landscape');
        const dataUrl = await fetchImageAsDataUrl(readySheets[i].imageUrl!);
        pdf.addImage(dataUrl, 'PNG', 6, 6, pageW - 12, pageH - 12, undefined, 'FAST');
      }

      pdf.save(`Process_Control_Plan_${(partNo || 'Package').replace(/\s+/g, '_')}.pdf`);
      onToast(`Exported ${readySheets.length}-page A3 Landscape PDF!`);
    } catch (err: any) {
      setError(err?.message || 'PDF export failed.');
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-3 pb-24 sm:space-y-5 sm:p-5 md:pb-8">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#EAE6DE] bg-white p-4 shadow-xs sm:p-5 md:flex-row md:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold text-orange-700 border border-orange-200 sm:text-[11px]">
              <Layers className="h-3.5 w-3.5" /> AI PROCESS DRAWING STUDIO
            </span>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 sm:text-[11px]">
              Pure 2D CAD (No 3D)
            </span>
          </div>
          <h2 className="mt-1.5 text-lg font-bold text-zinc-900 sm:text-xl">
            2D Process Control Plan Generator
          </h2>
          <p className="mt-0.5 text-xs text-zinc-600 sm:text-sm">
            Upload a 2D Drawing + PFD (or use the built-in Base Eye 155 sample) to generate pure 2D A3
            process sheets. Combine same-setup ops to save sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSamplePackage(false)}
            disabled={sampleLoading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 disabled:opacity-50"
          >
            {sampleLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FlaskConical className="h-3.5 w-3.5" />
            )}
            Load Sample
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              historyOpen
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            History ({history.length})
          </button>

          {readySheets.length > 0 && (
            <button
              type="button"
              onClick={handleExportAllPdf}
              disabled={exportingPdf}
              className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-bold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              {exportingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              A3 PDF ({readySheets.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => void runVisionPlanner(selectedPlans)}
            disabled={planningStage || batchRunning || !drawing || selectedPlans.length === 0}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            title="Preview & edit exact PFD parameters extracted from the 2D drawing before rendering images"
          >
            {planningStage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckSquare className="h-3.5 w-3.5" />
            )}
            Preview PFD Specs
          </button>

          <button
            type="button"
            onClick={handleGenerateAllParallel}
            disabled={batchRunning || !drawing || selectedPlans.length === 0}
            className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#EA580C] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#C2410C] disabled:opacity-50"
          >
            {batchRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {planningStage
                  ? 'Analyzing Drawing (Flash-Lite)…'
                  : `Generating ${selectedPlans.length} 2D Sheets…`}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Generate {selectedPlans.length || 0} Sheet{selectedPlans.length === 1 ? '' : 's'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expandable Process Drawing History Panel */}
      {historyOpen && (
        <div className="rounded-2xl border border-[#EAE6DE] bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
              <History className="h-4 w-4 text-orange-600" />
              Generated Process Drawing History ({history.length})
            </h3>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {history.length === 0 ? (
            <p className="rounded-xl border border-dashed border-zinc-200 p-5 text-center text-xs text-zinc-500">
              No saved Process Drawing packages yet. Generate sheets once and they will appear here automatically.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {history.map((item) => {
                const readyList = Object.values(item.sheets).filter(
                  (s) => s.status === 'ready' && s.imageUrl
                );
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {item.partNo}
                            </span>
                            <span className="text-[10px] font-semibold text-zinc-500">
                              {readyList.length} sheet{readyList.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-xs font-bold text-zinc-900">
                            {item.partName}
                          </div>
                          <div className="text-[10px] text-zinc-500">{item.savedAt}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteHistoryItem(item.id)}
                          className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          title="Delete history entry"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {readyList.length > 0 && (
                        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                          {readyList.slice(0, 4).map((sh) => (
                            <img
                              key={sh.groupId}
                              src={sh.imageUrl}
                              alt={sh.opLabel}
                              className="h-12 w-20 shrink-0 rounded border border-zinc-200 bg-white object-cover"
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => restoreHistoryItem(item)}
                      className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-zinc-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restore Package
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 sm:text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {plannerWarning && (
        <div className="flex items-start justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{plannerWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setPlannerWarning(null)}
            className="text-amber-600 hover:text-amber-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Dual Inputs Row: Engineering Drawing + Process Flow Diagram */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* INPUT 1: Engineering Drawing */}
        <div className="rounded-2xl border border-[#EAE6DE] bg-white p-3.5 shadow-xs sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white">
                1
              </span>
              <h3 className="text-sm font-bold text-zinc-900">Engineering Drawing (2D)</h3>
            </div>
            {activeDrawing && (
              <button
                type="button"
                onClick={() => {
                  setDrawing(activeDrawing);
                  setPartNo(activeHeader.partNo || partNo);
                  setPartName(activeHeader.partName || partName);
                  setMaterial(activeHeader.material || material);
                  setWeightKg(activeHeader.weightKg || weightKg);
                  setVisionPlan(null);
                  onToast('Loaded active drawing from workspace');
                }}
                className="text-xs font-semibold text-orange-600 hover:underline"
              >
                Use Active Drawing
              </button>
            )}
          </div>

          <input
            ref={drawingInputRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleDrawingUpload(f);
            }}
          />

          {drawing ? (
            <div className="space-y-2.5">
              <div className="relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50">
                <img
                  src={drawing.dataUrl}
                  alt={drawing.fileName}
                  className="h-48 w-full object-contain bg-white p-2 sm:h-56"
                />
                <button
                  type="button"
                  onClick={() => drawingInputRef.current?.click()}
                  className="absolute right-2.5 bottom-2.5 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-900"
                >
                  <Upload className="h-3.5 w-3.5" /> Change Drawing
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-600">
                <span className="truncate font-medium">{drawing.fileName}</span>
                <span className="shrink-0 font-semibold text-emerald-600">Ready ✓</span>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => drawingInputRef.current?.click()}
              disabled={drawingLoading || sampleLoading}
              className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50/70 p-5 text-center transition hover:border-orange-400 hover:bg-orange-50/30 sm:h-56"
            >
              {drawingLoading || sampleLoading ? (
                <Loader2 className="h-7 w-7 animate-spin text-orange-600" />
              ) : (
                <FileText className="h-8 w-8 text-zinc-400" />
              )}
              <span className="text-sm font-semibold text-zinc-800">
                {drawingLoading || sampleLoading
                  ? 'Loading Drawing…'
                  : 'Upload Engineering Drawing (PDF / PNG / JPG)'}
              </span>
              <span className="text-xs text-zinc-500">
                Exact 2D silhouette reference for pure 2D Section &amp; Orthographic Views
              </span>
            </button>
          )}
        </div>

        {/* INPUT 2: Process Flow Diagram + Operation Combiner */}
        <div className="rounded-2xl border border-[#EAE6DE] bg-white p-3.5 shadow-xs sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white">
                2
              </span>
              <h3 className="text-sm font-bold text-zinc-900">Process Flow &amp; Sheet Planner</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeSteps.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSteps(activeSteps);
                    setPfdFileName('Active Process Flow');
                    setSheetGroups(buildInitialGroups(activeSteps));
                    setVisionPlan(null);
                    onToast('Loaded active Process Flow steps with smart filter');
                  }}
                  className="text-xs font-semibold text-orange-600 hover:underline"
                >
                  Use Active PFD ({activeSteps.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => pfdInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
              >
                <Upload className="h-3.5 w-3.5" /> Upload PFD
              </button>
            </div>
          </div>

          <input
            ref={pfdInputRef}
            type="file"
            accept=".xlsx,.xls,.pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handlePfdUpload(f);
            }}
          />

          {steps.length === 0 ? (
            <button
              type="button"
              onClick={() => pfdInputRef.current?.click()}
              disabled={pfdLoading || sampleLoading}
              className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50/70 p-5 text-center transition hover:border-orange-400 hover:bg-orange-50/30 sm:h-56"
            >
              {pfdLoading || sampleLoading ? (
                <Loader2 className="h-7 w-7 animate-spin text-orange-600" />
              ) : (
                <FileSpreadsheet className="h-8 w-8 text-zinc-400" />
              )}
              <span className="text-sm font-semibold text-zinc-800">
                {pfdLoading || sampleLoading
                  ? 'Loading Process Flow…'
                  : 'Upload Process Flow Diagram (.xlsx, .pdf, or image)'}
              </span>
              <span className="text-xs text-zinc-500">
                Auto-skips Marking, Final PDI &amp; Storage — combine same-setup ops into 1 sheet
              </span>
            </button>
          ) : (
            <div className="space-y-2.5">
              {/* Summary & Auto-Combine Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2 text-xs">
                <div className="text-zinc-600">
                  <strong className="text-zinc-900">
                    {selectedPlans.length} sheet{selectedPlans.length === 1 ? '' : 's'}
                  </strong>{' '}
                  from {steps.length} ops
                  {skippedCount > 0 && (
                    <span className="text-zinc-500"> ({skippedCount} skipped)</span>
                  )}
                  {combinedSavedCount > 0 && (
                    <span className="ml-1 font-semibold text-emerald-700">
                      · {combinedSavedCount} saved
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAutoCombineSameSetup}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                  >
                    <GitMerge className="h-3.5 w-3.5" /> Auto-Combine
                  </button>
                  <button
                    type="button"
                    onClick={addCustomStep}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-semibold text-zinc-700 hover:text-orange-600"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Op
                  </button>
                </div>
              </div>

              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {resolvedPlans.map((plan, idx) => {
                  const canCombineUp =
                    idx > 0 && plan.selected && resolvedPlans[idx - 1]?.selected;
                  const catBadge =
                    plan.category === 'non_drawing'
                      ? { label: 'Skipped', cls: 'bg-zinc-200 text-zinc-600' }
                      : plan.category === 'special_process'
                      ? { label: 'Optional', cls: 'bg-amber-100 text-amber-800' }
                      : plan.category === 'incoming'
                      ? { label: 'Incoming', cls: 'bg-sky-100 text-sky-700' }
                      : null;

                  return (
                    <div
                      key={plan.id}
                      className={`flex flex-col gap-2 rounded-xl border p-2.5 text-xs transition sm:flex-row sm:items-center sm:justify-between ${
                        plan.selected
                          ? plan.isCombined
                            ? 'border-emerald-300 bg-emerald-50/50'
                            : 'border-orange-300 bg-orange-50/60'
                          : 'border-zinc-200 bg-zinc-50/50 opacity-65'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleGroupSelect(plan.id)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left sm:items-center"
                      >
                        {plan.selected ? (
                          <CheckSquare
                            className={`mt-0.5 h-4 w-4 shrink-0 sm:mt-0 ${
                              plan.isCombined ? 'text-emerald-600' : 'text-orange-600'
                            }`}
                          />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400 sm:mt-0" />
                        )}
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${
                            plan.isCombined ? 'bg-emerald-700' : 'bg-zinc-900'
                          }`}
                        >
                          {plan.opLabel}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-zinc-900">{plan.operation}</span>
                            {plan.isCombined && (
                              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                {plan.steps.length} ops → 1 sheet
                              </span>
                            )}
                            {catBadge && (
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${catBadge.cls}`}
                              >
                                {catBadge.label}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-zinc-500">
                            {plan.machine} · {plan.productChars || 'As per drawing'}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center justify-end gap-1.5 pl-6 sm:pl-0">
                        {canCombineUp && (
                          <button
                            type="button"
                            onClick={() => handleCombineWithPrevious(plan.id)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[10px] font-bold text-zinc-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700"
                            title={`Combine ${plan.opLabel} into ${resolvedPlans[idx - 1].opLabel}`}
                          >
                            <GitMerge className="h-3 w-3" /> Combine ↑
                          </button>
                        )}
                        {plan.isCombined && (
                          <button
                            type="button"
                            onClick={() => handleSplitGroup(plan.id)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-50"
                          >
                            <Split className="h-3 w-3" /> Split
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeGroup(plan.id)}
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          title="Remove operation"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {pfdFileName && (
                <div className="truncate text-[11px] text-zinc-400">
                  Source: <span className="font-medium text-zinc-600">{pfdFileName}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Title Block & Control Plan Metadata (mobile-friendly) */}
      <div className="rounded-2xl border border-[#EAE6DE] bg-white shadow-xs">
        <button
          type="button"
          onClick={() => setTitleBlockOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold tracking-wider text-zinc-600 uppercase">
              A3 Title Block &amp; Settings
            </h3>
            {partNo && (
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-700">
                {partNo} · {resolution}
              </span>
            )}
          </div>
          {titleBlockOpen ? (
            <ChevronUp className="h-4 w-4 text-zinc-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          )}
        </button>

        {titleBlockOpen && (
          <div className="border-t border-zinc-100 p-4 pt-3 space-y-3">
            <div className="flex items-center justify-end gap-1.5 text-xs">
              <span className="text-zinc-500">Resolution:</span>
              {(['2K', '4K'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setResolution(r)}
                  className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-bold ${
                    resolution === r
                      ? 'bg-zinc-900 text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Part Number</span>
                <input
                  value={partNo}
                  onChange={(e) => setPartNo(e.target.value)}
                  placeholder="e.g. 84101158"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs sm:col-span-2">
                <span className="font-semibold text-zinc-600">Part Name</span>
                <input
                  value={partName}
                  onChange={(e) => setPartName(e.target.value)}
                  placeholder="e.g. BASE EYE Ø155 x 240 x Ø65 (MC)"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Material</span>
                <input
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder="SAE 1030/1035"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Weight (Kg)</span>
                <input
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  placeholder="8.51"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Drg Rev</span>
                <input
                  value={drawingRev}
                  onChange={(e) => setDrawingRev(e.target.value)}
                  placeholder="00"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Doc / Plan No.</span>
                <input
                  value={docNo}
                  onChange={(e) => setDocNo(e.target.value)}
                  placeholder="WMI/PFD/BE155"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Customer</span>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Hidromas"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Prepared By</span>
                <input
                  value={preparedBy}
                  onChange={(e) => setPreparedBy(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
              <label className="text-xs">
                <span className="font-semibold text-zinc-600">Approved By</span>
                <input
                  value={approvedBy}
                  onChange={(e) => setApprovedBy(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-2 text-xs font-medium text-zinc-900"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Editable Stage-1 PFD Spec Preview (verify exact table rows BEFORE generating images) */}
      {visionPlan?.operations && visionPlan.operations.length > 0 && (
        <div className="rounded-2xl border border-emerald-200/90 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">
                Verified PFD Control Table Preview (Editable Before Render)
              </h3>
              <p className="text-xs text-zinc-500">
                Only these exact rows will be drawn on each A3 sheet. Edit, remove, or add rows before clicking Generate.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setVisionPlan(null)}
              className="text-xs font-semibold text-zinc-500 hover:text-zinc-800"
            >
              Clear Preview
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {selectedPlans.map((plan) => {
              const plannedOp = visionPlan.operations?.find((o) => o.id === plan.id);
              if (!plannedOp) return null;
              const rows = plannedOp.controlRows || [];
              return (
                <div
                  key={plan.id}
                  className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {plan.opLabel}
                      </span>
                      <span className="truncate text-xs font-bold text-zinc-900">
                        {plan.operation}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => addPlannedRow(plan.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[10px] font-bold text-zinc-700 hover:text-orange-600"
                    >
                      <Plus className="h-3 w-3" /> Row
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {rows.map((r, rIdx) => (
                      <div
                        key={rIdx}
                        className="grid grid-cols-12 items-center gap-1.5 rounded-lg bg-white p-1.5 border border-zinc-200/80"
                      >
                        <span className="col-span-1 text-center text-[11px] font-bold text-orange-600">
                          ({r.balloonNo || rIdx + 1})
                        </span>
                        <input
                          value={r.parameter}
                          onChange={(e) =>
                            updatePlannedRow(plan.id, rIdx, 'parameter', e.target.value)
                          }
                          className="col-span-4 rounded border border-zinc-200 px-1.5 py-1 text-[11px] font-medium text-zinc-900"
                          placeholder="Parameter"
                        />
                        <input
                          value={r.specification}
                          onChange={(e) =>
                            updatePlannedRow(plan.id, rIdx, 'specification', e.target.value)
                          }
                          className="col-span-3 rounded border border-zinc-200 px-1.5 py-1 text-[11px] font-semibold text-blue-700"
                          placeholder="Spec"
                        />
                        <input
                          value={r.measuringMethod}
                          onChange={(e) =>
                            updatePlannedRow(plan.id, rIdx, 'measuringMethod', e.target.value)
                          }
                          className="col-span-3 rounded border border-zinc-200 px-1.5 py-1 text-[11px] text-zinc-700"
                          placeholder="Gauge"
                        />
                        <button
                          type="button"
                          onClick={() => removePlannedRow(plan.id, rIdx)}
                          className="col-span-1 flex justify-center text-zinc-400 hover:text-red-600"
                          title="Delete row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Generated A3 Sheets Gallery */}
      {selectedPlans.some((p) => sheets[p.id]) && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-900 sm:text-base">
              Generated 2D A3 Process Control Plan Sheets ({readySheets.length}/{selectedPlans.length})
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:gap-5">
            {selectedPlans.map((plan, idx) => {
              const sh = sheets[plan.id];
              if (!sh) return null;
              return (
                <div
                  key={plan.id}
                  className="overflow-hidden rounded-2xl border border-[#EAE6DE] bg-white shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50 px-3.5 py-3 sm:px-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-extrabold text-white ${
                          plan.isCombined ? 'bg-emerald-700' : 'bg-zinc-900'
                        }`}
                      >
                        {plan.opLabel}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-zinc-900">
                          {plan.operation}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Sheet {String(idx + 1).padStart(2, '0')} of{' '}
                          {String(selectedPlans.length).padStart(2, '0')} · {plan.machine}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {sh.status === 'generating' && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Rendering…
                        </span>
                      )}
                      {sh.status === 'ready' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                        </span>
                      )}
                      {sh.status === 'ready' && sh.imageUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => setZoomSheet(sh)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                          >
                            <ZoomIn className="h-3.5 w-3.5" /> Zoom
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadPng(sh)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                          >
                            <Download className="h-3.5 w-3.5" /> PNG
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-3 sm:p-4">
                    {sh.status === 'generating' && (
                      <div className="flex h-56 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-200 bg-zinc-50 sm:h-72">
                        <Loader2 className="h-8 w-8 animate-spin text-orange-600" />
                        <p className="px-4 text-center text-sm font-semibold text-zinc-700">
                          Generating Pure 2D A3 Process Control Plan for {plan.opLabel}…
                        </p>
                        <p className="text-xs text-zinc-500">
                          Typically takes 15–25 seconds via Nano Banana Pro
                        </p>
                      </div>
                    )}

                    {sh.status === 'error' && (
                      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 sm:text-sm">
                        {sh.error || 'Image generation failed.'}
                      </div>
                    )}

                    {sh.status === 'ready' && sh.imageUrl && (
                      <img
                        src={sh.imageUrl}
                        alt={`${plan.opLabel} Process Control Plan`}
                        onClick={() => setZoomSheet(sh)}
                        className="w-full cursor-zoom-in rounded-xl border border-zinc-200 bg-white shadow-xs"
                      />
                    )}

                    {/* Quick Tweak & Regenerate Bar */}
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        value={regenNotes[plan.id] || ''}
                        onChange={(e) =>
                          setRegenNotes((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        placeholder="Optional tweak (e.g. 'Keep eye boss visible, clamp on Ø179 OD')…"
                        className="flex-1 rounded-xl border border-zinc-200 px-3 py-2.5 text-xs text-zinc-800"
                      />
                      <button
                        type="button"
                        onClick={() => handleRegenerateOne(plan, idx)}
                        disabled={sh.status === 'generating'}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-bold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Regenerate {plan.opLabel}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Mobile Bottom Action Bar */}
      <div className="fixed inset-x-0 bottom-[62px] z-30 border-t border-zinc-200 bg-white/95 px-3 py-2.5 backdrop-blur-md sm:hidden">
        <div className="flex items-center gap-2">
          {readySheets.length > 0 && (
            <button
              type="button"
              onClick={handleExportAllPdf}
              disabled={exportingPdf}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 disabled:opacity-50"
            >
              {exportingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              PDF ({readySheets.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => void runVisionPlanner(selectedPlans)}
            disabled={planningStage || batchRunning || !drawing || selectedPlans.length === 0}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            title="Preview & edit exact PFD parameters extracted from the 2D drawing before rendering images"
          >
            {planningStage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckSquare className="h-3.5 w-3.5" />
            )}
            Preview PFD Specs
          </button>

          <button
            type="button"
            onClick={handleGenerateAllParallel}
            disabled={batchRunning || !drawing || selectedPlans.length === 0}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-2 text-xs font-bold text-white shadow-sm active:scale-[0.99] disabled:opacity-50"
          >
            {batchRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {planningStage
                  ? 'Analyzing Drawing…'
                  : `Generating ${selectedPlans.length} Sheets…`}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Generate {selectedPlans.length || 0} 2D Sheet{selectedPlans.length === 1 ? '' : 's'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Fullscreen Lightbox Modal */}
      {zoomSheet?.imageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-2 sm:p-4"
          onClick={() => setZoomSheet(null)}
        >
          <button
            type="button"
            onClick={() => setZoomSheet(null)}
            className="absolute top-3 right-3 rounded-full bg-white/15 p-2.5 text-white hover:bg-white/25"
          >
            <X className="h-6 w-6" />
          </button>
          <img
            src={zoomSheet.imageUrl}
            alt={zoomSheet.operation}
            className="max-h-[90vh] max-w-[96vw] rounded-lg bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
