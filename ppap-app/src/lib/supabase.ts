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

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export async function callAutoBalloonFunction(payload: {
  mode: 'combined' | 'tile';
  imageDataUrl: string;
  tileNote?: string;
}): Promise<{ data: any; raw?: string }> {
  const startRes = await fetch(`${supabaseUrl}/functions/v1/ppap-auto-balloon`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify({ ...payload, action: 'start' }),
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
  fullImageDataUrl: string
): Promise<{ header: Partial<DrawingHeader>; dimensions: RawVisionDimension[] }> {
  const startedAt = Date.now();
  try {
    const res = await callAutoBalloonFunction({
      mode: 'combined',
      imageDataUrl: fullImageDataUrl,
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
      aiModel: 'google/gemini-3-pro',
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
      aiModel: 'google/gemini-3-pro',
      endpoint: 'ppap-auto-balloon',
      requestSummary: { mode: 'combined', imageBytes: fullImageDataUrl.length },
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
      aiModel: 'google/gemini-3-pro',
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
      aiModel: 'google/gemini-3-pro',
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
    body: JSON.stringify({ ...payload, action: 'start' }),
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
      aiModel: 'google/gemini-3-pro',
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
      aiModel: 'google/gemini-3-pro',
      endpoint: 'ppap-process-flow',
      requestSummary: { mode: 'extract_pfd', hasImage: Boolean(opts.imageDataUrl) },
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
      aiModel: 'google/gemini-3-pro',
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
      aiModel: 'google/gemini-3-pro',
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

export async function fetchPlantKnowledgeBase(): Promise<{
  settings: PlantSettings | null;
  instruments: InstrumentItem[];
  fmeaLibrary: FmeaLibraryItem[];
  toolingLibrary: ToolingLibraryItem[];
  pfdTemplates: ProcessFlowTemplate[];
}> {
  const [settingsRes, instRes, fmeaRes, toolRes, pfdRes] = await Promise.all([
    supabase
      .from('ppap_plant_settings')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('ppap_instruments').select('*').order('instrument_name'),
    supabase.from('ppap_fmea_library').select('*').order('process_step'),
    supabase.from('ppap_tooling_library').select('*').order('operation_name'),
    supabase.from('ppap_process_flows').select('*').eq('is_template', true).order('template_name'),
  ]);
  return {
    settings: (settingsRes.data as PlantSettings) || null,
    instruments: (instRes.data as InstrumentItem[]) || [],
    fmeaLibrary: (fmeaRes.data as FmeaLibraryItem[]) || [],
    toolingLibrary: (toolRes.data as ToolingLibraryItem[]) || [],
    pfdTemplates: (pfdRes.data as ProcessFlowTemplate[]) || [],
  };
}

export async function savePlantSettings(settings: PlantSettings): Promise<PlantSettings> {
  // Always update the existing singleton row if one exists (prevents stale duplicate rows)
  let targetId = settings.id;
  if (!targetId) {
    const { data: existing } = await supabase
      .from('ppap_plant_settings')
      .select('id')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing?.id) targetId = existing.id;
  }

  const payload = {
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

export async function addInstrument(item: Omit<InstrumentItem, 'id'>): Promise<InstrumentItem> {
  const { data, error } = await supabase
    .from('ppap_instruments')
    .insert(item)
    .select('*')
    .single();
  if (error) throw error;
  return data as InstrumentItem;
}

export async function deleteInstrument(id: string) {
  const { error } = await supabase.from('ppap_instruments').delete().eq('id', id);
  if (error) throw error;
}

export async function addFmeaEntry(item: Omit<FmeaLibraryItem, 'id'>): Promise<FmeaLibraryItem> {
  const { data, error } = await supabase
    .from('ppap_fmea_library')
    .insert(item)
    .select('*')
    .single();
  if (error) throw error;
  return data as FmeaLibraryItem;
}

export async function deleteFmeaEntry(id: string) {
  const { error } = await supabase.from('ppap_fmea_library').delete().eq('id', id);
  if (error) throw error;
}

export async function addToolingEntry(item: Omit<ToolingLibraryItem, 'id'>): Promise<ToolingLibraryItem> {
  const { data, error } = await supabase
    .from('ppap_tooling_library')
    .insert(item)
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
      body: JSON.stringify({ ...opts, action: 'start' }),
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
        const rows: PfmeaRow[] = list.map((r: any) => ({
          id: crypto.randomUUID(),
          opNo: String(r.opNo || ''),
          processStep: String(r.processStep || ''),
          failureMode: String(r.failureMode || ''),
          effectNext: String(r.effectNext || ''),
          effectCustomer: String(r.effectCustomer || ''),
          effectEndUser: String(r.effectEndUser || ''),
          cc: String(r.cc || ''),
          sev: Number(r.sev) || 7,
          causeMan: String(r.causeMan || ''),
          causeMachine: String(r.causeMachine || ''),
          causeMethod: String(r.causeMethod || ''),
          occ: Number(r.occ) || 2,
          preventionControl: String(r.preventionControl || ''),
          detectionControl: String(r.detectionControl || ''),
          det: Number(r.det) || 3,
          recommendedAction: String(r.recommendedAction || 'Rework If Possible'),
          responsibility: String(r.responsibility || 'PRD/QA'),
        }));

        logAiCall({
          featureName: 'Tailor PFMEA (AI)',
          aiModel: 'google/gemini-3-pro',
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
      aiModel: 'google/gemini-3-pro',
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
