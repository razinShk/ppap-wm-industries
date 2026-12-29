import React, { useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  CopyPlus,
  Cpu,
  Download,
  FileText,
  FolderKanban,
  Layers,
  Loader2,
  Plus,
  ReceiptText,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type { PlantSettings } from '../types';
import { renderDrawingFiles } from '../lib/pdfRenderer';
import {
  analyzeRfqFromDrawingAI,
  type RfqAnalysisResult,
  type RfqDfmRisk,
  type RfqOperationEstimate,
} from '../lib/supabase';
import {
  confirmPurchaseOrderAndSchedule,
  deleteMfgRfq,
  fetchFactoryOsState,
  listMfgRfqs,
  saveMfgRfq,
  simulateOrderAtp,
  updateMfgRfqStatus,
  type FactoryOsState,
  type MfgMachine,
  type MfgRfqRecord,
  type MfgRfqStatus,
  type OrderAtpSimulation,
} from '../lib/factoryOsApi';

interface RfqQuotePanelProps {
  companyKey: string;
  companyName: string;
  plantSettings: PlantSettings | null;
  onConvertedToPo: () => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const MACHINE_TYPES = [
  'CNC Turning',
  'HMC Milling',
  'VMC / Drilling',
  'Cylindrical Grinding',
  'Heat Treatment',
];

const INCOTERMS = ['EXW Plant', 'FOB', 'CIF', 'DAP'];
const PAYMENT_TERMS = ['Net 30 Days', 'Net 45 Days', 'Net 60 Days', '50% Adv / 50% Dispatch', '100% Against Proforma'];
const RFQ_STATUSES: Array<{ value: MfgRfqStatus; label: string; cls: string }> = [
  { value: 'draft', label: 'Draft', cls: 'bg-slate-100 text-slate-700' },
  { value: 'sent', label: 'Sent', cls: 'bg-sky-100 text-sky-800' },
  { value: 'negotiation', label: 'Negotiation', cls: 'bg-amber-100 text-amber-800' },
  { value: 'won', label: 'Won', cls: 'bg-emerald-100 text-emerald-800' },
  { value: 'lost', label: 'Lost', cls: 'bg-rose-100 text-rose-700' },
];

const GLASS_CARD =
  'rounded-[22px] border border-white/85 bg-white/75 backdrop-blur-xl shadow-[0_8px_30px_rgba(120,96,72,0.08)]';

const SAMPLE_RFQ_RESULT: RfqAnalysisResult = {
  partInfo: {
    partNo: '84101200',
    partName: 'BASE EYE Ø197 x Ø265 x Ø65 (MC)',
    customerName: 'Wipro Infrastructure Engineering',
    drawingRev: '00',
    material: 'SAE 1035 Forging',
    weightKg: 14.2,
    complexity: 'Medium',
  },
  dfmRisks: [
    {
      severity: 'high',
      feature: 'Cross Bore Ø65.1 +0.1/0 & ⊥ 0.10 A',
      risk: 'Tight perpendicularity to datum A requires precision HMC locator fixture and 100% first-piece CMM verification.',
      recommendation: 'Machine on 4-axis HMC with dedicated datum-A locator fixture and 1/Hr Bore Gauge CTQ check.',
    },
    {
      severity: 'medium',
      feature: 'Counterbore Ø197 +0.1/0 & Internal R0.8',
      risk: 'Heavy interrupted forging skin during rough ID boring can accelerate insert wear and chatter.',
      recommendation: 'Use CNMG roughing pass with rigid damped boring bar followed by dedicated TNMG finish pass.',
    },
    {
      severity: 'low',
      feature: 'Grease Port M10x1.5 & Ø8.5 / Ø11 Drill Depth 13',
      risk: 'Standard tapped port on curved boss face; risk of drill walk if not spot-faced first.',
      recommendation: 'Spot-drill / flat-bottom entry before Ø8.5 drill and rigid M10x1.5 tap.',
    },
  ],
  operations: [
    {
      id: 'sample-op-20',
      opNo: '20',
      operationName: 'ID Rough & Finish Turning (C-Bore Ø197)',
      machineType: 'CNC Turning',
      estSetupMins: 35,
      estCycleMinsPerPc: 7.5,
      toolingNote: 'CNMG rough + TNMG finish boring bar',
      outsourced: false,
    },
    {
      id: 'sample-op-30',
      opNo: '30',
      operationName: 'Total Length & Finish Cross Bore Ø65.1',
      machineType: 'HMC Milling',
      estSetupMins: 45,
      estCycleMinsPerPc: 9.2,
      toolingNote: 'Face mill + precision Ø65.1 fine boring head',
      outsourced: false,
    },
    {
      id: 'sample-op-40',
      opNo: '40',
      operationName: 'Grease Port Drilling & M10x1.5 Tapping',
      machineType: 'VMC / Drilling',
      estSetupMins: 25,
      estCycleMinsPerPc: 3.4,
      toolingNote: 'Spot drill + Ø8.5 carbide drill + M10x1.5 tap',
      outsourced: false,
    },
  ],
  costHints: {
    suggestedMaterialRatePerKg: 118,
    suggestedOutsourceCostPerPc: 0,
    suggestedToolingCostPerPc: 48,
    suggestedPackagingPerPc: 35,
    recommendedMaterialLeadDays: 2,
    recommendedOutsourceDays: 0,
    suggestedFixtureCost: 28000,
    suggestedDieCost: 0,
    suggestedGaugeCost: 8500,
    suggestedPpapFee: 12000,
  },
};

function findBestMachineForType(machines: MfgMachine[], targetType: string): MfgMachine | null {
  const active = machines.filter((m) => m.status !== 'offline' && m.status !== 'maintenance');
  const pool = active.length > 0 ? active : machines;
  if (pool.length === 0) return null;
  const tLow = targetType.toLowerCase();
  const match = pool.find((m) => {
    const mLow = `${m.machine_type} ${m.machine_name}`.toLowerCase();
    if (tLow.includes('hmc') || tLow.includes('mill')) return mLow.includes('hmc') || mLow.includes('mill');
    if (tLow.includes('vmc') || tLow.includes('drill')) return mLow.includes('vmc') || mLow.includes('drill');
    if (tLow.includes('heat') || tLow.includes('hard')) return mLow.includes('heat') || mLow.includes('hard');
    if (tLow.includes('grind')) return mLow.includes('grind') || mLow.includes('turn');
    return mLow.includes('turn') || mLow.includes('cnc');
  });
  return match || pool[0];
}

function defaultRateForType(machineType: string, currency: 'INR' | 'USD'): number {
  const low = machineType.toLowerCase();
  const inr =
    low.includes('hmc') || low.includes('mill')
      ? 1200
      : low.includes('vmc') || low.includes('drill')
        ? 750
        : low.includes('grind')
          ? 1100
          : low.includes('heat')
            ? 0
            : 850;
  return currency === 'USD' ? +(inr / 84).toFixed(2) : inr;
}

interface QtyQuoteBreakdown {
  qty: number;
  materialPerPc: number;
  setupPerPc: number;
  machiningPerPc: number;
  extrasPerPc: number;
  amortizedNrePerPc: number;
  subtotalPerPc: number;
  marginPerPc: number;
  unitPrice: number;
  partsTotal: number;
  upfrontNreTotal: number;
  taxableTotal: number;
  taxAmount: number;
  grandTotal: number;
  atp: OrderAtpSimulation | null;
}

export const RfqQuotePanel: React.FC<RfqQuotePanelProps> = ({
  companyKey,
  companyName,
  plantSettings,
  onConvertedToPo,
  onToast,
  onError,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [factoryState, setFactoryState] = useState<FactoryOsState | null>(null);
  const [loadingFactory, setLoadingFactory] = useState(false);

  // Saved RFQs Pipeline State
  const [savedRfqs, setSavedRfqs] = useState<MfgRfqRecord[]>([]);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [activeRfqId, setActiveRfqId] = useState<string | null>(null);
  const [rfqRevision, setRfqRevision] = useState<number>(0);
  const [rfqStatus, setRfqStatus] = useState<MfgRfqStatus>('draft');
  const [savingRfq, setSavingRfq] = useState(false);

  // Multi-page drawing state (up to 5 pages)
  const [drawingPages, setDrawingPages] = useState<string[]>([]);
  const [activePreviewPage, setActivePreviewPage] = useState(0);
  const [drawingFileName, setDrawingFileName] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [hasQuote, setHasQuote] = useState(false);
  const [convertingPo, setConvertingPo] = useState(false);

  // Editable RFQ Quote State
  const [quoteNo, setQuoteNo] = useState(
    () => `RFQ-${new Date().getFullYear().toString().slice(-2)}${String(Date.now()).slice(-4)}`
  );
  const [partInfo, setPartInfo] = useState<RfqAnalysisResult['partInfo']>({
    partNo: '',
    partName: '',
    customerName: '',
    drawingRev: '00',
    material: '',
    weightKg: 0,
    complexity: 'Medium',
  });
  const [dfmRisks, setDfmRisks] = useState<RfqDfmRisk[]>([]);
  const [operations, setOperations] = useState<RfqOperationEstimate[]>([]);
  const [rateOverrides, setRateOverrides] = useState<Record<string, number>>({});
  const [auditLog, setAuditLog] = useState<Array<{ at: string; action: string; status: string; note?: string }>>([]);

  // Costing Parameters
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [rfqQty, setRfqQty] = useState<number>(150);
  const [materialRatePerKg, setMaterialRatePerKg] = useState<number>(115);
  const [scrapAllowancePct, setScrapAllowancePct] = useState<number>(5);
  const [outsourceCostPerPc, setOutsourceCostPerPc] = useState<number>(0);
  const [toolingCostPerPc, setToolingCostPerPc] = useState<number>(45);
  const [packagingPerPc, setPackagingPerPc] = useState<number>(35);
  const [marginPct, setMarginPct] = useState<number>(18);
  const [materialLeadDays, setMaterialLeadDays] = useState<number>(2);
  const [outsourceDays, setOutsourceDays] = useState<number>(0);

  // One-Time NRE / Tooling Charges
  const [fixtureCost, setFixtureCost] = useState<number>(25000);
  const [dieCost, setDieCost] = useState<number>(0);
  const [gaugeCost, setGaugeCost] = useState<number>(8000);
  const [ppapFee, setPpapFee] = useState<number>(12000);
  const [nreMode, setNreMode] = useState<'upfront' | 'amortized'>('upfront');

  // Tax, FX & Commercial Terms
  const [fxRate, setFxRate] = useState<number>(84);
  const [taxPct, setTaxPct] = useState<number>(18);
  const [hsnCode, setHsnCode] = useState<string>('8483');
  const [incoterm, setIncoterm] = useState<string>('EXW Plant');
  const [paymentTerms, setPaymentTerms] = useState<string>('Net 30 Days');
  const [validityDays, setValidityDays] = useState<number>(30);
  const [quoteNotes, setQuoteNotes] = useState<string>('');
  const [customBreakQtys, setCustomBreakQtys] = useState<number[]>([50, 150, 500]);
  const [newBreakInput, setNewBreakInput] = useState<string>('');

  const sym = currency === 'INR' ? '₹' : '$';
  const totalNre = fixtureCost + dieCost + gaugeCost + ppapFee;
  const draftStorageKey = `wm_rfq_draft_v1_${companyKey}`;

  // Restore unsaved RFQ draft on mount so reload never discards work
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftStorageKey);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || !d.hasQuote) return;
      if (d.quoteNo) setQuoteNo(d.quoteNo);
      if (d.activeRfqId !== undefined) setActiveRfqId(d.activeRfqId);
      if (typeof d.rfqRevision === 'number') setRfqRevision(d.rfqRevision);
      if (d.rfqStatus) setRfqStatus(d.rfqStatus);
      if (d.partInfo) setPartInfo(d.partInfo);
      if (Array.isArray(d.dfmRisks)) setDfmRisks(d.dfmRisks);
      if (Array.isArray(d.operations)) setOperations(d.operations);
      if (d.rateOverrides) setRateOverrides(d.rateOverrides);
      if (Array.isArray(d.auditLog)) setAuditLog(d.auditLog);
      if (d.currency === 'INR' || d.currency === 'USD') setCurrency(d.currency);
      if (d.rfqQty) setRfqQty(Number(d.rfqQty));
      if (d.materialRatePerKg != null) setMaterialRatePerKg(Number(d.materialRatePerKg));
      if (d.scrapAllowancePct != null) setScrapAllowancePct(Number(d.scrapAllowancePct));
      if (d.outsourceCostPerPc != null) setOutsourceCostPerPc(Number(d.outsourceCostPerPc));
      if (d.toolingCostPerPc != null) setToolingCostPerPc(Number(d.toolingCostPerPc));
      if (d.packagingPerPc != null) setPackagingPerPc(Number(d.packagingPerPc));
      if (d.marginPct != null) setMarginPct(Number(d.marginPct));
      if (d.materialLeadDays != null) setMaterialLeadDays(Number(d.materialLeadDays));
      if (d.outsourceDays != null) setOutsourceDays(Number(d.outsourceDays));
      if (d.fixtureCost != null) setFixtureCost(Number(d.fixtureCost));
      if (d.dieCost != null) setDieCost(Number(d.dieCost));
      if (d.gaugeCost != null) setGaugeCost(Number(d.gaugeCost));
      if (d.ppapFee != null) setPpapFee(Number(d.ppapFee));
      if (d.nreMode === 'upfront' || d.nreMode === 'amortized') setNreMode(d.nreMode);
      if (d.taxPct != null) setTaxPct(Number(d.taxPct));
      if (d.fxRate != null) setFxRate(Math.max(1, Number(d.fxRate) || 84));
      if (d.validityDays != null) setValidityDays(Math.max(1, Number(d.validityDays) || 30));
      if (d.quoteNotes != null) setQuoteNotes(String(d.quoteNotes));
      if (Array.isArray(d.customBreakQtys) && d.customBreakQtys.length > 0) setCustomBreakQtys(d.customBreakQtys);
      if (d.hsnCode) setHsnCode(String(d.hsnCode));
      if (d.incoterm) setIncoterm(String(d.incoterm));
      if (d.paymentTerms) setPaymentTerms(String(d.paymentTerms));
      if (d.drawingFileName) setDrawingFileName(String(d.drawingFileName));
      setHasQuote(true);
    } catch {
      // ignore corrupted draft
    }
  }, [draftStorageKey]);

  // Auto-save active RFQ draft to localStorage
  useEffect(() => {
    try {
      if (!hasQuote) {
        localStorage.removeItem(draftStorageKey);
        return;
      }
      localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          hasQuote,
          activeRfqId,
          quoteNo,
          rfqRevision,
          rfqStatus,
          drawingFileName,
          partInfo,
          dfmRisks,
          operations,
          rateOverrides,
          auditLog,
          currency,
          rfqQty,
          materialRatePerKg,
          scrapAllowancePct,
          outsourceCostPerPc,
          toolingCostPerPc,
          packagingPerPc,
          marginPct,
          materialLeadDays,
          outsourceDays,
          fixtureCost,
          dieCost,
          gaugeCost,
          ppapFee,
          nreMode,
          taxPct,
          fxRate,
          validityDays,
          quoteNotes,
          customBreakQtys,
          hsnCode,
          incoterm,
          paymentTerms,
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [
    draftStorageKey,
    hasQuote,
    activeRfqId,
    quoteNo,
    rfqRevision,
    rfqStatus,
    drawingFileName,
    partInfo,
    dfmRisks,
    operations,
    rateOverrides,
    auditLog,
    currency,
    rfqQty,
    materialRatePerKg,
    scrapAllowancePct,
    outsourceCostPerPc,
    toolingCostPerPc,
    packagingPerPc,
    marginPct,
    materialLeadDays,
    outsourceDays,
    fixtureCost,
    dieCost,
    gaugeCost,
    ppapFee,
    nreMode,
    taxPct,
    fxRate,
    validityDays,
    quoteNotes,
    customBreakQtys,
    hsnCode,
    incoterm,
    paymentTerms,
  ]);

  async function refreshSavedRfqs() {
    try {
      const list = await listMfgRfqs(companyKey);
      setSavedRfqs(list);
    } catch {
      // ignore if offline
    }
  }

  useEffect(() => {
    let active = true;
    setLoadingFactory(true);
    fetchFactoryOsState(companyKey)
      .then((st) => {
        if (active) setFactoryState(st);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingFactory(false);
      });
    void refreshSavedRfqs();
    return () => {
      active = false;
    };
  }, [companyKey]);

  function applyAnalysisResult(res: RfqAnalysisResult) {
    setPartInfo(res.partInfo);
    setDfmRisks(res.dfmRisks);
    setOperations(res.operations);
    setRateOverrides({});
    const fx = currency === 'USD' ? 1 / 84 : 1;
    setMaterialRatePerKg(+(res.costHints.suggestedMaterialRatePerKg * fx).toFixed(2));
    setOutsourceCostPerPc(+(res.costHints.suggestedOutsourceCostPerPc * fx).toFixed(2));
    setToolingCostPerPc(+(res.costHints.suggestedToolingCostPerPc * fx).toFixed(2));
    setPackagingPerPc(+(res.costHints.suggestedPackagingPerPc * fx).toFixed(2));
    setMaterialLeadDays(res.costHints.recommendedMaterialLeadDays);
    setOutsourceDays(res.costHints.recommendedOutsourceDays);
    setFixtureCost(Math.round(res.costHints.suggestedFixtureCost * fx));
    setDieCost(Math.round(res.costHints.suggestedDieCost * fx));
    setGaugeCost(Math.round(res.costHints.suggestedGaugeCost * fx));
    setPpapFee(Math.round(res.costHints.suggestedPpapFee * fx));
    setHasQuote(true);
  }

  async function runAnalysisOnPages(pages: string[]) {
    if (pages.length === 0) return;
    setAnalyzing(true);
    try {
      const shopContext = factoryState
        ? {
            machines: factoryState.machines.map((m) => ({
              machine_code: m.machine_code,
              machine_name: m.machine_name,
              machine_type: m.machine_type,
              efficiency_pct: m.efficiency_pct,
            })),
            benchmarks: factoryState.benchmarks.map((b) => ({
              operation_type: b.operation_type,
              machine_type: b.machine_type,
              avg_setup_mins: b.avg_setup_mins,
              avg_cycle_mins: b.avg_cycle_mins,
              sample_count: b.sample_count,
            })),
          }
        : undefined;
      const res = await analyzeRfqFromDrawingAI(pages, shopContext);
      applyAnalysisResult(res);
      onToast(
        `Analyzed ${pages.length} sheet(s): ${res.dfmRisks.length} DFM checks & ${res.operations.length} machining ops.`
      );
    } catch (err: any) {
      onError(err?.message || 'Failed to analyze RFQ drawing');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleFileUpload(files: FileList | File[] | null | undefined) {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    try {
      setAnalyzing(true);
      const { pages, truncated } = await renderDrawingFiles(list, 5);
      if (pages.length === 0) {
        setAnalyzing(false);
        return;
      }
      const urls = pages.map((p) => p.dataUrl);
      setDrawingPages(urls);
      setActivePreviewPage(0);
      setDrawingFileName(list.length === 1 ? list[0].name : `${list[0].name} (+${list.length - 1} more)`);
      setActiveRfqId(null);
      setRfqRevision(0);
      setRfqStatus('draft');
      setQuoteNo(`RFQ-${new Date().getFullYear().toString().slice(-2)}${String(Date.now()).slice(-4)}`);
      if (truncated) {
        onToast('Loaded first 5 drawing sheets for RFQ analysis.');
      }
      await runAnalysisOnPages(urls);
    } catch (err: any) {
      setAnalyzing(false);
      onError(err?.message || 'Could not read drawing file(s)');
    }
  }

  function handleLoadSample() {
    setDrawingPages([]);
    setActivePreviewPage(0);
    setDrawingFileName('Sample_84101200_Base_Eye.pdf');
    setActiveRfqId(null);
    setRfqRevision(0);
    setRfqStatus('draft');
    setQuoteNo(`RFQ-${new Date().getFullYear().toString().slice(-2)}${String(Date.now()).slice(-4)}`);
    applyAnalysisResult(SAMPLE_RFQ_RESULT);
    onToast('Loaded sample Base Eye RFQ with DFM risks, NRE & live Factory OS capacity pricing.');
  }

  function handleClear() {
    setDrawingPages([]);
    setActivePreviewPage(0);
    setDrawingFileName('');
    setDfmRisks([]);
    setOperations([]);
    setAuditLog([]);
    setActiveRfqId(null);
    setRfqRevision(0);
    setRfqStatus('draft');
    setHasQuote(false);
    try {
      localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore
    }
  }

  function getHourlyRate(op: RfqOperationEstimate): { rate: number; machine: MfgMachine | null } {
    const matched = factoryState ? findBestMachineForType(factoryState.machines, op.machineType) : null;
    if (rateOverrides[op.id] !== undefined) {
      return { rate: rateOverrides[op.id], machine: matched };
    }
    if (op.outsourced || op.machineType.toLowerCase().includes('heat')) {
      return { rate: 0, machine: matched };
    }
    if (matched && Number(matched.hourly_rate) > 0) {
      const baseInr = Number(matched.hourly_rate);
      return {
        rate: currency === 'USD' ? +(baseInr / Math.max(1, fxRate)).toFixed(2) : baseInr,
        machine: matched,
      };
    }
    return { rate: defaultRateForType(op.machineType, currency), machine: matched };
  }

  function computeQuoteForQty(qty: number): QtyQuoteBreakdown {
    const safeQty = Math.max(1, Math.round(qty || 1));
    const materialPerPc = partInfo.weightKg * materialRatePerKg * (1 + scrapAllowancePct / 100);

    let totalSetupCost = 0;
    let machiningPerPc = 0;
    for (const op of operations) {
      const { rate } = getHourlyRate(op);
      totalSetupCost += (op.estSetupMins / 60) * rate;
      machiningPerPc += (op.estCycleMinsPerPc / 60) * rate;
    }
    const setupPerPc = totalSetupCost / safeQty;
    const extrasPerPc = outsourceCostPerPc + toolingCostPerPc + packagingPerPc;
    const amortizedNrePerPc = nreMode === 'amortized' ? totalNre / safeQty : 0;
    const subtotalPerPc = materialPerPc + setupPerPc + machiningPerPc + extrasPerPc + amortizedNrePerPc;
    const marginPerPc = subtotalPerPc * (marginPct / 100);
    const unitPrice = subtotalPerPc + marginPerPc;
    const partsTotal = unitPrice * safeQty;
    const upfrontNreTotal = nreMode === 'upfront' ? totalNre : 0;
    const taxableTotal = partsTotal + upfrontNreTotal;
    const taxAmount = taxableTotal * (taxPct / 100);
    const grandTotal = taxableTotal + taxAmount;

    const atp =
      factoryState && operations.length > 0
        ? simulateOrderAtp({
            quantity: safeQty,
            materialLeadDays,
            outsourceDays,
            operations: operations.map((o) => ({
              opNo: o.opNo,
              operationName: o.operationName,
              machineType: o.machineType,
              estSetupMins: o.estSetupMins,
              estCycleMinsPerPc: o.estCycleMinsPerPc,
            })),
            machines: factoryState.machines,
            existingSlots: factoryState.scheduleSlots,
            benchmarks: factoryState.benchmarks,
            useAiFastestRouting: true,
          })
        : null;

    return {
      qty: safeQty,
      materialPerPc,
      setupPerPc,
      machiningPerPc,
      extrasPerPc,
      amortizedNrePerPc,
      subtotalPerPc,
      marginPerPc,
      unitPrice,
      partsTotal,
      upfrontNreTotal,
      taxableTotal,
      taxAmount,
      grandTotal,
      atp,
    };
  }

  const priceBreakQtys = useMemo(() => {
    const unique = Array.from(new Set([...customBreakQtys.filter((q) => q > 0), ...(rfqQty > 0 ? [rfqQty] : [])]));
    return unique.sort((a, b) => a - b);
  }, [customBreakQtys, rfqQty]);

  const activeBreakdown = useMemo(
    () => (hasQuote ? computeQuoteForQty(rfqQty) : null),
    [
      hasQuote,
      rfqQty,
      partInfo,
      operations,
      rateOverrides,
      currency,
      materialRatePerKg,
      scrapAllowancePct,
      outsourceCostPerPc,
      toolingCostPerPc,
      packagingPerPc,
      marginPct,
      materialLeadDays,
      outsourceDays,
      fixtureCost,
      dieCost,
      gaugeCost,
      ppapFee,
      nreMode,
      taxPct,
      factoryState,
    ]
  );

  const breakQuotes = useMemo(
    () => (hasQuote ? priceBreakQtys.map((q) => computeQuoteForQty(q)) : []),
    [
      hasQuote,
      priceBreakQtys,
      partInfo,
      operations,
      rateOverrides,
      currency,
      materialRatePerKg,
      scrapAllowancePct,
      outsourceCostPerPc,
      toolingCostPerPc,
      packagingPerPc,
      marginPct,
      materialLeadDays,
      outsourceDays,
      fixtureCost,
      dieCost,
      gaugeCost,
      ppapFee,
      nreMode,
      taxPct,
      factoryState,
    ]
  );

  function fmtMoney(val: number): string {
    return `${sym}${val.toLocaleString('en-IN', {
      minimumFractionDigits: currency === 'USD' ? 2 : 0,
      maximumFractionDigits: currency === 'USD' ? 2 : 0,
    })}`;
  }

  function fmtDate(d?: Date | null): string {
    if (!d) return 'TBD';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  async function handleSaveQuote(asNewRevision = false, forcedStatus?: MfgRfqStatus) {
    if (!activeBreakdown) return;
    setSavingRfq(true);
    try {
      const nextRev = asNewRevision ? rfqRevision + 1 : rfqRevision;
      const statusToSave = forcedStatus || rfqStatus;
      const nextAudit = [
        ...auditLog,
        {
          at: new Date().toISOString(),
          action: asNewRevision ? `Created Rev ${nextRev}` : activeRfqId ? `Updated Rev ${nextRev}` : 'Saved Quote',
          status: statusToSave,
          note: `${rfqQty} pcs · Unit ${fmtMoney(activeBreakdown.unitPrice)} · Grand ${fmtMoney(activeBreakdown.grandTotal)}`,
        },
      ].slice(-30);
      const saved = await saveMfgRfq({
        id: asNewRevision ? null : activeRfqId,
        company_key: companyKey,
        quote_no: quoteNo,
        revision: nextRev,
        status: statusToSave,
        customer_name: partInfo.customerName,
        part_no: partInfo.partNo,
        part_name: partInfo.partName,
        material: partInfo.material,
        rfq_qty: rfqQty,
        currency,
        unit_price: +activeBreakdown.unitPrice.toFixed(2),
        total_price: +activeBreakdown.grandTotal.toFixed(2),
        nre_total: +totalNre.toFixed(2),
        est_ship_date: activeBreakdown.atp?.estimatedShipDate
          ? activeBreakdown.atp.estimatedShipDate.toISOString().slice(0, 10)
          : null,
        payload: {
          drawingFileName,
          partInfo,
          dfmRisks,
          operations,
          rateOverrides,
          auditLog: nextAudit,
          materialRatePerKg,
          scrapAllowancePct,
          outsourceCostPerPc,
          toolingCostPerPc,
          packagingPerPc,
          marginPct,
          materialLeadDays,
          outsourceDays,
          fixtureCost,
          dieCost,
          gaugeCost,
          ppapFee,
          nreMode,
          taxPct,
          fxRate,
          validityDays,
          quoteNotes,
          customBreakQtys,
          hsnCode,
          incoterm,
          paymentTerms,
        },
      });
      setActiveRfqId(saved.id);
      setRfqRevision(saved.revision);
      setRfqStatus(saved.status);
      setAuditLog(nextAudit);
      await refreshSavedRfqs();
      onToast(
        asNewRevision
          ? `Saved ${saved.quote_no} Rev ${saved.revision} to RFQ Pipeline.`
          : `Saved ${saved.quote_no} (Rev ${saved.revision}) to Supabase.`
      );
    } catch (err: any) {
      onError(err?.message || 'Failed to save RFQ');
    } finally {
      setSavingRfq(false);
    }
  }

  function handleLoadSavedRfq(rec: MfgRfqRecord) {
    const p = rec.payload || {};
    setActiveRfqId(rec.id);
    setQuoteNo(rec.quote_no);
    setRfqRevision(rec.revision || 0);
    setRfqStatus(rec.status || 'draft');
    setCurrency(rec.currency === 'USD' ? 'USD' : 'INR');
    setRfqQty(rec.rfq_qty || 150);
    setDrawingFileName(p.drawingFileName || '');
    setDrawingPages([]);
    setActivePreviewPage(0);
    if (p.partInfo) setPartInfo(p.partInfo);
    if (Array.isArray(p.dfmRisks)) setDfmRisks(p.dfmRisks);
    if (Array.isArray(p.operations)) setOperations(p.operations);
    setRateOverrides(p.rateOverrides || {});
    setAuditLog(Array.isArray(p.auditLog) ? p.auditLog : []);
    if (p.materialRatePerKg != null) setMaterialRatePerKg(Number(p.materialRatePerKg));
    if (p.scrapAllowancePct != null) setScrapAllowancePct(Number(p.scrapAllowancePct));
    if (p.outsourceCostPerPc != null) setOutsourceCostPerPc(Number(p.outsourceCostPerPc));
    if (p.toolingCostPerPc != null) setToolingCostPerPc(Number(p.toolingCostPerPc));
    if (p.packagingPerPc != null) setPackagingPerPc(Number(p.packagingPerPc));
    if (p.marginPct != null) setMarginPct(Number(p.marginPct));
    if (p.materialLeadDays != null) setMaterialLeadDays(Number(p.materialLeadDays));
    if (p.outsourceDays != null) setOutsourceDays(Number(p.outsourceDays));
    if (p.fixtureCost != null) setFixtureCost(Number(p.fixtureCost));
    if (p.dieCost != null) setDieCost(Number(p.dieCost));
    if (p.gaugeCost != null) setGaugeCost(Number(p.gaugeCost));
    if (p.ppapFee != null) setPpapFee(Number(p.ppapFee));
    if (p.nreMode === 'amortized' || p.nreMode === 'upfront') setNreMode(p.nreMode);
    if (p.taxPct != null) setTaxPct(Number(p.taxPct));
    if (p.fxRate != null) setFxRate(Math.max(1, Number(p.fxRate) || 84));
    if (p.validityDays != null) setValidityDays(Math.max(1, Number(p.validityDays) || 30));
    if (p.quoteNotes != null) setQuoteNotes(String(p.quoteNotes));
    if (Array.isArray(p.customBreakQtys) && p.customBreakQtys.length > 0) setCustomBreakQtys(p.customBreakQtys);
    if (p.hsnCode) setHsnCode(String(p.hsnCode));
    if (p.incoterm) setIncoterm(String(p.incoterm));
    if (p.paymentTerms) setPaymentTerms(String(p.paymentTerms));
    setHasQuote(true);
    setPipelineOpen(false);
    onToast(`Loaded ${rec.quote_no} Rev ${rec.revision} (${rec.part_no || rec.part_name})`);
  }

  function handleDownloadQuotePdf() {
    if (!activeBreakdown) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const supplier = plantSettings?.supplier_name || companyName || 'WM Industries';
    const pdfCurrency = currency === 'INR' ? 'INR ' : 'USD ';
    const fmtPdf = (v: number) =>
      `${pdfCurrency}${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    // Warm header band
    doc.setFillColor(246, 240, 231);
    doc.rect(0, 0, 595, 96, 'F');
    doc.setTextColor(31, 41, 55);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text(supplier, 40, 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('COMMERCIAL QUOTATION & DFM REVIEW', 40, 54);
    doc.text(
      `Quote No: ${quoteNo} (Rev ${rfqRevision})  |  Date: ${new Date().toLocaleDateString('en-IN')}  |  Valid: ${validityDays} Days`,
      40,
      72
    );
    doc.text(`HSN: ${hsnCode || '-'}  |  Incoterms: ${incoterm}  |  Payment: ${paymentTerms}`, 40, 86);

    let y = 116;
    // Embed Page 1 drawing thumbnail on top-right if present
    if (drawingPages[0]) {
      try {
        doc.setDrawColor(229, 221, 210);
        doc.rect(420, 108, 135, 86);
        doc.addImage(drawingPages[0], 'PNG', 422, 110, 131, 82, undefined, 'FAST');
      } catch {
        // ignore if image format unsupported
      }
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Part & Customer Details', 40, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(`Customer: ${partInfo.customerName || 'Valued Customer'}`, 40, y);
    y += 14;
    doc.text(`Part No: ${partInfo.partNo || '-'} (Drg Rev ${partInfo.drawingRev || '00'})`, 40, y);
    y += 14;
    doc.text(`Part Name: ${partInfo.partName || '-'}`, 40, y);
    y += 14;
    doc.text(`Material: ${partInfo.material || '-'} (${partInfo.weightKg} kg raw)`, 40, y);

    // Price Breaks Table
    y = Math.max(y + 26, drawingPages[0] ? 210 : y + 26);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Quantity Price Breaks & Capacity-Verified Delivery', 40, y);
    y += 12;
    doc.setFillColor(194, 109, 58);
    doc.rect(40, y, 515, 22, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.8);
    doc.text('Batch Qty', 48, y + 14);
    doc.text('Unit Price', 120, y + 14);
    doc.text('Parts Total', 220, y + 14);
    doc.text(`Grand Total (incl. ${taxPct}% Tax)`, 325, y + 14);
    doc.text('Est. Ship Date', 470, y + 14);
    y += 22;

    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'normal');
    breakQuotes.forEach((bq, idx) => {
      if (idx % 2 === 1) {
        doc.setFillColor(250, 247, 242);
        doc.rect(40, y, 515, 20, 'F');
      }
      doc.text(`${bq.qty} pcs`, 48, y + 13);
      doc.text(fmtPdf(bq.unitPrice), 120, y + 13);
      doc.text(fmtPdf(bq.partsTotal), 220, y + 13);
      doc.text(fmtPdf(bq.grandTotal), 325, y + 13);
      doc.text(fmtDate(bq.atp?.estimatedShipDate), 470, y + 13);
      y += 20;
    });

    // NRE One-Time Charges Schedule
    if (totalNre > 0) {
      y += 20;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(
        `One-Time NRE & Tooling Charges (${
          nreMode === 'upfront' ? 'Billed Separately Upfront' : 'Amortized into Unit Price'
        })`,
        40,
        y
      );
      y += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const nreLines = [
        fixtureCost > 0 ? `HMC / CNC Locator Fixture: ${fmtPdf(fixtureCost)}` : null,
        dieCost > 0 ? `Forging Die / Pattern: ${fmtPdf(dieCost)}` : null,
        gaugeCost > 0 ? `Special Gauges & Tooling: ${fmtPdf(gaugeCost)}` : null,
        ppapFee > 0 ? `PPAP Level 3 & CMM Qualification: ${fmtPdf(ppapFee)}` : null,
      ].filter(Boolean) as string[];
      nreLines.forEach((line) => {
        doc.text(`• ${line}`, 48, y);
        y += 13;
      });
      doc.setFont('helvetica', 'bold');
      doc.text(`Total NRE: ${fmtPdf(totalNre)}`, 48, y);
      y += 10;
    }

    // Operations Summary
    y += 16;
    if (y > 680) {
      doc.addPage();
      y = 50;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('Planned Manufacturing Routing', 40, y);
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    operations.forEach((op) => {
      if (y > 750) {
        doc.addPage();
        y = 50;
      }
      doc.text(
        `Op ${op.opNo} · ${op.operationName} (${op.machineType}) — Setup ${op.estSetupMins}m, Cycle ${op.estCycleMinsPerPc}m/pc`,
        45,
        y
      );
      y += 13;
    });

    // DFM Notes
    if (dfmRisks.length > 0) {
      y += 14;
      if (y > 700) {
        doc.addPage();
        y = 50;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text('DFM & Manufacturability Notes', 40, y);
      y += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      dfmRisks.forEach((r) => {
        if (y > 745) {
          doc.addPage();
          y = 50;
        }
        const line = `[${r.severity.toUpperCase()}] ${r.feature}: ${r.recommendation || r.risk}`;
        const wrapped = doc.splitTextToSize(line, 505);
        doc.text(wrapped, 45, y);
        y += wrapped.length * 11 + 4;
      });
    }

    // Authorized Signatory & Footer
    if (y > 740) {
      doc.addPage();
      y = 60;
    } else {
      y = Math.max(y + 22, 748);
    }
    doc.setDrawColor(214, 211, 209);
    doc.line(40, y, 555, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(31, 41, 55);
    doc.text(`For ${supplier}`, 40, y + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 113, 108);
    doc.text('Authorized Signatory · Commercial & Estimation', 40, y + 30);
    doc.text(
      `Terms: ${incoterm} · ${paymentTerms} · Tax ${taxPct}% · Valid ${validityDays} days${quoteNotes ? ` · ${quoteNotes}` : ''}`,
      40,
      816
    );

    const safePart = (partInfo.partNo || 'Quote').replace(/[^a-zA-Z0-9_-]/g, '_');
    doc.save(`${quoteNo}_Rev${rfqRevision}_${safePart}.pdf`);
    onToast(`Downloaded Customer Quote PDF (${quoteNo}_Rev${rfqRevision}_${safePart}.pdf)`);
  }

  async function handleConvertToPo() {
    if (!activeBreakdown || !activeBreakdown.atp) {
      onError('Add at least one machining operation before converting to PO.');
      return;
    }
    if (!partInfo.customerName.trim() || !partInfo.partNo.trim()) {
      onError('Please enter Customer Name and Part No. before converting to a PO.');
      return;
    }
    if (rfqStatus === 'draft') {
      const proceed = window.confirm(
        `${quoteNo} is still in Draft status (not marked Sent to customer yet). Convert directly to a Confirmed PO and mark as Won?`
      );
      if (!proceed) return;
    }
    setConvertingPo(true);
    try {
      const poNumber = quoteNo.replace(/^RFQ/i, 'PO');
      await confirmPurchaseOrderAndSchedule({
        companyKey,
        poNumber,
        customerName: partInfo.customerName.trim(),
        partNo: partInfo.partNo.trim(),
        partName: partInfo.partName.trim() || partInfo.partNo.trim(),
        quantity: rfqQty,
        materialSpec: partInfo.material || 'SAE 1035',
        materialLeadDays,
        outsourceDays,
        priority: 'normal',
        notes: `Converted from ${quoteNo} Rev ${rfqRevision} · Quoted ${fmtMoney(activeBreakdown.unitPrice)}/pc (Grand Total ${fmtMoney(activeBreakdown.grandTotal)} incl. ${taxPct}% tax).`,
        simulation: activeBreakdown.atp,
      });
      await handleSaveQuote(false, 'won');
      onToast(`Converted ${quoteNo} → ${poNumber}, marked Won & scheduled in Factory OS!`);
      onConvertedToPo();
    } catch (err: any) {
      onError(err?.message || 'Failed to convert quote to PO');
    } finally {
      setConvertingPo(false);
    }
  }

  function updateOp(id: string, patch: Partial<RfqOperationEstimate>) {
    setOperations((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }

  function addOperation() {
    const nextNo = String((operations.length + 2) * 10);
    setOperations((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        opNo: nextNo,
        operationName: 'Secondary CNC Operation',
        machineType: 'VMC / Drilling',
        estSetupMins: 30,
        estCycleMinsPerPc: 5,
        toolingNote: '',
        outsourced: false,
      },
    ]);
  }

  function addRisk() {
    setDfmRisks((prev) => [
      ...prev,
      {
        severity: 'medium',
        feature: 'New DFM Check',
        risk: 'Describe tolerance, tooling, or fixture risk.',
        recommendation: 'Recommended machining or inspection control.',
      },
    ]);
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-gradient-to-br from-[#FAF7F2] via-[#F6F0E7] to-[#EFE7DA] text-[#1F242D]">
      {/* Hidden File Input (supports multi-page PDF or up to 5 images) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void handleFileUpload(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Glass Header */}
      <div className="shrink-0 border-b border-white/70 bg-white/55 px-4 py-3 backdrop-blur-xl md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#C26D3A] to-[#D9824E] text-white shadow-md shadow-[#C26D3A]/20">
              <ReceiptText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-[#1F242D]">
                  RFQ Quote Agent · {companyName}
                </h1>
                <span className="rounded-full border border-[#C26D3A]/25 bg-[#C26D3A]/10 px-2.5 py-0.5 text-[10px] font-semibold text-[#A35629]">
                  Multi-Page DFM + Live Capacity
                </span>
                {factoryState && (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50/90 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    {factoryState.machines.length} Machines · {factoryState.benchmarks.length} Benchmarks
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6B7280]">
                Upload up to 5 drawing sheets (PDF/PNG) for grounded DFM review, NRE + GST costing, revision tracking &amp; capacity-verified ship dates.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={analyzing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#C26D3A] to-[#D9824E] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 disabled:opacity-50"
            >
              {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload Drawing (1–5 pgs)
            </button>

            <button
              type="button"
              onClick={() => setPipelineOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/90 bg-white/85 px-3 py-2 text-xs font-semibold text-[#374151] shadow-2xs transition hover:bg-white"
            >
              <FolderKanban className="h-3.5 w-3.5 text-[#C26D3A]" />
              Saved RFQs ({savedRfqs.length})
            </button>

            {hasQuote && (
              <>
                <button
                  type="button"
                  disabled={savingRfq}
                  onClick={() => void handleSaveQuote(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/90 px-3 py-2 text-xs font-semibold text-emerald-800 shadow-2xs transition hover:bg-emerald-100 disabled:opacity-50"
                >
                  {savingRfq ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {activeRfqId ? `Update Rev ${rfqRevision}` : 'Save Quote'}
                </button>
                {activeRfqId && (
                  <button
                    type="button"
                    disabled={savingRfq}
                    onClick={() => void handleSaveQuote(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/90 bg-white/85 px-2.5 py-2 text-xs font-semibold text-[#374151] shadow-2xs hover:bg-white"
                    title="Save as next revision (keeps previous revision in history)"
                  >
                    <CopyPlus className="h-3.5 w-3.5 text-[#C26D3A]" />
                    New Rev
                  </button>
                )}
              </>
            )}

            {drawingPages.length > 0 && (
              <button
                type="button"
                disabled={analyzing}
                onClick={() => void runAnalysisOnPages(drawingPages)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/90 bg-white/80 px-2.5 py-2 text-xs font-semibold text-[#374151] shadow-2xs transition hover:bg-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#C26D3A] ${analyzing ? 'animate-spin' : ''}`} />
                Re-Analyze
              </button>
            )}

            {!hasQuote && (
              <button
                type="button"
                disabled={analyzing}
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/90 bg-white/80 px-3 py-2 text-xs font-semibold text-[#374151] shadow-2xs transition hover:bg-white"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#C26D3A]" />
                Sample RFQ
              </button>
            )}

            {hasQuote && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1 rounded-xl border border-white/90 bg-white/70 px-2.5 py-2 text-xs font-medium text-[#6B7280] hover:bg-white hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Body: single-screen locked on desktop (lg+) with independently scrollable columns */}
      <div className={`min-h-0 flex-1 overflow-y-auto p-4 ${hasQuote && !analyzing ? 'lg:overflow-hidden lg:p-4' : 'md:p-6'}`}>
        {analyzing ? (
          <div className={`${GLASS_CARD} mx-auto flex max-w-xl flex-col items-center justify-center p-12 text-center`}>
            <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#C26D3A]/10 text-[#C26D3A]">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
            <h2 className="mt-4 text-base font-bold text-[#1F242D]">
              Analyzing {drawingPages.length > 1 ? `All ${drawingPages.length} Sheets` : 'Drawing'} for DFM &amp; Costing…
            </h2>
            <p className="mt-1.5 max-w-md text-xs text-[#6B7280]">
              Checking tolerances, GD&amp;T, threads, cavities, and grounding cycle times against your Factory OS machines &amp; calibrated shop-floor benchmarks.
            </p>
          </div>
        ) : !hasQuote ? (
          <div className="mx-auto max-w-3xl space-y-5 py-6">
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleFileUpload(e.dataTransfer.files);
              }}
              className={`${GLASS_CARD} flex cursor-pointer flex-col items-center justify-center border-2 border-dashed border-[#C26D3A]/35 p-12 text-center transition hover:border-[#C26D3A] hover:bg-white/90`}
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-[#C26D3A]/15 to-[#D9824E]/20 text-[#C26D3A]">
                <Upload className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-[#1F242D]">
                Turn Customer RFQs into Ready Quotes in Minutes
              </h2>
              <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[#6B7280]">
                Drop a single or multi-page 2D engineering drawing (PDF up to 5 pages, PNG, or JPG). The Quote Agent combines all sheets for DFM risk review, grounds cycle times in your live Factory OS benchmarks, computes NRE + GST + multi-qty breaks, and saves revisions to Supabase.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <span className="rounded-xl bg-gradient-to-r from-[#C26D3A] to-[#D9824E] px-4 py-2 text-xs font-semibold text-white shadow-sm">
                  Select Drawing File(s)
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLoadSample();
                  }}
                  className="rounded-xl border border-[#E5DDD2] bg-white/90 px-4 py-2 text-xs font-semibold text-[#374151] hover:bg-white"
                >
                  Try Instant Sample RFQ
                </button>
                {savedRfqs.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPipelineOpen(true);
                    }}
                    className="rounded-xl border border-[#C26D3A]/30 bg-[#C26D3A]/10 px-4 py-2 text-xs font-semibold text-[#A35629] hover:bg-[#C26D3A]/15"
                  >
                    Open Saved RFQs ({savedRfqs.length})
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  icon: ShieldAlert,
                  title: 'Multi-Page DFM Review',
                  desc: 'Reads up to 5 sheets together so sections, cavities & tight ISO fits are never missed.',
                },
                {
                  icon: Cpu,
                  title: 'Benchmark-Grounded Costing',
                  desc: 'Links live Factory OS hourly rates, calibrated worker times, NRE tooling & GST.',
                },
                {
                  icon: Calendar,
                  title: 'Saved Pipeline → Live PO',
                  desc: 'Track Draft/Sent/Won revisions in Supabase and convert won quotes to POs in 1 click.',
                },
              ].map((card) => (
                <div key={card.title} className={`${GLASS_CARD} p-4`}>
                  <card.icon className="h-5 w-5 text-[#C26D3A]" />
                  <h3 className="mt-2 text-xs font-bold text-[#1F242D]">{card.title}</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#6B7280]">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-12">
            {/* LEFT COLUMN: Drawing Preview + Part Metadata + DFM Risks */}
            <div className="space-y-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1 lg:col-span-4">
              {drawingPages.length > 0 && (
                <div className={`${GLASS_CARD} overflow-hidden p-3`}>
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[#374151]">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#C26D3A]" />
                      <span className="truncate">{drawingFileName || 'Uploaded Drawing'}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-[#FAF7F2] px-2 py-0.5 text-[10px] text-[#6B7280]">
                      {drawingPages.length} sheet{drawingPages.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-[#E7DFD3] bg-white">
                    <img
                      src={drawingPages[activePreviewPage] || drawingPages[0]}
                      alt={`Uploaded RFQ Drawing Sheet ${activePreviewPage + 1}`}
                      className="max-h-52 w-full object-contain"
                    />
                  </div>
                  {drawingPages.length > 1 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {drawingPages.map((_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActivePreviewPage(idx)}
                          className={`rounded-lg px-2.5 py-1 text-[10px] font-bold transition ${
                            idx === activePreviewPage
                              ? 'bg-[#C26D3A] text-white'
                              : 'bg-[#FAF7F2] text-[#4B5563] hover:bg-[#EFE7DA]'
                          }`}
                        >
                          Sheet {idx + 1}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Part & RFQ Info */}
              <div className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                    <Layers className="h-3.5 w-3.5 text-[#C26D3A]" />
                    Part &amp; RFQ Metadata
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={rfqStatus}
                      onChange={(e) => setRfqStatus(e.target.value as MfgRfqStatus)}
                      className="rounded-full border border-[#E5DDD2] bg-white px-2 py-0.5 text-[10px] font-bold text-[#374151]"
                    >
                      {RFQ_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={partInfo.complexity}
                      onChange={(e) =>
                        setPartInfo({
                          ...partInfo,
                          complexity: e.target.value as 'Low' | 'Medium' | 'High',
                        })
                      }
                      aria-label="Part complexity"
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        partInfo.complexity === 'High'
                          ? 'bg-rose-100 text-rose-700'
                          : partInfo.complexity === 'Low'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">
                      Quote No. (Rev {rfqRevision})
                    </label>
                    <input
                      value={quoteNo}
                      onChange={(e) => setQuoteNo(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-[#1F242D]"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="col-span-2">
                      <label className="text-[10px] font-semibold text-[#6B7280]">Part No.</label>
                      <input
                        value={partInfo.partNo}
                        onChange={(e) => setPartInfo({ ...partInfo, partNo: e.target.value })}
                        className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2 py-1.5 text-xs font-semibold text-[#1F242D]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-semibold text-[#6B7280]">Drg Rev</label>
                      <input
                        value={partInfo.drawingRev}
                        onChange={(e) => setPartInfo({ ...partInfo, drawingRev: e.target.value })}
                        className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2 py-1.5 text-center text-xs font-semibold text-[#1F242D]"
                      />
                    </div>
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-semibold text-[#6B7280]">Part Name</label>
                    <input
                      value={partInfo.partName}
                      onChange={(e) => setPartInfo({ ...partInfo, partName: e.target.value })}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs text-[#1F242D]"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-semibold text-[#6B7280]">Customer Name</label>
                    <input
                      value={partInfo.customerName}
                      placeholder="e.g. Wipro Infrastructure / Caterpillar"
                      onChange={(e) => setPartInfo({ ...partInfo, customerName: e.target.value })}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs text-[#1F242D]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Material</label>
                    <input
                      value={partInfo.material}
                      onChange={(e) => setPartInfo({ ...partInfo, material: e.target.value })}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs text-[#1F242D]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Raw Weight (kg)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={partInfo.weightKg}
                      onChange={(e) =>
                        setPartInfo({ ...partInfo, weightKg: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-[#1F242D]"
                    />
                  </div>
                </div>
              </div>

              {/* DFM Risk Review */}
              <div className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                    <ShieldAlert className="h-3.5 w-3.5 text-[#C26D3A]" />
                    DFM &amp; Machining Risks ({dfmRisks.length})
                  </h2>
                  <button
                    type="button"
                    onClick={addRisk}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5DDD2] bg-white/90 px-2 py-1 text-[10px] font-semibold text-[#374151] hover:bg-white"
                  >
                    <Plus className="h-3 w-3" />
                    Add
                  </button>
                </div>

                <div className="space-y-2.5">
                  {dfmRisks.map((risk, idx) => {
                    const styles =
                      risk.severity === 'high'
                        ? 'border-rose-200/90 bg-rose-50/75 text-rose-900'
                        : risk.severity === 'low'
                          ? 'border-emerald-200/90 bg-emerald-50/75 text-emerald-900'
                          : 'border-amber-200/90 bg-amber-50/75 text-amber-950';
                    const badge =
                      risk.severity === 'high'
                        ? 'bg-rose-600 text-white'
                        : risk.severity === 'low'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-500 text-white';
                    return (
                      <div key={idx} className={`rounded-2xl border p-3 space-y-1.5 ${styles}`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <select
                              value={risk.severity}
                              onChange={(e) =>
                                setDfmRisks((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, severity: e.target.value as RfqDfmRisk['severity'] } : r
                                  )
                                )
                              }
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${badge}`}
                            >
                              <option value="high">HIGH</option>
                              <option value="medium">MEDIUM</option>
                              <option value="low">LOW</option>
                            </select>
                            <input
                              value={risk.feature}
                              onChange={(e) =>
                                setDfmRisks((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, feature: e.target.value } : r))
                                )
                              }
                              placeholder="Feature / tolerance"
                              className="min-w-0 flex-1 rounded-lg bg-white/60 px-2 py-0.5 text-xs font-bold outline-none focus:bg-white"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setDfmRisks((prev) => prev.filter((_, i) => i !== idx))}
                            className="opacity-50 hover:opacity-100"
                            title="Remove risk"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={risk.risk}
                          onChange={(e) =>
                            setDfmRisks((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, risk: e.target.value } : r))
                            )
                          }
                          placeholder="Manufacturing / machining risk…"
                          className="w-full resize-none rounded-lg bg-white/55 px-2 py-1 text-[11px] leading-snug outline-none focus:bg-white"
                        />
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <input
                            value={risk.recommendation}
                            onChange={(e) =>
                              setDfmRisks((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, recommendation: e.target.value } : r))
                              )
                            }
                            placeholder="Recommended tooling / fixture / inspection control…"
                            className="min-w-0 flex-1 rounded-lg bg-white/55 px-2 py-1 text-[11px] font-medium outline-none focus:bg-white"
                          />
                        </div>
                      </div>
                    );
                  })}
                  {dfmRisks.length === 0 && (
                    <div className="rounded-xl border border-dashed border-[#E5DDD2] p-4 text-center text-xs text-[#6B7280]">
                      No DFM risks flagged.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* CENTER COLUMN: Machining Operations + Costing + NRE + Commercial Terms */}
            <div className="space-y-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1 lg:col-span-4">
              {/* Operations & Cycle Time Table */}
              <div className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h2 className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                      <Wrench className="h-3.5 w-3.5 text-[#C26D3A]" />
                      Machining Routing &amp; Rates ({operations.length})
                    </h2>
                    <p className="text-[10px] text-[#6B7280]">
                      Auto-linked to live Factory OS machine hourly rates
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addOperation}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#C26D3A]/10 px-2.5 py-1 text-[11px] font-semibold text-[#A35629] hover:bg-[#C26D3A]/20"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Op
                  </button>
                </div>

                <div className="space-y-2.5">
                  {operations.map((op) => {
                    const { rate, machine } = getHourlyRate(op);
                    return (
                      <div
                        key={op.id}
                        className="rounded-2xl border border-[#ECE4D9] bg-white/85 p-3 shadow-2xs"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            value={op.opNo}
                            onChange={(e) => updateOp(op.id, { opNo: e.target.value })}
                            className="w-12 rounded-lg border border-[#E5DDD2] bg-[#FAF7F2] px-2 py-1 text-center text-xs font-bold text-[#1F242D]"
                            title="Op No"
                          />
                          <input
                            value={op.operationName}
                            onChange={(e) => updateOp(op.id, { operationName: e.target.value })}
                            className="min-w-0 flex-1 rounded-lg border border-[#E5DDD2] bg-white px-2 py-1 text-xs font-semibold text-[#1F242D]"
                          />
                          <button
                            type="button"
                            onClick={() => setOperations((prev) => prev.filter((o) => o.id !== op.id))}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Remove operation"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <label className="text-[10px] font-medium text-[#6B7280]">Machine Type</label>
                            <select
                              value={op.machineType}
                              onChange={(e) => updateOp(op.id, { machineType: e.target.value })}
                              className="mt-0.5 w-full rounded-lg border border-[#E5DDD2] bg-white px-2 py-1 text-[11px] font-medium text-[#1F242D]"
                            >
                              {MACHINE_TYPES.map((mt) => (
                                <option key={mt} value={mt}>
                                  {mt}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#6B7280]">
                              Rate ({sym}/hr){machine ? ` · ${machine.machine_code}` : ''}
                            </label>
                            <input
                              type="number"
                              min="0"
                              value={rate}
                              onChange={(e) =>
                                setRateOverrides((prev) => ({
                                  ...prev,
                                  [op.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="mt-0.5 w-full rounded-lg border border-[#E5DDD2] bg-white px-2 py-1 text-[11px] font-semibold text-[#1F242D]"
                            />
                          </div>
                        </div>

                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <label className="text-[10px] font-medium text-[#6B7280]">Setup (mins)</label>
                            <input
                              type="number"
                              min="0"
                              value={op.estSetupMins}
                              onChange={(e) =>
                                updateOp(op.id, { estSetupMins: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="mt-0.5 w-full rounded-lg border border-[#E5DDD2] bg-white px-2 py-1 text-[11px] font-semibold"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-[#6B7280]">Cycle (min/pc)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              value={op.estCycleMinsPerPc}
                              onChange={(e) =>
                                updateOp(op.id, {
                                  estCycleMinsPerPc: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="mt-0.5 w-full rounded-lg border border-[#E5DDD2] bg-white px-2 py-1 text-[11px] font-semibold"
                            />
                          </div>
                        </div>

                        <div className="mt-2 flex items-center gap-2">
                          <input
                            value={op.toolingNote}
                            onChange={(e) => updateOp(op.id, { toolingNote: e.target.value })}
                            placeholder="Tooling / fixture note (e.g. CNMG + boring bar)…"
                            className="min-w-0 flex-1 rounded-lg border border-[#E5DDD2] bg-[#FAF7F2]/70 px-2 py-1 text-[10px] text-[#374151] outline-none focus:bg-white"
                          />
                          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[10px] font-semibold text-[#6B7280]">
                            <input
                              type="checkbox"
                              checked={op.outsourced}
                              onChange={(e) => updateOp(op.id, { outsourced: e.target.checked })}
                              className="h-3 w-3 accent-[#C26D3A]"
                            />
                            Outsource
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Costing & Lead-Time Inputs */}
              <div className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                    Costing &amp; Lead-Time Inputs
                  </h2>
                  <div className="inline-flex rounded-xl border border-[#E5DDD2] bg-[#FAF7F2] p-0.5 text-[11px] font-semibold">
                    {(['INR', 'USD'] as const).map((cur) => (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => {
                          if (cur === currency) return;
                          const rate = Math.max(1, fxRate || 84);
                          const factor = cur === 'USD' ? 1 / rate : rate;
                          setCurrency(cur);
                          setMaterialRatePerKg(+(materialRatePerKg * factor).toFixed(2));
                          setOutsourceCostPerPc(+(outsourceCostPerPc * factor).toFixed(2));
                          setToolingCostPerPc(+(toolingCostPerPc * factor).toFixed(2));
                          setPackagingPerPc(+(packagingPerPc * factor).toFixed(2));
                          setFixtureCost(Math.round(fixtureCost * factor));
                          setDieCost(Math.round(dieCost * factor));
                          setGaugeCost(Math.round(gaugeCost * factor));
                          setPpapFee(Math.round(ppapFee * factor));
                          setTaxPct(cur === 'USD' ? 0 : 18);
                          setRateOverrides({});
                        }}
                        className={`rounded-lg px-2.5 py-0.5 transition ${
                          currency === cur ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#6B7280]'
                        }`}
                      >
                        {cur === 'INR' ? '₹ INR' : '$ USD'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">
                      Material Rate ({sym}/kg)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={materialRatePerKg}
                      onChange={(e) => setMaterialRatePerKg(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Scrap Allowance (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      value={scrapAllowancePct}
                      onChange={(e) => setScrapAllowancePct(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">
                      Outsource / HT ({sym}/pc)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={outsourceCostPerPc}
                      onChange={(e) => setOutsourceCostPerPc(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">
                      Tooling &amp; Consumables ({sym}/pc)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={toolingCostPerPc}
                      onChange={(e) => setToolingCostPerPc(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">
                      Packing &amp; QA ({sym}/pc)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={packagingPerPc}
                      onChange={(e) => setPackagingPerPc(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Target Margin (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={marginPct}
                      onChange={(e) => setMarginPct(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Material Lead (days)</label>
                    <input
                      type="number"
                      min="0"
                      value={materialLeadDays}
                      onChange={(e) => setMaterialLeadDays(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Outsource / HT (days)</label>
                    <input
                      type="number"
                      min="0"
                      value={outsourceDays}
                      onChange={(e) => setOutsourceDays(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* One-Time NRE & Commercial Terms */}
              <div className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                    One-Time NRE &amp; Commercial Terms
                  </h2>
                  <div className="inline-flex rounded-xl border border-[#E5DDD2] bg-[#FAF7F2] p-0.5 text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setNreMode('upfront')}
                      className={`rounded-lg px-2 py-0.5 transition ${
                        nreMode === 'upfront' ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#6B7280]'
                      }`}
                    >
                      Upfront
                    </button>
                    <button
                      type="button"
                      onClick={() => setNreMode('amortized')}
                      className={`rounded-lg px-2 py-0.5 transition ${
                        nreMode === 'amortized' ? 'bg-white text-[#C26D3A] shadow-2xs' : 'text-[#6B7280]'
                      }`}
                    >
                      Amortize
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Fixture / Jig ({sym})</label>
                    <input
                      type="number"
                      min="0"
                      value={fixtureCost}
                      onChange={(e) => setFixtureCost(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Forging Die ({sym})</label>
                    <input
                      type="number"
                      min="0"
                      value={dieCost}
                      onChange={(e) => setDieCost(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Special Gauges ({sym})</label>
                    <input
                      type="number"
                      min="0"
                      value={gaugeCost}
                      onChange={(e) => setGaugeCost(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">PPAP L3 / CMM ({sym})</label>
                    <input
                      type="number"
                      min="0"
                      value={ppapFee}
                      onChange={(e) => setPpapFee(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">GST / Tax (%)</label>
                    <input
                      type="number"
                      min="0"
                      max="40"
                      value={taxPct}
                      onChange={(e) => setTaxPct(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">HSN Code</label>
                    <input
                      value={hsnCode}
                      onChange={(e) => setHsnCode(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Incoterms</label>
                    <select
                      value={incoterm}
                      onChange={(e) => setIncoterm(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2 py-1.5 text-xs font-medium"
                    >
                      {INCOTERMS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Payment Terms</label>
                    <select
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value)}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2 py-1.5 text-xs font-medium"
                    >
                      {PAYMENT_TERMS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">FX Rate (₹ / $)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      value={fxRate}
                      onChange={(e) => setFxRate(Math.max(1, Number(e.target.value) || 84))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-[#6B7280]">Quote Validity (days)</label>
                    <input
                      type="number"
                      min="1"
                      value={validityDays}
                      onChange={(e) => setValidityDays(Math.max(1, Number(e.target.value) || 30))}
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-semibold text-[#6B7280]">Special Notes / PDF Remarks</label>
                    <input
                      value={quoteNotes}
                      onChange={(e) => setQuoteNotes(e.target.value)}
                      placeholder="e.g. Forging MTC & PPAP Level 3 included…"
                      className="mt-0.5 w-full rounded-xl border border-[#E5DDD2] bg-white/90 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: Live Quote Summary, Price Breaks, ATP Ship Date & Actions */}
            <div className="space-y-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1 lg:col-span-4">
              {activeBreakdown && (
                <>
                  {/* Hero Quote Card */}
                  <div className={`${GLASS_CARD} relative overflow-hidden p-5`}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-bold tracking-wider text-[#C26D3A] uppercase">
                          Customer-Ready Quote · Rev {rfqRevision}
                        </span>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="text-3xl font-extrabold tracking-tight text-[#1F242D]">
                            {fmtMoney(activeBreakdown.unitPrice)}
                          </span>
                          <span className="text-xs font-medium text-[#6B7280]">/ piece</span>
                        </div>
                      </div>

                      <div className="w-24">
                        <label className="text-[10px] font-semibold text-[#6B7280]">RFQ Qty</label>
                        <input
                          type="number"
                          min="1"
                          value={rfqQty}
                          onChange={(e) => setRfqQty(Math.max(1, Number(e.target.value) || 1))}
                          className="mt-0.5 w-full rounded-xl border border-[#C26D3A]/35 bg-white px-2.5 py-1.5 text-center text-sm font-bold text-[#1F242D]"
                        />
                      </div>
                    </div>

                    {/* Commercial Totals Breakdown */}
                    <div className="mt-3 space-y-1 rounded-2xl border border-[#ECE4D9] bg-[#FAF7F2]/90 p-3 text-xs">
                      <div className="flex justify-between text-[#4B5563]">
                        <span>Parts Subtotal ({activeBreakdown.qty} pcs)</span>
                        <span className="font-semibold text-[#1F242D]">{fmtMoney(activeBreakdown.partsTotal)}</span>
                      </div>
                      {activeBreakdown.upfrontNreTotal > 0 && (
                        <div className="flex justify-between text-[#4B5563]">
                          <span>One-Time NRE (Upfront)</span>
                          <span className="font-semibold text-[#1F242D]">
                            {fmtMoney(activeBreakdown.upfrontNreTotal)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-[#4B5563]">
                        <span>GST / Tax ({taxPct}%)</span>
                        <span className="font-semibold text-[#1F242D]">{fmtMoney(activeBreakdown.taxAmount)}</span>
                      </div>
                      <div className="flex justify-between border-t border-[#E5DDD2] pt-1.5 text-sm font-extrabold text-[#1F242D]">
                        <span>Grand Total</span>
                        <span className="text-[#C26D3A]">{fmtMoney(activeBreakdown.grandTotal)}</span>
                      </div>
                    </div>

                    {/* Live Capacity-Verified Delivery */}
                    <div className="mt-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/75 p-3">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800">
                          <Calendar className="h-3.5 w-3.5" />
                          Capacity-Verified Ship Date
                        </span>
                        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          {fmtDate(activeBreakdown.atp?.estimatedShipDate)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-emerald-900/80">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {activeBreakdown.atp?.totalMachiningHours ?? 0}h machining
                        </span>
                        {activeBreakdown.atp && activeBreakdown.atp.daysSavedByAi > 0 && (
                          <span className="font-semibold text-emerald-700">
                            Dynamic routing saves {activeBreakdown.atp.daysSavedByAi}d
                          </span>
                        )}
                        {loadingFactory && <span>Syncing machines…</span>}
                      </div>
                    </div>

                    {/* Primary CTAs */}
                    <div className="mt-4 grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadQuotePdf}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#E5DDD2] bg-white px-4 py-2.5 text-xs font-bold text-[#1F242D] shadow-2xs transition hover:bg-[#FAF7F2]"
                      >
                        <Download className="h-4 w-4 text-[#C26D3A]" />
                        Download Customer Quote (.pdf)
                      </button>
                      <button
                        type="button"
                        disabled={convertingPo}
                        onClick={() => void handleConvertToPo()}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2E9E5B] to-[#34C759] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:brightness-105 disabled:opacity-50"
                      >
                        {convertingPo ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ArrowRight className="h-4 w-4" />
                        )}
                        Convert Quote → Confirmed PO (Factory OS)
                      </button>
                    </div>
                  </div>

                  {/* Per-Piece Cost Waterfall */}
                  <div className={`${GLASS_CARD} p-4`}>
                    <h3 className="mb-3 text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                      Per-Piece Cost Waterfall ({activeBreakdown.qty} pcs)
                    </h3>
                    <div className="space-y-2.5 text-xs">
                      {[
                        {
                          label: 'Raw Material + Scrap',
                          value: activeBreakdown.materialPerPc,
                          color: 'bg-[#C26D3A]',
                        },
                        {
                          label: 'CNC Machining Cycle',
                          value: activeBreakdown.machiningPerPc,
                          color: 'bg-sky-500',
                        },
                        {
                          label: 'Setup Amortized',
                          value: activeBreakdown.setupPerPc,
                          color: 'bg-indigo-500',
                        },
                        {
                          label:
                            nreMode === 'amortized'
                              ? 'Extras + Amortized NRE'
                              : 'Outsource + Tooling + Packing',
                          value: activeBreakdown.extrasPerPc + activeBreakdown.amortizedNrePerPc,
                          color: 'bg-amber-500',
                        },
                        {
                          label: `Profit Margin (${marginPct}%)`,
                          value: activeBreakdown.marginPerPc,
                          color: 'bg-emerald-500',
                        },
                      ].map((row) => {
                        const pct =
                          activeBreakdown.unitPrice > 0
                            ? Math.min(100, Math.round((row.value / activeBreakdown.unitPrice) * 100))
                            : 0;
                        return (
                          <div key={row.label}>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-[#4B5563]">{row.label}</span>
                              <span className="font-bold text-[#1F242D]">
                                {fmtMoney(row.value)}{' '}
                                <span className="font-normal text-[#9CA3AF]">({pct}%)</span>
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#EFE7DA]">
                              <div className={`h-full rounded-full ${row.color}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Multi-Quantity Price Breaks */}
                  <div className={`${GLASS_CARD} p-4`}>
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold tracking-wide text-[#1F242D] uppercase">
                        Multi-Qty Price Breaks
                      </h3>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="1"
                          value={newBreakInput}
                          onChange={(e) => setNewBreakInput(e.target.value)}
                          placeholder="+ Qty"
                          className="w-16 rounded-lg border border-[#E5DDD2] bg-white px-2 py-0.5 text-[10px] font-semibold outline-none focus:border-[#C26D3A]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const n = Math.round(Number(newBreakInput));
                            if (n > 0 && !customBreakQtys.includes(n)) {
                              setCustomBreakQtys((prev) => [...prev, n].sort((a, b) => a - b));
                            }
                            setNewBreakInput('');
                          }}
                          className="rounded-lg bg-[#C26D3A]/15 px-2 py-0.5 text-[10px] font-bold text-[#A35629] hover:bg-[#C26D3A]/25"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {breakQuotes.map((bq) => {
                        const isSelected = bq.qty === rfqQty;
                        const canRemove = customBreakQtys.includes(bq.qty) && customBreakQtys.length > 1;
                        return (
                          <div
                            key={bq.qty}
                            className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 transition ${
                              isSelected
                                ? 'border-[#C26D3A] bg-[#C26D3A]/10 shadow-2xs'
                                : 'border-[#ECE4D9] bg-white/80 hover:bg-white'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setRfqQty(bq.qty)}
                              className="flex min-w-0 flex-1 items-center justify-between text-left"
                            >
                              <div>
                                <div className="text-xs font-bold text-[#1F242D]">{bq.qty} pcs</div>
                                <div className="text-[10px] text-[#6B7280]">
                                  Ship: {fmtDate(bq.atp?.estimatedShipDate)} · {bq.atp?.totalMachiningHours ?? 0}h
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-xs font-extrabold text-[#C26D3A]">
                                  {fmtMoney(bq.unitPrice)} /pc
                                </div>
                                <div className="text-[10px] font-medium text-[#4B5563]">
                                  Grand {fmtMoney(bq.grandTotal)}
                                </div>
                              </div>
                            </button>
                            {canRemove && (
                              <button
                                type="button"
                                onClick={() => setCustomBreakQtys((prev) => prev.filter((q) => q !== bq.qty))}
                                className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                title="Remove price break"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {factoryState && factoryState.machines.length === 0 && (
                      <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-amber-50 p-2.5 text-[11px] text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Add machines in Factory OS to calculate live shop-floor ship dates.
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Saved RFQs Pipeline Slide-Over Drawer */}
      {pipelineOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[2px]"
          onClick={() => setPipelineOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-[#FAF7F2] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E5DDD2] bg-white/85 px-4 py-3.5 backdrop-blur-xl">
              <div>
                <h2 className="text-sm font-bold text-[#1F242D]">Saved RFQ Pipeline</h2>
                <p className="text-[11px] text-[#6B7280]">
                  Company-isolated quotes &amp; revisions stored in Supabase.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPipelineOpen(false)}
                className="rounded-xl p-1.5 text-[#6B7280] hover:bg-[#EFE7DA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
              {savedRfqs.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E5DDD2] bg-white/60 p-6 text-center">
                  <FolderKanban className="h-7 w-7 text-[#C26D3A]/50" />
                  <p className="mt-2 text-xs font-bold text-[#374151]">No Saved RFQs Yet</p>
                  <p className="mt-1 text-[11px] text-[#6B7280]">
                    Analyze a drawing (or load the sample RFQ) and click <strong>Save Quote</strong>.
                  </p>
                </div>
              ) : (
                savedRfqs.map((rec) => {
                  const statusMeta =
                    RFQ_STATUSES.find((s) => s.value === rec.status) || RFQ_STATUSES[0];
                  const cSym = rec.currency === 'USD' ? '$' : '₹';
                  return (
                    <div
                      key={rec.id}
                      className="rounded-2xl border border-white/90 bg-white/85 p-3.5 shadow-sm transition hover:border-[#C26D3A]/40"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-extrabold text-[#1F242D]">
                              {rec.quote_no}
                            </span>
                            <span className="rounded bg-[#FAF7F2] px-1.5 py-0.5 text-[10px] font-bold text-[#6B7280]">
                              Rev {rec.revision}
                            </span>
                            <select
                              value={rec.status}
                              onChange={async (e) => {
                                const next = e.target.value as MfgRfqStatus;
                                try {
                                  await updateMfgRfqStatus(rec.id, next);
                                  await refreshSavedRfqs();
                                  if (rec.id === activeRfqId) setRfqStatus(next);
                                } catch (err: any) {
                                  onError(err?.message || 'Failed to update status');
                                }
                              }}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusMeta.cls}`}
                            >
                              {RFQ_STATUSES.map((s) => (
                                <option key={s.value} value={s.value}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="mt-1 truncate text-xs font-semibold text-[#374151]">
                            {rec.part_no} · {rec.part_name || 'CNC Part'}
                          </div>
                          <div className="truncate text-[11px] text-[#6B7280]">
                            {rec.customer_name || 'No customer'} · {rec.rfq_qty} pcs
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-bold text-[#C26D3A]">
                              Unit: {cSym}{Number(rec.unit_price || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}/pc
                            </span>
                            <span className="text-[#4B5563]">
                              Grand Total: <strong>{cSym}{Number(rec.total_price || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                              {Number(rec.nre_total || 0) > 0 ? ` (incl. NRE & tax)` : ` (incl. tax)`}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedRfq(rec)}
                            className="rounded-xl bg-[#C26D3A] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:brightness-105"
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = window.confirm(
                                `Permanently delete ${rec.quote_no} Rev ${rec.revision} (${rec.part_no || rec.part_name || 'RFQ'})?`
                              );
                              if (!ok) return;
                              try {
                                await deleteMfgRfq(rec.id);
                                if (rec.id === activeRfqId) setActiveRfqId(null);
                                await refreshSavedRfqs();
                                onToast(`Deleted ${rec.quote_no} Rev ${rec.revision}`);
                              } catch (err: any) {
                                onError(err?.message || 'Failed to delete RFQ');
                              }
                            }}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="Delete RFQ"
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
};
