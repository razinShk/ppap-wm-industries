import { createClient } from '@supabase/supabase-js';
import type {
  BalloonItem,
  DrawingHeader,
  FmeaLibraryItem,
  InstrumentItem,
  PlantSettings,
  PfmeaRow,
  ProcessFlowStep,
  ProcessFlowTemplate,
  RawVisionDimension,
  ToolingLibraryItem,
} from '../types';
import { sanitizeCustomerName } from './engineeringRules';
import { logAiCall } from './adminTelemetry';
import { getSelectedAiModel } from './aiModels';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export async function callAutoBalloonFunction(payload: {
  mode: 'combined' | 'tile' | 'multi_page';
  imageDataUrl?: string;
  imageDataUrls?: string[];
  tileNote?: string;
}): Promise<{ data: any; raw?: string }> {
  const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-auto-balloon`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify({ ...payload, model: getSelectedAiModel(), action: 'start' }),
  });

  const startJson = await startRes.json();
  if (!startRes.ok) {
    throw new Error(startJson?.error || `Edge function failed (${startRes.status})`);
  }

  const predictionId = startJson.predictionId;
  if (!predictionId) {
    return startJson;
  }

  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 1800));
    const pollRes = await fetch(`${supabaseUrl}/functions/v1/ppap-auto-balloon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ action: 'poll', predictionId }),
    });
    const pollJson = await pollRes.json();
    if (!pollRes.ok) {
      throw new Error(pollJson?.error || `Prediction failed (${pollRes.status})`);
    }
    if (pollJson.status === 'succeeded') {
      return pollJson;
    }
  }

  throw new Error('Prediction timed out after 135 seconds');
}

export async function extractCombinedDrawing(
  fullImageDataUrl: string,
  tileNote?: string
): Promise<{ header: Partial<DrawingHeader>; dimensions: RawVisionDimension[] }> {
  const startedAt = Date.now();
  try {
    const res = await callAutoBalloonFunction({
      mode: 'combined',
      imageDataUrl: fullImageDataUrl,
      tileNote,
    });
    const d = res.data?.header || {};
    const dims = Array.isArray(res.data?.dimensions) ? res.data.dimensions : [];
    const validDims = dims.filter(
      (item: any) =>
        item &&
        Array.isArray(item.bbox) &&
        item.bbox.length === 4 &&
        typeof item.bbox[0] === 'number' &&
        (item.rawText || item.nominal)
    );

    logAiCall({
      featureName: 'Auto-Balloon Drawing (Combined)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      partNo: String(d.partNo || ''),
      partName: String(d.partName || ''),
      requestSummary: { mode: 'combined', imageBytes: fullImageDataUrl.length },
      responseSummary: {
        header: d,
        dimensionsCount: validDims.length,
        dimensions: validDims.slice(0, 30),
      },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });

    return {
      header: {
        partNo: String(d.partNo || ''),
        partName: String(d.partName || ''),
        modelNo: String(d.modelNo || ''),
        drawingRev: String(d.rev || '00'),
        revDate: String(d.revDate || ''),
        customerName: sanitizeCustomerName(d.customerName),
        material: String(d.material || ''),
        weightKg: String(d.weightKg || ''),
        generalTolDistance:
          typeof d.generalTolDistance === 'number' && Number.isFinite(d.generalTolDistance)
            ? d.generalTolDistance
            : null,
        generalTolAngle:
          typeof d.generalTolAngle === 'number' && Number.isFinite(d.generalTolAngle)
            ? d.generalTolAngle
            : null,
        generalTolReadable:
          typeof d.generalTolDistance === 'number' && Number.isFinite(d.generalTolDistance),
        notes: Array.isArray(d.notes) ? d.notes.map(String) : [],
      },
      dimensions: validDims,
    };
  } catch (err: any) {
    logAiCall({
      featureName: 'Auto-Balloon Drawing (Combined)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      requestSummary: { mode: 'combined', imageBytes: fullImageDataUrl.length },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export async function extractMultiPageDrawing(
  imageDataUrls: string[],
  tileNote?: string
): Promise<{ header: Partial<DrawingHeader>; dimensions: RawVisionDimension[] }> {
  const startedAt = Date.now();
  try {
    const res = await callAutoBalloonFunction({
      mode: 'multi_page',
      imageDataUrls: imageDataUrls.slice(0, 5),
      tileNote,
    });
    const d = res.data?.header || {};
    const dims = Array.isArray(res.data?.dimensions) ? res.data.dimensions : [];
    const validDims: RawVisionDimension[] = dims
      .filter(
        (item: any) =>
          item &&
          Array.isArray(item.bbox) &&
          item.bbox.length === 4 &&
          typeof item.bbox[0] === 'number' &&
          (item.rawText || item.nominal)
      )
      .map((item: any) => ({
        ...item,
        pageIndex:
          typeof item.pageIndex === 'number' && item.pageIndex >= 0
            ? Math.min(imageDataUrls.length - 1, Math.floor(item.pageIndex))
            : 0,
      }));

    logAiCall({
      featureName: 'Auto-Balloon Drawing (Multi-Page Single Call)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      partNo: String(d.partNo || ''),
      partName: String(d.partName || ''),
      requestSummary: { mode: 'multi_page', pageCount: imageDataUrls.length },
      responseSummary: {
        header: d,
        dimensionsCount: validDims.length,
        perPageCounts: imageDataUrls.map(
          (_, idx) => validDims.filter((x) => (x.pageIndex ?? 0) === idx).length
        ),
      },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });

    return {
      header: {
        partNo: String(d.partNo || ''),
        partName: String(d.partName || ''),
        modelNo: String(d.modelNo || ''),
        drawingRev: String(d.rev || '00'),
        revDate: String(d.revDate || ''),
        customerName: sanitizeCustomerName(d.customerName),
        material: String(d.material || ''),
        weightKg: String(d.weightKg || ''),
        generalTolDistance:
          typeof d.generalTolDistance === 'number' && Number.isFinite(d.generalTolDistance)
            ? d.generalTolDistance
            : null,
        generalTolAngle:
          typeof d.generalTolAngle === 'number' && Number.isFinite(d.generalTolAngle)
            ? d.generalTolAngle
            : null,
        generalTolReadable:
          typeof d.generalTolDistance === 'number' && Number.isFinite(d.generalTolDistance),
        notes: Array.isArray(d.notes) ? d.notes.map(String) : [],
      },
      dimensions: validDims,
    };
  } catch (err: any) {
    logAiCall({
      featureName: 'Auto-Balloon Drawing (Multi-Page Single Call)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      requestSummary: { mode: 'multi_page', pageCount: imageDataUrls.length },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export async function extractDimensionsFromTile(
  imageDataUrl: string,
  tileNote?: string
): Promise<RawVisionDimension[]> {
  const startedAt = Date.now();
  try {
    const res = await callAutoBalloonFunction({
      mode: 'tile',
      imageDataUrl,
      tileNote,
    });
    const dims = res.data?.dimensions;
    const validDims = Array.isArray(dims)
      ? dims.filter(
          (d: any) =>
            d &&
            Array.isArray(d.bbox) &&
            d.bbox.length === 4 &&
            typeof d.bbox[0] === 'number' &&
            (d.rawText || d.nominal)
        )
      : [];

    logAiCall({
      featureName: 'Auto-Balloon Drawing (Deep Tile)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      requestSummary: { mode: 'tile', tileNote },
      responseSummary: { dimensionsCount: validDims.length, dimensions: validDims.slice(0, 20) },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });

    return validDims;
  } catch (err: any) {
    logAiCall({
      featureName: 'Auto-Balloon Drawing (Deep Tile)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-auto-balloon',
      requestSummary: { mode: 'tile', tileNote },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export async function saveDrawingToSupabase(
  fileName: string,
  header: DrawingHeader,
  balloons: BalloonItem[],
  imageWidth: number,
  imageHeight: number,
  existingId?: string | null
): Promise<string> {
  const drawingPayload = {
    file_name: fileName,
    part_no: header.partNo,
    part_name: header.partName,
    model_no: header.modelNo,
    drawing_rev: header.drawingRev,
    rev_date: header.revDate,
    customer_name: header.customerName,
    supplier_name: header.supplierName,
    supplier_code: header.supplierCode,
    material: header.material,
    weight_kg: header.weightKg,
    general_tol_distance: header.generalTolDistance,
    general_tol_angle: header.generalTolAngle,
    notes: header.notes,
    image_width: imageWidth,
    image_height: imageHeight,
    status: 'reviewed',
    updated_at: new Date().toISOString(),
  };

  let drawingId = existingId || '';
  if (existingId) {
    const { error } = await supabase
      .from('ppap_drawings')
      .update(drawingPayload)
      .eq('id', existingId);
    if (error) throw error;
    await supabase.from('ppap_balloons').delete().eq('drawing_id', existingId);
  } else {
    const { data, error } = await supabase
      .from('ppap_drawings')
      .insert(drawingPayload)
      .select('id')
      .single();
    if (error) throw error;
    drawingId = data.id;
  }

  if (balloons.length > 0) {
    const rows = balloons.map((b, idx) => ({
      drawing_id: drawingId,
      balloon_no: b.balloonNo,
      sort_order: idx,
      is_visual: b.isVisual,
      parameter: b.parameter,
      specification: b.specification,
      nominal: b.nominal,
      tolerance: b.tolerance,
      min_val: b.minVal,
      max_val: b.maxVal,
      measuring_method: b.measuringMethod,
      least_count: b.leastCount,
      ctq: b.ctq,
      feature_type: b.featureType,
      is_reference: b.isReference,
      bbox: b.bbox ?? null,
      balloon_x: b.balloonX ?? null,
      balloon_y: b.balloonY ?? null,
      obs_1: b.obs[0] || '',
      obs_2: b.obs[1] || '',
      obs_3: b.obs[2] || '',
      obs_4: b.obs[3] || '',
      obs_5: b.obs[4] || '',
      remarks: b.remarks || '',
      operation_no: b.operationNo || '',
      operation_name: b.operationName || '',
    }));
    const { error } = await supabase.from('ppap_balloons').insert(rows);
    if (error) throw error;
  }

  return drawingId;
}

export async function listSavedDrawings() {
  const { data, error } = await supabase
    .from('ppap_drawings')
    .select('id, file_name, part_no, part_name, drawing_rev, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(25);
  if (error) throw error;
  return data || [];
}

// ============================================================
// Step A & B: Process Flow AI + Plant Knowledge Base Helpers
// ============================================================

async function callProcessFlowEdge(payload: Record<string, any>): Promise<any> {
  const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-flow`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify({ ...payload, model: getSelectedAiModel(), action: 'start' }),
  });
  const startJson = await startRes.json();
  if (!startRes.ok) throw new Error(startJson?.error || `Process Flow AI error (${startRes.status})`);

  const predictionId = startJson.predictionId;
  if (!predictionId) return startJson.data;

  for (let i = 0; i < 65; i++) {
    await new Promise((r) => setTimeout(r, 1800));
    const pollRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-flow`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ action: 'poll', predictionId }),
    });
    const pollJson = await pollRes.json();
    if (!pollRes.ok) throw new Error(pollJson?.error || `Process Flow poll error (${pollRes.status})`);
    if (pollJson.status === 'succeeded') return pollJson.data;
  }
  throw new Error('Process Flow AI timed out');
}

export async function extractProcessFlowAI(opts: {
  imageDataUrl?: string;
  pfdText?: string;
}): Promise<ProcessFlowStep[]> {
  const startedAt = Date.now();
  try {
    const data = await callProcessFlowEdge({
      mode: 'extract_pfd',
      imageDataUrl: opts.imageDataUrl,
      pfdText: opts.pfdText,
    });
    const steps = Array.isArray(data?.steps) ? data.steps : [];
    const mapped = steps.map((s: any, idx: number) => ({
      id: crypto.randomUUID(),
      step: Number(s.step) || (idx + 1) * 10,
      symbol: s.symbol || 'manufacture_inspect',
      operation: String(s.operation || ''),
      machine: String(s.machine || ''),
      productChars: String(s.productChars || ''),
      processChars: String(s.processChars || ''),
      controlMethod: String(s.controlMethod || ''),
    }));
    logAiCall({
      featureName: 'Extract Process Flow (AI)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'extract_pfd', hasImage: Boolean(opts.imageDataUrl), textLength: opts.pfdText?.length || 0 },
      responseSummary: { stepsCount: mapped.length, steps: mapped },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });
    return mapped;
  } catch (err: any) {
    logAiCall({
      featureName: 'Extract Process Flow (AI)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'extract_pfd', hasImage: Boolean(opts.imageDataUrl) },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export interface GeneratedPfdFromDrawingResult {
  partSummary: {
    partNo: string;
    partName: string;
    material: string;
    partFamily: string;
    reasoning: string;
  };
  steps: ProcessFlowStep[];
}

export async function generatePfdFromDrawingAI(
  imageDataUrl: string
): Promise<GeneratedPfdFromDrawingResult> {
  const startedAt = Date.now();
  try {
    const data = await callProcessFlowEdge({
      mode: 'generate_pfd_from_drawing',
      imageDataUrl,
    });
    const rawSteps = Array.isArray(data?.steps) ? data.steps : [];
    const steps: ProcessFlowStep[] = rawSteps.map((s: any, idx: number) => ({
      id: crypto.randomUUID(),
      step: Number(s.step) || (idx + 1) * 10,
      symbol: s.symbol || 'manufacture_inspect',
      operation: String(s.operation || ''),
      machine: String(s.machine || ''),
      productChars: String(s.productChars || ''),
      processChars: String(s.processChars || ''),
      controlMethod: String(s.controlMethod || ''),
    }));
    const ps = data?.partSummary || {};
    const partSummary = {
      partNo: String(ps.partNo || ''),
      partName: String(ps.partName || ''),
      material: String(ps.material || ''),
      partFamily: String(ps.partFamily || ''),
      reasoning: String(ps.reasoning || ''),
    };
    logAiCall({
      featureName: 'Auto PFD from Drawing (Lab)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      partNo: partSummary.partNo,
      partName: partSummary.partName,
      requestSummary: { mode: 'generate_pfd_from_drawing', hasImage: true },
      responseSummary: { stepsCount: steps.length, partFamily: partSummary.partFamily },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });
    return { partSummary, steps };
  } catch (err: any) {
    logAiCall({
      featureName: 'Auto PFD from Drawing (Lab)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'generate_pfd_from_drawing', hasImage: true },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export interface RfqDfmRisk {
  severity: 'high' | 'medium' | 'low';
  feature: string;
  risk: string;
  recommendation: string;
}

export interface RfqOperationEstimate {
  id: string;
  opNo: string;
  operationName: string;
  machineType: string;
  estSetupMins: number;
  estCycleMinsPerPc: number;
  toolingNote: string;
  outsourced: boolean;
}

export interface RfqAnalysisResult {
  partInfo: {
    partNo: string;
    partName: string;
    customerName: string;
    drawingRev: string;
    material: string;
    weightKg: number;
    complexity: 'Low' | 'Medium' | 'High';
  };
  dfmRisks: RfqDfmRisk[];
  operations: RfqOperationEstimate[];
  costHints: {
    suggestedMaterialRatePerKg: number;
    suggestedOutsourceCostPerPc: number;
    suggestedToolingCostPerPc: number;
    suggestedPackagingPerPc: number;
    recommendedMaterialLeadDays: number;
    recommendedOutsourceDays: number;
    suggestedFixtureCost: number;
    suggestedDieCost: number;
    suggestedGaugeCost: number;
    suggestedPpapFee: number;
  };
}

export interface RfqShopContext {
  machines?: Array<{
    machine_code: string;
    machine_name: string;
    machine_type: string;
    efficiency_pct?: number;
  }>;
  benchmarks?: Array<{
    operation_type: string;
    machine_type: string;
    avg_setup_mins: number;
    avg_cycle_mins: number;
    sample_count: number;
  }>;
}

export async function analyzeRfqFromDrawingAI(
  imageDataUrlOrPages: string | string[],
  shopContext?: RfqShopContext
): Promise<RfqAnalysisResult> {
  const startedAt = Date.now();
  const pages = Array.isArray(imageDataUrlOrPages)
    ? imageDataUrlOrPages.slice(0, 5)
    : [imageDataUrlOrPages];
  try {
    const data = await callProcessFlowEdge({
      mode: 'analyze_rfq',
      imageDataUrl: pages[0],
      imageDataUrls: pages,
      shopContext,
    });
    const pi = data?.partInfo || {};
    const complexityRaw = String(pi.complexity || 'Medium');
    const complexity: 'Low' | 'Medium' | 'High' =
      complexityRaw === 'Low' || complexityRaw === 'High' ? complexityRaw : 'Medium';
    const partInfo = {
      partNo: String(pi.partNo || ''),
      partName: String(pi.partName || ''),
      customerName: String(pi.customerName || ''),
      drawingRev: String(pi.drawingRev || '00'),
      material: String(pi.material || 'SAE 1035 Forging'),
      weightKg: Number(pi.weightKg) > 0 ? Number(pi.weightKg) : 8.5,
      complexity,
    };

    const rawRisks = Array.isArray(data?.dfmRisks) ? data.dfmRisks : [];
    const dfmRisks: RfqDfmRisk[] = rawRisks.map((r: any) => {
      const sev = String(r.severity || 'medium').toLowerCase();
      return {
        severity: sev === 'high' || sev === 'low' ? sev : 'medium',
        feature: String(r.feature || 'General Geometry'),
        risk: String(r.risk || ''),
        recommendation: String(r.recommendation || ''),
      };
    });

    const rawOps = Array.isArray(data?.operations) ? data.operations : [];
    const operations: RfqOperationEstimate[] = rawOps.map((o: any, idx: number) => ({
      id: crypto.randomUUID(),
      opNo: String(o.opNo || (idx + 2) * 10),
      operationName: String(o.operationName || `Machining Op ${(idx + 2) * 10}`),
      machineType: String(o.machineType || 'CNC Turning'),
      estSetupMins: Math.max(5, Number(o.estSetupMins) || 30),
      estCycleMinsPerPc: Math.max(0.5, Number(o.estCycleMinsPerPc) || 6),
      toolingNote: String(o.toolingNote || ''),
      outsourced: Boolean(o.outsourced),
    }));

    const ch = data?.costHints || {};
    const costHints = {
      suggestedMaterialRatePerKg: Math.max(0, Number(ch.suggestedMaterialRatePerKg) || 115),
      suggestedOutsourceCostPerPc: Math.max(0, Number(ch.suggestedOutsourceCostPerPc) || 0),
      suggestedToolingCostPerPc: Math.max(0, Number(ch.suggestedToolingCostPerPc) || 40),
      suggestedPackagingPerPc: Math.max(0, Number(ch.suggestedPackagingPerPc) || 30),
      recommendedMaterialLeadDays: Math.max(0, Number(ch.recommendedMaterialLeadDays) || 2),
      recommendedOutsourceDays: Math.max(0, Number(ch.recommendedOutsourceDays) || 0),
      suggestedFixtureCost: Math.max(0, Number(ch.suggestedFixtureCost) || 18000),
      suggestedDieCost: Math.max(0, Number(ch.suggestedDieCost) || 0),
      suggestedGaugeCost: Math.max(0, Number(ch.suggestedGaugeCost) || 6500),
      suggestedPpapFee: Math.max(0, Number(ch.suggestedPpapFee) || 10000),
    };

    logAiCall({
      featureName: 'RFQ Quote Agent (DFM & Costing)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      partNo: partInfo.partNo,
      partName: partInfo.partName,
      requestSummary: {
        mode: 'analyze_rfq',
        pageCount: pages.length,
        hasBenchmarks: Boolean(shopContext?.benchmarks?.length),
      },
      responseSummary: {
        dfmRisksCount: dfmRisks.length,
        operationsCount: operations.length,
        complexity: partInfo.complexity,
      },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });

    return { partInfo, dfmRisks, operations, costHints };
  } catch (err: any) {
    logAiCall({
      featureName: 'RFQ Quote Agent (DFM & Costing)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'analyze_rfq', pageCount: pages.length },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export interface TimetableCopilotAction {
  type: 'breakdown_ripple' | 'reroute_slot' | 'overtime' | 'rush_po' | 'balance_all';
  label?: string;
  machineCode?: string;
  targetMachineCode?: string;
  poNumber?: string;
  slotId?: string;
  hours?: number;
  reason?: string;
}

export interface TimetableCopilotResult {
  summary: string;
  bottlenecks: string[];
  recommendedAction: TimetableCopilotAction;
  alternatives: TimetableCopilotAction[];
}

export async function planTimetableCopilotAI(
  userQuery: string,
  scheduleContext: Record<string, any>
): Promise<TimetableCopilotResult> {
  const startedAt = Date.now();
  try {
    const data = await callProcessFlowEdge({
      mode: 'plan_timetable_copilot',
      userQuery,
      scheduleContext,
    });
    const validTypes = new Set(['breakdown_ripple', 'reroute_slot', 'overtime', 'rush_po', 'balance_all']);
    const normAction = (raw: any): TimetableCopilotAction => ({
      type: validTypes.has(raw?.type) ? raw.type : 'balance_all',
      label: raw?.label ? String(raw.label) : undefined,
      machineCode: raw?.machineCode ? String(raw.machineCode) : undefined,
      targetMachineCode: raw?.targetMachineCode ? String(raw.targetMachineCode) : undefined,
      poNumber: raw?.poNumber ? String(raw.poNumber) : undefined,
      slotId: raw?.slotId ? String(raw.slotId) : undefined,
      hours: raw?.hours != null ? Number(raw.hours) : undefined,
      reason: raw?.reason ? String(raw.reason) : undefined,
    });

    const result: TimetableCopilotResult = {
      summary: String(data?.summary || 'Analyzed live machine capacity and prepared a recommended schedule update.'),
      bottlenecks: Array.isArray(data?.bottlenecks) ? data.bottlenecks.map(String) : [],
      recommendedAction: normAction(data?.recommendedAction),
      alternatives: Array.isArray(data?.alternatives) ? data.alternatives.map(normAction) : [],
    };

    logAiCall({
      featureName: 'Factory OS Timetable Co-Pilot',
      aiModel: 'openai/gpt-4.1',
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'plan_timetable_copilot', query: userQuery.slice(0, 140) },
      responseSummary: {
        actionType: result.recommendedAction.type,
        bottlenecksCount: result.bottlenecks.length,
      },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });
    return result;
  } catch (err: any) {
    logAiCall({
      featureName: 'Factory OS Timetable Co-Pilot',
      aiModel: 'openai/gpt-4.1',
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'plan_timetable_copilot', query: userQuery.slice(0, 140) },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export interface BalloonOpMappingResult {
  balloonNo: string;
  operationNo: string;
  operationName: string;
  refinedParameter?: string;
  refinedFeatureType?: string;
  isAsForged?: boolean;
}

export async function mapBalloonsToOpsAI(
  partName: string,
  steps: ProcessFlowStep[],
  balloons: BalloonItem[],
  balloonedImageDataUrl?: string | null
): Promise<BalloonOpMappingResult[]> {
  const numbered = balloons.filter((b) => !b.isVisual);
  if (numbered.length === 0 || steps.length === 0) return [];
  const startedAt = Date.now();
  try {
    const data = await callProcessFlowEdge({
      mode: 'map_balloons',
      partName,
      imageDataUrl: balloonedImageDataUrl || undefined,
      steps: steps.map(({ step, symbol, operation, machine, productChars, processChars, controlMethod }) => ({
        step,
        symbol,
        operation,
        machine,
        productChars,
        processChars,
        controlMethod,
      })),
      balloons: numbered,
    });
    const mappings = Array.isArray(data?.mappings) ? data.mappings : [];
    logAiCall({
      featureName: 'Balloon-to-Operation Mapping (AI)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      partName,
      requestSummary: { mode: 'map_balloons', stepsCount: steps.length, balloonsCount: numbered.length, hasImage: Boolean(balloonedImageDataUrl) },
      responseSummary: { mappingsCount: mappings.length, mappings },
      status: 'succeeded',
      durationMs: Date.now() - startedAt,
    });
    return mappings;
  } catch (err: any) {
    logAiCall({
      featureName: 'Balloon-to-Operation Mapping (AI)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-process-flow',
      partName,
      requestSummary: { mode: 'map_balloons', stepsCount: steps.length, balloonsCount: numbered.length },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export const WM_COMPANY_KEY = 'wm_industries';

const WM_INDUSTRIES_EMAILS = new Set([
  'razinshk3133@gmail.com',
  'razinshaikh3133@gmail.com',
  'majid@wmindustriesindia.co.in',
]);

export function resolveCompanyKeyForEmail(email?: string | null): string {
  const norm = (email || '').trim().toLowerCase();
  if (!norm || WM_INDUSTRIES_EMAILS.has(norm)) {
    return WM_COMPANY_KEY;
  }
  return `user:${norm}`;
}

export async function fetchPlantKnowledgeBase(companyKey: string = WM_COMPANY_KEY): Promise<{
  settings: PlantSettings | null;
  instruments: InstrumentItem[];
  fmeaLibrary: FmeaLibraryItem[];
  toolingLibrary: ToolingLibraryItem[];
  pfdTemplates: ProcessFlowTemplate[];
}> {
  const key = companyKey || WM_COMPANY_KEY;
  const [settingsRes, instRes, fmeaRes, toolRes, pfdRes] = await Promise.all([
    supabase
      .from('ppap_plant_settings')
      .select('*')
      .eq('company_key', key)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('ppap_instruments').select('*').eq('company_key', key).order('instrument_name'),
    supabase.from('ppap_fmea_library').select('*').eq('company_key', key).order('process_step'),
    supabase.from('ppap_tooling_library').select('*').eq('company_key', key).order('operation_name'),
    supabase
      .from('ppap_process_flows')
      .select('*')
      .eq('company_key', key)
      .eq('is_template', true)
      .order('template_name'),
  ]);
  return {
    settings: (settingsRes.data as PlantSettings) || null,
    instruments: (instRes.data as InstrumentItem[]) || [],
    fmeaLibrary: (fmeaRes.data as FmeaLibraryItem[]) || [],
    toolingLibrary: (toolRes.data as ToolingLibraryItem[]) || [],
    pfdTemplates: (pfdRes.data as ProcessFlowTemplate[]) || [],
  };
}

export async function savePlantSettings(
  settings: PlantSettings,
  companyKey: string = WM_COMPANY_KEY
): Promise<PlantSettings> {
  const key = settings.company_key || companyKey || WM_COMPANY_KEY;
  let targetId = settings.id;
  if (!targetId) {
    const { data: existing } = await supabase
      .from('ppap_plant_settings')
      .select('id')
      .eq('company_key', key)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing?.id) targetId = existing.id;
  }

  const payload = {
    company_key: key,
    supplier_name: settings.supplier_name,
    supplier_code: settings.supplier_code,
    supplier_address: settings.supplier_address,
    supplier_city: settings.supplier_city,
    supplier_postal: settings.supplier_postal,
    supplier_country: settings.supplier_country,
    prepared_by: settings.prepared_by,
    approved_by: settings.approved_by,
    approver_title: settings.approver_title,
    approver_phone: settings.approver_phone,
    core_team: settings.core_team,
    lab_name: settings.lab_name,
    lab_scope: settings.lab_scope,
    lab_nabl: settings.lab_nabl,
    default_customer: settings.default_customer,
    customer_address: settings.customer_address,
    control_plan_config: settings.control_plan_config || {},
    updated_at: new Date().toISOString(),
  };

  if (targetId) {
    const { data, error } = await supabase
      .from('ppap_plant_settings')
      .update(payload)
      .eq('id', targetId)
      .select('*')
      .single();
    if (error) throw error;
    return data as PlantSettings;
  }
  const { data, error } = await supabase
    .from('ppap_plant_settings')
    .insert(payload)
    .select('*')
    .single();
  if (error) throw error;
  return data as PlantSettings;
}

export async function addInstrument(
  item: Omit<InstrumentItem, 'id'>,
  companyKey: string = WM_COMPANY_KEY
): Promise<InstrumentItem> {
  const { data, error } = await supabase
    .from('ppap_instruments')
    .insert({ ...item, company_key: item.company_key || companyKey || WM_COMPANY_KEY })
    .select('*')
    .single();
  if (error) throw error;
  return data as InstrumentItem;
}

export async function deleteInstrument(id: string) {
  const { error } = await supabase.from('ppap_instruments').delete().eq('id', id);
  if (error) throw error;
}

export async function addFmeaEntry(
  item: Omit<FmeaLibraryItem, 'id'>,
  companyKey: string = WM_COMPANY_KEY
): Promise<FmeaLibraryItem> {
  const { data, error } = await supabase
    .from('ppap_fmea_library')
    .insert({ ...item, company_key: item.company_key || companyKey || WM_COMPANY_KEY })
    .select('*')
    .single();
  if (error) throw error;
  return data as FmeaLibraryItem;
}

export async function deleteFmeaEntry(id: string) {
  const { error } = await supabase.from('ppap_fmea_library').delete().eq('id', id);
  if (error) throw error;
}

export async function addToolingEntry(
  item: Omit<ToolingLibraryItem, 'id'>,
  companyKey: string = WM_COMPANY_KEY
): Promise<ToolingLibraryItem> {
  const { data, error } = await supabase
    .from('ppap_tooling_library')
    .insert({ ...item, company_key: item.company_key || companyKey || WM_COMPANY_KEY })
    .select('*')
    .single();
  if (error) throw error;
  return data as ToolingLibraryItem;
}

export async function deleteToolingEntry(id: string) {
  const { error } = await supabase.from('ppap_tooling_library').delete().eq('id', id);
  if (error) throw error;
}

export async function generatePfmeaWithAI(opts: {
  partName: string;
  material: string;
  steps: ProcessFlowStep[];
  balloons: BalloonItem[];
  fmeaLibrary: FmeaLibraryItem[];
}): Promise<PfmeaRow[]> {
  const startedAt = Date.now();
  try {
    const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-generate-docs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ ...opts, model: getSelectedAiModel(), action: 'start' }),
    });
    const startJson = await startRes.json();
    if (!startRes.ok) throw new Error(startJson?.error || `PFMEA AI error (${startRes.status})`);

    const predictionId = startJson.predictionId;
    for (let i = 0; i < 65; i++) {
      await new Promise((r) => setTimeout(r, 1800));
      const pollRes = await fetch(`${supabaseUrl}/functions/v1/ppap-generate-docs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ action: 'poll', predictionId }),
      });
      const pollJson = await pollRes.json();
      if (!pollRes.ok) throw new Error(pollJson?.error || `PFMEA AI poll error (${pollRes.status})`);
      if (pollJson.status === 'succeeded') {
        const list = Array.isArray(pollJson.data?.pfmea) ? pollJson.data.pfmea : [];
        // Enforce 1-to-1 operation alignment with PFD steps (never emit duplicate Op 30 rows, normalize CC to 'C')
        const rawRows: PfmeaRow[] = list.map((r: any) => ({
          id: crypto.randomUUID(),
          opNo: String(r.opNo || '').trim(),
          processStep: String(r.processStep || '').trim(),
          failureMode: String(r.failureMode || '').trim(),
          effectNext: String(r.effectNext || '').trim(),
          effectCustomer: String(r.effectCustomer || '').trim(),
          effectEndUser: String(r.effectEndUser || '').trim(),
          cc: String(r.cc || '').trim() ? 'C' : '',
          sev: Number(r.sev) || 7,
          causeMan: String(r.causeMan || '').trim(),
          causeMachine: String(r.causeMachine || '').trim(),
          causeMethod: String(r.causeMethod || '').trim(),
          occ: Number(r.occ) || 2,
          preventionControl: String(r.preventionControl || '').trim(),
          detectionControl: String(r.detectionControl || '').trim(),
          det: Number(r.det) || 3,
          recommendedAction: String(r.recommendedAction || 'Rework If Possible').trim(),
          responsibility: String(r.responsibility || 'PRD/QA').trim(),
        }));

        const byOp = new Map<string, PfmeaRow>();
        for (const r of rawRows) {
          const opKey = r.opNo || r.processStep.split('/')[0]?.trim() || '';
          const existing = byOp.get(opKey);
          if (!existing) {
            byOp.set(opKey, { ...r, opNo: opKey });
          } else {
            // Merge split sub-rows for the same Op No (e.g. Op 30 Turning + Op 30 Threading -> single Op 30 row)
            byOp.set(opKey, {
              ...existing,
              failureMode: `${existing.failureMode} / ${r.failureMode}`,
              cc: existing.cc || r.cc ? 'C' : '',
              sev: Math.max(existing.sev, r.sev),
              occ: Math.max(existing.occ, r.occ),
              det: Math.max(existing.det, r.det),
              detectionControl: existing.detectionControl.includes(r.detectionControl)
                ? existing.detectionControl
                : `${existing.detectionControl} ${r.detectionControl}`.trim(),
            });
          }
        }

        const rows: PfmeaRow[] =
          opts.steps.length > 0
            ? opts.steps.map((s) => {
                const key = String(s.step);
                const hit = byOp.get(key);
                const opLow = `${s.operation} ${s.machine}`.toLowerCase();
                const isAdminOrFinal =
                  opLow.includes('incoming') ||
                  opLow.includes('inward') ||
                  opLow.includes('marking') ||
                  opLow.includes('etch') ||
                  opLow.includes('final') ||
                  opLow.includes('pdi') ||
                  opLow.includes('storage') ||
                  opLow.includes('store');
                const stepHasCtq = opts.balloons.some(
                  (b) => !b.isVisual && String(b.operationNo) === key && Boolean(b.ctq)
                );
                const shouldMarkC =
                  !isAdminOrFinal &&
                  (Boolean(hit?.cc) ||
                    stepHasCtq ||
                    opLow.includes('pin dia finish') ||
                    opLow.includes('od thread') ||
                    opLow.includes('finish boring') ||
                    opLow.includes('main bore'));
                if (hit) {
                  return {
                    ...hit,
                    opNo: key,
                    processStep: `${s.step} / ${s.operation}`,
                    cc: shouldMarkC ? 'C' : '',
                  };
                }
                return {
                  id: crypto.randomUUID(),
                  opNo: key,
                  processStep: `${s.step} / ${s.operation}`,
                  failureMode: `Dimensional or visual deviation during ${s.operation}`,
                  effectNext: 'Improper fitment or rework at subsequent operation.',
                  effectCustomer: 'Assembly rejection at customer line.',
                  effectEndUser: 'Reduced service life in field.',
                  cc: shouldMarkC ? 'C' : '',
                  sev: shouldMarkC ? 8 : 7,
                  causeMan: 'Operator setup or tool offset error.',
                  causeMachine: 'Tool wear or spindle drift.',
                  causeMethod: 'Missed in-process verification.',
                  occ: 2,
                  preventionControl: 'Approved CNC program and scheduled insert change.',
                  detectionControl: s.controlMethod || 'First-Piece & In-Process Inspection.',
                  det: 3,
                  recommendedAction: 'Rework If Possible',
                  responsibility: isAdminOrFinal ? 'QA' : 'PRD/QA',
                };
              })
            : Array.from(byOp.values());

        logAiCall({
          featureName: 'Tailor PFMEA (AI)',
          aiModel: getSelectedAiModel(),
          endpoint: 'ppap-generate-docs',
          partName: opts.partName,
          requestSummary: {
            partName: opts.partName,
            material: opts.material,
            stepsCount: opts.steps.length,
            balloonsCount: opts.balloons.length,
          },
          responseSummary: { pfmeaCount: rows.length, pfmea: rows },
          status: 'succeeded',
          durationMs: Date.now() - startedAt,
        });

        return rows;
      }
    }
    throw new Error('PFMEA AI generation timed out');
  } catch (err: any) {
    logAiCall({
      featureName: 'Tailor PFMEA (AI)',
      aiModel: getSelectedAiModel(),
      endpoint: 'ppap-generate-docs',
      partName: opts.partName,
      requestSummary: {
        partName: opts.partName,
        material: opts.material,
        stepsCount: opts.steps.length,
        balloonsCount: opts.balloons.length,
      },
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export interface AdminOtpResponse {
  approved: boolean;
  sent?: boolean;
  hasPendingOtp?: boolean;
  cooldownSeconds?: number;
  adminEmail?: string;
  approvedAt?: string;
  message?: string;
  error?: string;
}

export async function callAdminOtpFunction(
  clerkToken: string,
  payload: {
    action: 'check_status' | 'send_otp' | 'verify_otp';
    email?: string;
    fullName?: string;
    code?: string;
  }
): Promise<AdminOtpResponse> {
  const res = await fetch(`${supabaseUrl}/functions/v1/ppap-admin-otp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${clerkToken}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as AdminOtpResponse;
  if (!res.ok) {
    throw new Error(json?.error || `Verification service error (${res.status})`);
  }
  return json;
}


export interface ProcessDrawingVisionPlan {
  header?: {
    partNo?: string;
    partName?: string;
    drawingRev?: string;
    material?: string;
    weightKg?: string;
  };
  partGeometrySummary?: string;
  operations?: Array<{
    id: string;
    viewsToDraw?: string;
    fixtureSetup?: string;
    excludeFeatures?: string;
    controlRows?: Array<{
      balloonNo: string;
      parameter: string;
      specification: string;
      measuringMethod: string;
    }>;
  }>;
}

export async function planProcessDrawingsAI(opts: {
  drawingImageDataUrl: string;
  operations: Array<{
    id: string;
    step: number;
    opLabel?: string;
    operation: string;
    machine: string;
    productChars?: string;
    processChars?: string;
    controlMethod?: string;
  }>;
}): Promise<{ plan: ProcessDrawingVisionPlan | null; model?: string; error?: string }> {
  const startedAt = Date.now();
  try {
    const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-drawing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ action: 'plan', ...opts }),
    });
    const startJson = await startRes.json();
    if (!startRes.ok) {
      return { plan: null, error: startJson?.error || `Planner HTTP ${startRes.status}` };
    }

    if (startJson.status === 'succeeded' && startJson.plan) {
      const model = String(startJson.model || 'gemini-2.5-flash-lite');
      logAiCall({
        featureName: 'process_drawing_plan',
        aiModel: model,
        endpoint: 'ppap-process-drawing',
        requestSummary: { opCount: opts.operations.length },
        status: 'succeeded',
        durationMs: Date.now() - startedAt,
      });
      return { plan: startJson.plan as ProcessDrawingVisionPlan, model };
    }

    if (!startJson.predictionId) {
      return { plan: null, error: 'Planner returned no predictionId.' };
    }

    const model = String(startJson.model || 'google/gemini-2.5-flash');
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const pollRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-drawing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ action: 'poll_plan', predictionId: startJson.predictionId }),
      });
      const pollJson = await pollRes.json();
      if (pollJson.status === 'succeeded' && pollJson.plan) {
        logAiCall({
          featureName: 'process_drawing_plan',
          aiModel: model,
          endpoint: 'ppap-process-drawing',
          requestSummary: { opCount: opts.operations.length },
          status: 'succeeded',
          durationMs: Date.now() - startedAt,
        });
        return { plan: pollJson.plan as ProcessDrawingVisionPlan, model };
      }
      if (pollJson.status === 'failed' || pollJson.status === 'canceled') {
        return { plan: null, error: pollJson.error || 'Vision planner failed.' };
      }
    }
    return { plan: null, error: 'Vision planner timed out.' };
  } catch (err: any) {
    return { plan: null, error: err?.message || String(err) };
  }
}

export async function generateProcessDrawingSheetAI(opts: {
  drawingImageDataUrl: string;
  partHeader: {
    partNo?: string;
    partName?: string;
    drawingRev?: string;
    material?: string;
    weightKg?: string;
    customerName?: string;
    supplierName?: string;
    preparedBy?: string;
    approvedBy?: string;
    docNo?: string;
    date?: string;
  };
  operation: {
    step: number;
    opLabel?: string;
    operation: string;
    machine: string;
    productChars: string;
    processChars: string;
    controlMethod: string;
    sheetIndex: number;
    totalSheets: number;
  };
  mappedSpecs?: Array<{
    balloonNo?: string;
    parameter?: string;
    specification?: string;
    measuringMethod?: string;
  }>;
  engineeringContext?: {
    partGeometrySummary?: string;
    viewsToDraw?: string;
    fixtureSetup?: string;
    excludeFeatures?: string;
  };
  extraNotes?: string;
  resolution?: '2K' | '4K';
}): Promise<string> {
  const startedAt = Date.now();
  try {
    const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-drawing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ action: 'start', ...opts }),
    });
    const startJson = await startRes.json();
    if (!startRes.ok) {
      throw new Error(startJson?.error || `Process drawing service error (${startRes.status})`);
    }
    const predictionId = startJson.predictionId;
    if (!predictionId) {
      if (startJson.imageUrl) return String(startJson.imageUrl);
      throw new Error('No prediction ID returned from process drawing generator.');
    }

    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetch(`${supabaseUrl}/functions/v1/ppap-process-drawing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ action: 'poll', predictionId }),
      });
      const pollJson = await pollRes.json();
      if (!pollRes.ok) {
        throw new Error(pollJson?.error || `Process drawing failed (${pollRes.status})`);
      }
      if (pollJson.status === 'succeeded' && pollJson.imageUrl) {
        logAiCall({
          featureName: 'process_drawing_sheet',
          aiModel: 'google/nano-banana-pro',
          endpoint: 'ppap-process-drawing',
          partNo: opts.partHeader.partNo,
          partName: opts.partHeader.partName,
          requestSummary: { step: opts.operation.step, operation: opts.operation.operation },
          status: 'succeeded',
          durationMs: Date.now() - startedAt,
        });
        return String(pollJson.imageUrl);
      }
      if (pollJson.status === 'failed' || pollJson.status === 'canceled') {
        throw new Error(pollJson.error || 'Process drawing image generation failed.');
      }
    }
    throw new Error('Process drawing generation timed out after 160 seconds.');
  } catch (err: any) {
    logAiCall({
      featureName: 'process_drawing_sheet',
      aiModel: 'google/nano-banana-pro',
      endpoint: 'ppap-process-drawing',
      partNo: opts.partHeader.partNo,
      partName: opts.partHeader.partName,
      status: 'failed',
      errorMessage: err?.message || String(err),
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}
