import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EXTRACT_PFD_PROMPT = `You are a manufacturing process engineer for a CNC machining plant (WM Industries).
Extract the complete Process Flow Diagram (PFD) from the provided document/image or text.

Return ONLY valid JSON (no markdown fences, no commentary):
{
  "steps": [
    {
      "step": 10,
      "symbol": "outsourced_inspect",
      "operation": "Incoming Inward Inspection",
      "machine": "Receiving stock / Inward area",
      "productChars": "Raw Material Grade, Hardness, Forging Dimensions",
      "processChars": "MTC Verification, Visual Quality",
      "controlMethod": "Supplier MTC Review & Inward Inspection Log"
    }
  ]
}

Rules:
- "step": integer step number (10, 20, 30, 40, ...).
- "symbol": one of "receipt", "manufacture", "handling", "outsourced", "store", "inspect", "manufacture_inspect", "outsourced_inspect".
- Fix minor OCR/spelling typos like "finesh" -> "Finish", "taping" -> "Tapping".
- Always fill "machine" accurately based on the operation name:
  * "Receiving stock / Inward area" for Op 10 Incoming
  * "CNC Turning" for Turning / Facing / Centering / OD Threading
  * "(HMC) Horizontal Milling Machine with Locator" for Total Length / Cross Bore / HMC Milling
  * "VMC / Drilling Machine" ONLY for standalone Drilling & Tapping operations
  * "Induction Hardening - Outsource / Receiving Area" for Hardening
  * "Etching / Punch Station" for Identification Marking
  * "Pre-Dispatch Bench" for Final Inspection
  * "Finished Goods Store" for Storage.`;

const GENERATE_PFD_FROM_DRAWING_PROMPT = `You are a senior CNC Manufacturing & Process Planning Engineer.
Analyze the attached 2D engineering drawing thoroughly (ALL views, sections, details, tolerances, GD&T, threads, surface roughness Ra, heat-treatment/hardening notes, and title block).
Design a complete, realistic, shop-floor-accurate Process Flow Diagram (PFD) to manufacture this part from raw material to finished goods storage.

Return ONLY valid JSON (no markdown fences, no commentary):
{
  "partSummary": {
    "partNo": "84101200",
    "partName": "BASE EYE Ø197 x Ø265 x Ø65 (MC)",
    "material": "SAE 1035 / Forging",
    "partFamily": "Base Eye / Rod Eye / Trunnion / Shaft / Bracket / Other",
    "reasoning": "Brief 2-3 sentence summary explaining why these manufacturing operations and sequence were selected from the drawing features."
  },
  "steps": [
    {
      "step": 10,
      "symbol": "outsourced_inspect",
      "operation": "Incoming Inward Inspection",
      "machine": "Receiving stock / Inward area",
      "productChars": "Raw Material Grade, Hardness, Forging/Stock Dimensions & Visual Integrity",
      "processChars": "MTC Verification, Visual Quality",
      "controlMethod": "Supplier MTC Review & Inward Inspection Log"
    }
  ]
}

PROCESS PLANNING RULES:
1. Start with Op 10: "Incoming Inward Inspection" (symbol: "outsourced_inspect").
2. Sequence machining operations in exact real-world CNC shop-floor order (step 20, 30, 40, ...):
   - If DIN 332 center holes or overall length facing is shown -> include Facing & Centering on CNC Turning before OD/pin turning.
   - If internal turned bores / counterbores / grooves exist -> include ID Rough / Finish Turning or Boring on CNC Turning.
   - If external male threads (e.g. M88x2, M106x2) or stepped stems exist -> include OD Turning & Threading on CNC Turning.
   - If milled flats, cross-bores, or perpendicularity to main bore exist -> include HMC Milling & Cross-Boring on "(HMC) Horizontal Milling Machine with Locator".
   - If standalone grease ports, bolt-circle holes, or tapped holes (e.g. M8x1, M10x1.5, M22x1.5) exist -> include Drilling & Tapping on "VMC / Drilling Machine" (or combine into HMC if done in the same setup).
   - If heat-treatment / Induction Hardening / HRC / case depth notes appear on the drawing -> include an outsourced Hardening step (symbol: "outsourced_inspect", machine: "Induction Hardening - Outsource / Receiving Area") BEFORE any post-hardening finish boring/grinding!
   - If tight tolerances (e.g. K7, H7, D10, Ra <= 0.8, circularity/runout) appear on pins or main bores -> ensure a dedicated Finish Turning / Finish Boring / Grinding step with In-Process Inspection (Y).
3. Cite ACTUAL key dimensions, threads, fits, GD&T, and hardness values from the drawing inside each step's "productChars" so the PFD is 100% specific to this drawing!
4. End with:
   - Identification Marking (symbol: "manufacture", machine: "Etching / Punch Station")
   - Final Inspection (symbol: "inspect", machine: "Pre-Dispatch Bench")
   - Move Accepted Material to Storage (symbol: "store", machine: "Finished Goods Store")
5. "symbol" must be one of: "receipt", "manufacture", "handling", "outsourced", "store", "inspect", "manufacture_inspect", "outsourced_inspect".`;

const ANALYZE_RFQ_PROMPT = `You are a senior CNC Manufacturing Estimator & DFM (Design for Manufacturability) Engineer.
Analyze the attached 2D engineering drawing thoroughly (ALL views, sections, details, tolerances, GD&T, threads, deep holes, surface roughness Ra, heat-treatment/hardening notes, weight, and material in the title block).

Perform a complete RFQ DFM Risk Review, Machining Operation & Cycle-Time Estimation, and Costing Baseline.
Return ONLY valid JSON (no markdown fences, no commentary):
{
  "partInfo": {
    "partNo": "84101200",
    "partName": "BASE EYE Ø197 x Ø265 x Ø65 (MC)",
    "customerName": "Customer Name if printed else blank",
    "drawingRev": "00",
    "material": "SAE 1035 Forging",
    "weightKg": 12.5,
    "complexity": "Medium"
  },
  "dfmRisks": [
    {
      "severity": "high",
      "feature": "Cross Bore Ø65.1 +0.1/0 & ⊥ 0.10 A",
      "risk": "Tight perpendicularity and bore tolerance require precision HMC locator fixture and Bore Gauge verification.",
      "recommendation": "Use dedicated locator fixture on 4-axis HMC and 1/Hr CTQ Bore Gauge checks."
    }
  ],
  "operations": [
    {
      "opNo": "20",
      "operationName": "ID Rough & Finish Turning",
      "machineType": "CNC Turning",
      "estSetupMins": 35,
      "estCycleMinsPerPc": 6.5,
      "toolingNote": "CNMG rough + TNMG finish boring bar",
      "outsourced": false
    }
  ],
  "costHints": {
    "suggestedMaterialRatePerKg": 115,
    "suggestedOutsourceCostPerPc": 0,
    "suggestedToolingCostPerPc": 45,
    "suggestedPackagingPerPc": 35,
    "recommendedMaterialLeadDays": 2,
    "recommendedOutsourceDays": 0,
    "suggestedFixtureCost": 25000,
    "suggestedDieCost": 0,
    "suggestedGaugeCost": 8000,
    "suggestedPpapFee": 12000
  }
}

RULES:
1. Extract 3 to 7 REAL, drawing-specific DFM risks (flag tight tolerances <= 0.05mm or ISO fits like K7/H7/D10, deep holes L/D > 5 like Ø5 x 70 DEEP, special cavities like T-11A Sun Cavity, fine surface finish Ra <= 1.6, NPT/UNF/metric threads, or Induction Hardening / HRC requirements).
2. Estimate realistic CNC setup minutes (20..90 min) and per-piece cycle minutes (1.5..35 min) for each machining operation required to make this part. Do NOT include Incoming, Marking, Final Inspection, or Storage as machining ops (only value-add machining & outsourced heat-treatment/coating).
3. If weightKg is printed in the title block, use that exact number; otherwise estimate realistic raw billet/forging weight in kg from the overall dimensions.
4. "complexity" must be "Low", "Medium", or "High". "severity" must be "high", "medium", or "low".
5. "machineType" should be one of: "CNC Turning", "HMC Milling", "VMC / Drilling", "Cylindrical Grinding", "Heat Treatment".`;

function buildAnalyzeRfqPrompt(shopContext?: any, pageCount = 1) {
  const machines = Array.isArray(shopContext?.machines) ? shopContext.machines : [];
  const benchmarks = Array.isArray(shopContext?.benchmarks) ? shopContext.benchmarks : [];
  const shopSection =
    machines.length > 0 || benchmarks.length > 0
      ? `\n\nPLANT SHOP-FLOOR CONTEXT (USE THESE REAL MACHINES & CALIBRATED BENCHMARKS WHEN ESTIMATING):\n` +
        (machines.length > 0
          ? `Available Machines: ${JSON.stringify(
              machines.map((m: any) => ({
                code: m.machine_code,
                name: m.machine_name,
                type: m.machine_type,
                oee: m.efficiency_pct,
              }))
            )}\n`
          : '') +
        (benchmarks.length > 0
          ? `Calibrated Shop-Floor Time Benchmarks: ${JSON.stringify(
              benchmarks.slice(0, 15).map((b: any) => ({
                op: b.operation_type,
                machineType: b.machine_type,
                avgSetupMins: b.avg_setup_mins,
                avgCycleMins: b.avg_cycle_mins,
                samples: b.sample_count,
              }))
            )}\n`
          : '')
      : '';

  return `${ANALYZE_RFQ_PROMPT}${
    pageCount > 1
      ? `\n\nMULTI-PAGE DRAWING NOTE: You are viewing ${pageCount} sheets of the SAME engineering drawing. Combine ALL views, sections, details, cavities, tolerances, and title block notes across ALL ${pageCount} pages into one unified DFM review and machining routing.`
      : ''
  }${shopSection}`;
}

function buildTimetableCopilotPrompt(userQuery: string, scheduleContext: any) {
  return `You are a fast, exact CNC Production Planning & Scheduling Co-Pilot for a precision machine shop.
You analyze the LIVE shop-floor timetable (machines, purchase orders, work orders, scheduled slots, and OEE/PM dates) and recommend a SINGLE concrete, deterministic schedule action that our math solver will execute immediately.

USER QUESTION / SCENARIO:
"${userQuery || 'Analyze current bottlenecks and recommend the best schedule optimization.'}"

LIVE TIMETABLE SNAPSHOT:
${JSON.stringify(scheduleContext || {}, null, 2)}

Return ONLY valid JSON (no markdown fences, no commentary):
{
  "summary": "2-3 crisp sentences directly answering the user's question with exact machine codes, PO numbers, and hours/days impact.",
  "bottlenecks": [
    "Short bullet naming a real bottleneck machine or at-risk PO from the snapshot"
  ],
  "recommendedAction": {
    "type": "balance_all",
    "machineCode": "HMC-01",
    "targetMachineCode": "CNC-02",
    "poNumber": "PO-4821",
    "slotId": "",
    "hours": 4,
    "reason": "Short reason for this schedule change"
  },
  "alternatives": [
    {
      "label": "Short alternative label (e.g. Add +4h/d overtime on HMC-01)",
      "type": "overtime",
      "machineCode": "HMC-01",
      "hours": 4,
      "reason": "Alternative strategy description"
    }
  ]
}

ACTION TYPE RULES (choose the exact type that matches the user's request):
- "breakdown_ripple": when the user mentions a machine breakdown, maintenance delay, or downtime for N hours. Set "machineCode" (exact code from snapshot) and "hours" (delay hours).
- "rush_po": when the user wants a specific PO finished earlier / rushed. Set "poNumber" (exact PO number from snapshot) and "hours" (extra overtime hrs/day, e.g. 4).
- "reroute_slot": when moving a specific queued job from a busy machine to an idle capable machine. Set "slotId" (if known), "machineCode", and "targetMachineCode".
- "overtime": when adding overtime hours/day to a bottleneck machine or plant-wide. Set "machineCode" (optional) and "hours" (2..8).
- "balance_all": when asking to rebalance the whole shop floor, eliminate idle waste, or optimize overall makespan.
Always reference ONLY real machine codes and PO numbers present in the snapshot.`;
}

function buildMapBalloonsPrompt(partName: string, steps: any[], balloons: any[], hasImage: boolean) {
  return `You are a senior CNC manufacturing & QA engineer at WM Industries performing precision BALLOON-TO-OPERATION MAPPING for PPAP Control Plan & PFMEA generation.
${hasImage ? "LOOK CAREFULLY AT THE ATTACHED BALLOONED ENGINEERING DRAWING IMAGE! Locate EVERY red numbered balloon (#1, #2, ...) and trace its leader line to see the exact geometric feature on the part (counterbore depth vs cross-bore center-to-flat, one-side face C.D. vs cross-bore/tapping C.D., stem OD chamfer vs bore chamfer vs port chamfer, machined flat vs unmachined raw forging profile)." : ""}

Part: ${partName || "Machined Automotive Component"}

PROCESS FLOW DIAGRAM (STRICT PRIMARY SOURCE OF TRUTH — READ EVERY STEP'S operation, machine, AND productChars):
${JSON.stringify(steps, null, 2)}

Ballooned Characteristics to Map:
${JSON.stringify(
    balloons.map((b) => ({
      balloonNo: b.balloonNo,
      parameter: b.parameter,
      specification: b.specification,
      rawText: b.rawText || b.specification,
      featureType: b.featureType,
      isReference: Boolean(b.isReference),
      measuringMethod: b.measuringMethod,
      ctq: b.ctq,
      centerXY: Array.isArray(b.bbox)
        ? [Math.round((b.bbox[1] + b.bbox[3]) / 2), Math.round((b.bbox[0] + b.bbox[2]) / 2)]
        : null,
    })),
    null,
    2
  )}

STRICT VISUAL + PFD MAPPING RULES (WORKS FOR ANY PART FAMILY: BASE EYE, ROD EYE, TRUNNION, SHAFTS, BRACKETS):
1. EXPLICIT PFD NUMBERS / FEATURES WIN FIRST:
   - If a PFD step's "productChars" or "operation" explicitly names a dimension or feature (e.g. "106.80", "98.20", "75 K7", "84.0", "290.0", "135.30", "59.90", "Centre A4 / DIN 332", "OD Threading", "ID Finish Boring & Grooving", "Drilling & Tapping", "Induction Hardening"), map that balloon to THAT exact PFD step!
2. TRACE EACH BALLOON ON THE DRAWING TO DISTINGUISH SIMILAR/DUPLICATE DIMENSIONS:
   - Look at what geometry the balloon's dimension extension lines touch on the drawing:
     * Features on the MAIN TURNED BORE / COUNTERBORE / ONE-SIDE FACE (e.g. counterbore ID Ø197/Ø154.5, through ID Ø186/Ø146, internal corner radius R0.8, axial counterbore step DEPTH 58/48, and ONE-SIDE FACE C.D. 105/95 measured from the counterbore face to the cross-bore axis) -> Map to the CNC Turning / ID Rough Turning operation (e.g. Op 20)!
     * Features on the MILLED FLATS / CROSS-BORE / GREASE/TAPPED HOLES (e.g. Total Milled Length 260/240 across flats, Cross-Bore / Tapping Center Distances 105 & 118, Cross-Bore ID Ø65.1 +0.1/0, Perpendicularity ⊥ 0.10 A, Centre-to-Flat 58, Drilled holes Ø8.5 & Ø11, Drill Depth 13, Tapped Thread M10x1.5/M22x1.5/M8x1, Surface Finish Ra 3.2/Ra 2.5 on cross-bore/milled faces) -> Map to the HMC / Cross-Bore / Drilling & Tapping operation (e.g. Op 30, or separate Boring Op + Drilling/Tapping Op if the PFD splits them into two steps like Op 40 & Op 50)!
     * On ROD EYES (with Centre Drilling -> OD Threading -> ID Finish Boring & Grooving -> Drilling & Tapping):
       - DIN 332 center hole (Ø1.6 / Ø3.35, length 3, 60°) -> Centre Drilling / Facing & Centering op!
       - Stem external thread (M88x2, M106x2), stem ODs (Ø88.8, Ø82.6 h9, Ø84.4, Ø106.8, Ø98.2), stem undercut/groove lengths (68, 24, 21, 5.2, 6.8, 2), stem chamfer (1x45° on thread), stem Ra 0.8, stem runout -> OD Threading / Stem Turning op!
       - Eye main bore (Ø75 K7), circlip groove ID (Ø78 H12) & groove width (3 H13), eye thickness/depth (35, 27.8 H12), eye through-ID (Ø70), bore chamfer (1x45° on eye bore), bore Ra 0.8/1.6 -> ID Finish Boring & Grooving op!
       - Grease/bleeder port thread (M8x1), port counterbore (Ø22), port depth (10, 1.4), port chamfer (1x45° in Detail B), port distance (84) -> Drilling & Tapping op!
     * On TRUNNIONS (with Facing & Centering -> Rough/Finish Pin OD -> Hardening -> Main Bore ID & Side Faces -> Cross Drilling/Tapping):
       - Overall pin-to-pin length (290/335/343) & DIN 332 center hole -> Facing & Centering op!
       - Pin OD (Ø50/Ø59.9/Ø60), pin length (45/50/55/60), pin fillet radii (R3, R5, R6), pin chamfer, pin circularity/runout, pin Ra 1.6, "BEFORE INDUCTION" -> Pin Dia Finish op!
       - Hardness (45±3 HRC), hardened case thickness (1±0.5), hardening length (50±2), "INDUCTION HARDENING" -> Hardening op!
       - Main Bore ID (Ø135.3/Ø175.5/Ø199 + D10), body thickness/height (80/90/95/100), bore center distance (40/45/50), parallelism/perpendicularity/cylindricity/concentricity of main bore & faces -> Main Bore ID & Both Side Face Finish op!
3. TRUE AS-FORGED RAW DIMENSIONS ONLY GO TO Op 10 (Incoming Inward Inspection):
   - ONLY unmachined raw forging outer diameters (e.g. "(Ø227)", "(Ø217.7)", "(Ø179)") and unmachined raw forging body height/width (e.g. 163 on Base Eye 197, 42±1 forging head width on Rod Eye) go to Op 10!
   - NEVER put machined features like "(260)" (milled total length) or "(Ø186)" (bored through-ID) into Op 10!
4. NEVER map any dimensional balloon to Marking, Final Inspection, or Storage steps.
5. ALSO REFINE SHOP-FLOOR PARAMETER NAME & FEATURE TYPE:
   - Return "refinedParameter" (concise shop-floor Control Plan name, e.g. "One Side Face C.D.", "Through ID", "C-Bore ID", "Depth", "Total Length", "Center Distance", "Cross Bore ID", "Drill Dia", "Drill Depth", "Thread Tap", "Centre to Flat", "Forging OD", "Forging Length", "Surface Finish", "Perpendicularity") and "refinedFeatureType" (one of "inner_diameter", "outer_diameter", "length", "center_distance", "depth", "thread", "gdt", "radius", "chamfer", "angle", "surface_finish", "process") and "isAsForged" (boolean).

Return ONLY valid JSON (no markdown fences):
{
  "mappings": [
    {
      "balloonNo": "1",
      "operationNo": "20",
      "operationName": "ID Rough Turning",
      "refinedParameter": "Depth",
      "refinedFeatureType": "depth",
      "isAsForged": false
    }
  ]
}`;
}


const DEFAULT_MODEL = "google/gemini-3-pro";

function safeModel(m: unknown): string {
  const s = typeof m === "string" ? m.trim() : "";
  return /^[\w.-]+\/[\w.-]+$/.test(s) ? s : DEFAULT_MODEL;
}

// Different Replicate models name their image field differently:
//  google/*  -> images ;  openai/* & others -> image_input (+ max_completion_tokens)
function buildModelInput(model: string, prompt: string, images?: string[]) {
  const input: Record<string, unknown> = { prompt };
  const validImgs = Array.isArray(images) ? images.filter(Boolean) : [];
  if (model.startsWith("google/")) {
    if (validImgs.length > 0) input.images = validImgs;
  } else {
    input.system_prompt = "You are a precise engineering assistant. Reply with ONLY the requested valid JSON, no markdown fences.";
    input.temperature = 0.1;
    input.max_completion_tokens = 16000;
    if (validImgs.length > 0) input.image_input = validImgs;
  }
  return input;
}

async function startPrediction(token: string, prompt: string, images: string[] | undefined, model: string) {
  const input = buildModelInput(model, prompt, images);

  let createRes: Response | null = null;
  for (let retry = 0; retry < 3; retry++) {
    createRes = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input }),
    });
    if (![429, 502, 503, 504].includes(createRes.status)) break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!createRes || !createRes.ok) {
    const errText = createRes ? await createRes.text() : "No response";
    throw new Error(`Replicate API error (${createRes?.status ?? 500}): ${errText}`);
  }
  return await createRes.json();
}

function parseOutput(prediction: any) {
  const rawOutput = Array.isArray(prediction.output)
    ? prediction.output.join("")
    : String(prediction.output ?? "");
  const match = rawOutput.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`No JSON found in output: ${rawOutput.slice(0, 250)}`);
  return JSON.parse(match[0]);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  try {
    const token = Deno.env.get("REPLICATE_API_TOKEN2") || Deno.env.get("REPLICATE_API_TOKEN");
    if (!token) {
      return new Response(JSON.stringify({ error: "REPLICATE_API_TOKEN not set" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const { action = "start", mode = "extract_pfd", imageDataUrl, imageDataUrls, shopContext, userQuery, scheduleContext, pfdText, steps, balloons, partName, predictionId } = body;
    const model = mode === "plan_timetable_copilot" ? "openai/gpt-4.1" : safeModel(body.model);

    if (action === "poll") {
      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const prediction = await pollRes.json();
      if (prediction.status === "succeeded") {
        return new Response(
          JSON.stringify({ status: "succeeded", data: parseOutput(prediction) }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (prediction.status === "failed" || prediction.status === "canceled") {
        return new Response(
          JSON.stringify({ status: prediction.status, error: prediction.error || "Prediction failed" }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ status: prediction.status, predictionId: prediction.id }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let prompt = EXTRACT_PFD_PROMPT;
    let imgs: string[] = imageDataUrl ? [imageDataUrl] : [];

    if (mode === "extract_pfd" && pfdText) {
      prompt = `${EXTRACT_PFD_PROMPT}\n\nProcess Flow Text/CSV:\n${pfdText}`;
      imgs = [];
    } else if (mode === "map_balloons") {
      prompt = buildMapBalloonsPrompt(partName || "", steps || [], balloons || [], Boolean(imageDataUrl));
      imgs = imageDataUrl ? [imageDataUrl] : [];
    } else if (mode === "generate_pfd_from_drawing") {
      prompt = GENERATE_PFD_FROM_DRAWING_PROMPT;
      imgs = imageDataUrl ? [imageDataUrl] : [];
    } else if (mode === "analyze_rfq") {
      imgs =
        Array.isArray(imageDataUrls) && imageDataUrls.length > 0
          ? imageDataUrls.slice(0, 5)
          : imageDataUrl
            ? [imageDataUrl]
            : [];
      prompt = buildAnalyzeRfqPrompt(shopContext, imgs.length);
    } else if (mode === "plan_timetable_copilot") {
      imgs = [];
      prompt = buildTimetableCopilotPrompt(userQuery || "", scheduleContext || {});
    }

    const prediction = await startPrediction(token, prompt, imgs, model);
    return new Response(
      JSON.stringify({ status: prediction.status, predictionId: prediction.id }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
