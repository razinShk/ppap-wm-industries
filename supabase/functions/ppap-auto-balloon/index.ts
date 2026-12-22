import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GDT_AND_RULES = `
SPECIAL CHARACTERISTICS / CTQ DETECTION (CRITICAL — DO NOT MISS):
- Inspect the drawing's Special Characteristics Legend in the title block (typically triangles/diamonds/badges):
  * Triangle/Diamond with "C"  = Critical Characteristic -> set "ctq": "C"
  * Triangle/Diamond with "S"  = Safety Characteristic   -> set "ctq": "S"
  * Triangle/Diamond with "F"  = Form-Fit-Function       -> set "ctq": "F"
  * Badge/Letter "P" or "SC"   = Significant / Process   -> set "ctq": "SC" (or "P" if explicitly printed as P)
- Carefully scan right next to EVERY dimension, bore, thread, and GD&T frame for these small triangle/diamond/letter symbols.
- NEVER mark every dimension as CTQ — ONLY mark dimensions that actually have a special characteristic symbol/callout on the drawing.
- If a CTQ symbol is partially obscured (e.g. by a stamp) or ambiguous, set "needsVerification": true and explain in "verificationNote" instead of guessing.

PRECISE GEOMETRIC FEATURE CLASSIFICATION (CRITICAL — DO NOT CALL EVERYTHING "Length"):
1. INNER DIAMETER vs OUTER DIAMETER (check where extension lines terminate in section views):
   - Extension lines touching INTERNAL bore / counterbore / stepped-hole / drilled-hole walls (inside cross-hatched metal, e.g. Ø197 +0.1/0, Ø186, Ø154.5 +0.1/0, Ø146, Ø65.1 +0.1/0, Ø11, Hole Ø8.5) -> "featureType": "inner_diameter", "parameter": "Inner Diameter" (or "Drill Dia" for small holes <= Ø16).
   - Extension lines spanning EXTERIOR outside silhouette (e.g. (Ø227), (Ø217.7), (Ø179), pin OD Ø50 h11, Ø60 0/-0.2) -> "featureType": "outer_diameter", "parameter": "Outer Diameter".
   - NEVER set "inner_diameter" or "outer_diameter" unless the callout actually represents a circular diameter (has Ø / DIA / Hole / Bore)!
2. CENTER DISTANCE vs DEPTH vs TOTAL LENGTH (distinguish linear dimensions carefully by extension lines):
   - CENTER DISTANCE ("featureType": "center_distance", "parameter": "Center Distance"):
     * Any linear dimension where at least one extension line terminates on a CENTERLINE / AXIS (dash-dot line) of a bore, cross-bore, pin, or tapped hole (e.g. 105 bore/tapping C.D., 118 tapping C.D., 58 cross-bore center to flat face, 45.0 C.D., 84.0 port center distance).
   - DEPTH ("featureType": "depth", "parameter": "Depth"):
     * Any axial step depth inside a counterbore, pocket, blind hole, circlip groove offset, or tap/drill depth (e.g. 58 counterbore step depth inside Ø197, 48 counterbore depth, 13 drill depth, 25 bore depth, 35 bore depth).
   - LENGTH / TOTAL LENGTH ("featureType": "length", "parameter": "Total Length" for overall part span like 260 / 240 / 163 / 343, or "Length" / "Width" for exterior face-to-face spans).

AS-FORGED REFERENCE vs MACHINED PARENTHESES RULE (CRITICAL):
- Set "isReference": true ONLY when a dimension is enclosed in parentheses like "(Ø227)", "(Ø217.7)", "(Ø179)" AND lies on an UNMACHINED raw forging/casting exterior profile (no surface roughness / machining symbol on those surfaces), OR is an unmachined raw forging overall body length (when another view machines the cross-bore/milled flats).
- If a dimension in parentheses spans MACHINED faces or a MACHINED bore (surfaces marked with Ra 3.2 / Ra 2.5 / Ra 1.6 triangles, e.g. "(260)" across milled flats or "(Ø186)" bored through-ID), set "isReference": false so machining operations and general tolerances apply properly!

GD&T SYMBOL VERIFICATION GUIDE (ISO 1101 / ASME Y14.5 — DO NOT CONFUSE THESE):
- ○  (single empty circle)              = "Circularity" (Roundness) — NEVER call this Surface Profile!
- ⌭  (circle between 2 slanted lines)   = "Cylindricity" — NEVER call this Flatness!
- ▱  (empty parallelogram, no circle)   = "Flatness"
- ◎  (two concentric circles)           = "Concentricity"
- // (two parallel slanted lines)       = "Parallelism"
- ⊥  (inverted T)                       = "Perpendicularity"
- ⌢  (semicircle arc)                   = "Profile of a Line"
- ⌓  (D-shaped closed arc)              = "Profile of a Surface"
- ↗  (single diagonal arrow)            = "Circular Runout" — NEVER confuse with Total Runout!
- ⌰  (double diagonal arrow)            = "Total Runout"
- ⌖  (crosshair circle)                 = "Position"
For EVERY GD&T frame, extract:
- "gdtSymbol": exact symbol (e.g. "↗", "○", "⌭", "⊥", "//", "◎", "⌖")
- "parameter": exact GD&T name (e.g. "Circular Runout")
- "nominal": tolerance value ONLY (e.g. "0.188")
- "datum": exact datum letters (e.g. "A", "A - B", "A | B")
- "gdtModifier": material condition modifier if present ("MMC" / "Ⓜ", "LMC" / "Ⓛ", "RFS"), else ""

CRITICAL EXTRACTION RULES:
1. READ EVERY VIEW on the drawing: Main View, Top/Side Views, Section Views (SECTION A-A), and Detail Views (DETAIL A, B, C, X).
2. DO NOT COMBINE SEPARATE CHARACTERISTICS:
   - Keep separate fit callouts (e.g. "Ø 199" alongside "D10 +0.36/+0.17") as TWO separate items.
   - Extract each process requirement (Induction Hardening length, HRC hardness, case layer thickness) separately with featureType="process".
3. THREADS (INTERNAL VS EXTERNAL):
   - Set "featureType": "thread" and "threadType": "external" for external male threads (e.g. M88x2, M106x2) or "internal" for tapped holes (e.g. M8x1, M10x1.5, M22x1.5, G1/2").
4. SURFACE ROUGHNESS:
   - Consolidate identical repeated roughness values (e.g. 3.2, 2.5, 1.6, 0.8) into one representative characteristic per value with featureType="surface_finish", unit="Ra".
5. PRESERVE FULL CALLOUT FORMAT:
   - Keep "R" for radii ("R5 TYP"), angle for chamfers ("7 X 45° TYP"), "°" for angles ("60°"), and "isTyp": true when TYP is shown.
6. STRICT EXCLUSIONS — NEVER include:
   - Outer drawing border zone grid numbers/letters (1..8, A..F).
   - Title block metadata (scale, sheet 1 of 1, drawing number, date, weight).
   - Approval/control stamps ("RELEASED FOR PRODUCTION", "CONTROLLED COPY").
   - Duplicate detections of the exact same callout at the same location.
7. "bbox": [ymin, xmin, ymax, xmax] normalized 0..1000 integer coordinates tightly enclosing the exact dimension text or GD&T frame.
8. Convert decimal commas to dots in all numbers (e.g. "65,1" -> "65.1").`;

const COMBINED_PROMPT = `You are a senior mechanical QA & metrology engineer performing precision PPAP drawing ballooning and Dimensional Result extraction.
Analyze the attached UNBALLOONED 2D engineering drawing thoroughly across ALL views, sections, details, and notes.

Extract BOTH:
1. "header": Title block metadata & general tolerances:
   - "partNo": Drawing / Part Number
   - "partName": Part Name
   - "modelNo": Model Name / Cast P/N / Forging P/N if shown, else ""
   - "rev": Revision number
   - "revDate": Revision date
   - "customerName": Customer company name (NEVER put "W.M.INDUSTRIES" — W.M. Industries is the supplier! Default to "Galipoglu Hidromas India Mfg Pvt Ltd." if not explicitly printed)
   - "material": Material spec
   - "weightKg": Weight in kg
   - "generalTolDistance": numeric distance general tolerance from the title block (e.g. 0.25), or null if unreadable/not printed! Do NOT guess 0.25 if unreadable.
   - "generalTolAngle": numeric angle general tolerance from the title block (e.g. 0.5), or null if unreadable/not printed!
   - "notes": array of general drawing notes

2. "dimensions": Array of EVERY inspection characteristic (dimensional, GD&T, thread, angle, chamfer, radius, surface finish, and process/heat-treatment specs).

Return ONLY valid JSON (no markdown fences, no commentary):
{
  "header": {
    "partNo": "83160090",
    "partName": "ROD EYE M88X2 M/C WITHOUT AIR BLEEDER (GE50)",
    "modelNo": "85000163",
    "rev": "01",
    "revDate": "26-02-2025",
    "customerName": "Galipoglu Hidromas India Mfg Pvt Ltd.",
    "material": "SAE 1035",
    "weightKg": "6.5",
    "generalTolDistance": 0.25,
    "generalTolAngle": 0.5,
    "notes": []
  },
  "dimensions": [
    {
      "parameter": "Center Distance",
      "rawText": "105",
      "nominal": "105",
      "tolerance": "",
      "unit": "mm",
      "datum": "",
      "gdtSymbol": "",
      "gdtModifier": "",
      "threadType": "",
      "featureType": "center_distance",
      "ctq": "",
      "isReference": false,
      "isTyp": false,
      "needsVerification": false,
      "verificationNote": "",
      "bbox": [540, 525, 580, 545]
    }
  ]
}

"featureType" must be one of:
"inner_diameter", "outer_diameter", "bore", "length", "center_distance", "depth", "thread", "gdt", "radius", "chamfer", "angle", "surface_finish", "process", "other".
${GDT_AND_RULES}`;

const TILE_DIMENSIONS_PROMPT = `You are a senior mechanical QA & metrology engineer performing precision PPAP drawing ballooning on a zoomed quadrant tile of a 2D engineering drawing.
Extract EVERY inspection characteristic visible in this tile.

Return ONLY valid JSON (no markdown fences):
{
  "dimensions": [
    {
      "parameter": "Center Distance",
      "rawText": "105",
      "nominal": "105",
      "tolerance": "",
      "unit": "mm",
      "datum": "",
      "gdtSymbol": "",
      "gdtModifier": "",
      "threadType": "",
      "featureType": "center_distance",
      "ctq": "",
      "isReference": false,
      "isTyp": false,
      "needsVerification": false,
      "verificationNote": "",
      "bbox": [540, 525, 580, 545]
    }
  ]
}
"featureType" must be one of:
"inner_diameter", "outer_diameter", "bore", "length", "center_distance", "depth", "thread", "gdt", "radius", "chamfer", "angle", "surface_finish", "process", "other".
${GDT_AND_RULES}`;


const DEFAULT_MODEL = "google/gemini-3-pro";

function safeModel(m: unknown): string {
  const s = typeof m === "string" ? m.trim() : "";
  return /^[\w.-]+\/[\w.-]+$/.test(s) ? s : DEFAULT_MODEL;
}

// Different Replicate models name their image field differently:
//  google/*  -> images ;  openai/* & others -> image_input (+ max_completion_tokens)
function buildModelInput(model: string, prompt: string, imageDataUrl?: string) {
  const input: Record<string, unknown> = { prompt };
  if (model.startsWith("google/")) {
    if (imageDataUrl) input.images = [imageDataUrl];
  } else {
    input.system_prompt = "You are a precise engineering assistant. Reply with ONLY the requested valid JSON, no markdown fences.";
    input.temperature = 0.1;
    input.max_completion_tokens = 16000;
    if (imageDataUrl) input.image_input = [imageDataUrl];
  }
  return input;
}

async function startPrediction(token: string, prompt: string, imageDataUrl: string, model: string) {
  let createRes: Response | null = null;
  for (let retry = 0; retry < 3; retry++) {
    createRes = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input: buildModelInput(model, prompt, imageDataUrl) }),
    });
    if (![429, 502, 503, 504].includes(createRes.status)) break;
    const errText = await createRes.text();
    let waitSec = 4;
    try {
      const parsedErr = JSON.parse(errText);
      if (typeof parsedErr.retry_after === "number") {
        waitSec = Math.min(12, Math.max(2, parsedErr.retry_after + 1));
      }
    } catch {
      // default waitSec
    }
    if (retry === 2) throw new Error(`Replicate API error (${createRes.status}): ${errText}`);
    await new Promise((r) => setTimeout(r, waitSec * 1000));
  }
  if (!createRes || !createRes.ok) {
    const errText = createRes ? await createRes.text() : "No response";
    throw new Error(`Replicate API error (${createRes?.status ?? 500}): ${errText}`);
  }
  return await createRes.json();
}

function parsePredictionOutput(prediction: any) {
  const rawOutput = Array.isArray(prediction.output)
    ? prediction.output.join("")
    : String(prediction.output ?? "");
  const objMatch = rawOutput.match(/\{[\s\S]*\}/);
  if (!objMatch) {
    throw new Error(`No JSON found in model output: ${rawOutput.slice(0, 300)}`);
  }
  return { parsed: JSON.parse(objMatch[0]), raw: rawOutput };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const token = Deno.env.get("REPLICATE_API_TOKEN2") || Deno.env.get("REPLICATE_API_TOKEN");
    if (!token) {
      return new Response(
        JSON.stringify({ error: "REPLICATE_API_TOKEN is not set in Edge Function Secrets." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json();
    const { action = "sync", mode = "combined", imageDataUrl, tileNote = "", predictionId } = body;
    const model = safeModel(body.model);

    if (action === "poll") {
      if (!predictionId) {
        return new Response(
          JSON.stringify({ error: "Missing predictionId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const prediction = await pollRes.json();
      if (prediction.status === "succeeded") {
        const { parsed, raw } = parsePredictionOutput(prediction);
        return new Response(
          JSON.stringify({ status: "succeeded", data: parsed, raw }),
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

    if (!imageDataUrl) {
      return new Response(
        JSON.stringify({ error: "Missing imageDataUrl" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const basePrompt = mode === "tile" ? TILE_DIMENSIONS_PROMPT : COMBINED_PROMPT;
    const prompt = tileNote ? `${basePrompt}\n\nContext: ${tileNote}` : basePrompt;

    const prediction = await startPrediction(token, prompt, imageDataUrl, model);

    if (action === "start") {
      return new Response(
        JSON.stringify({ status: prediction.status, predictionId: prediction.id }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let current = prediction;
    let attempts = 0;
    while (
      (current.status === "starting" || current.status === "processing") &&
      current.urls?.get &&
      attempts < 30
    ) {
      await new Promise((r) => setTimeout(r, 1500));
      const pollRes = await fetch(current.urls.get, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (pollRes.ok) current = await pollRes.json();
      attempts++;
    }
    if (current.status !== "succeeded") {
      throw new Error(`Replicate prediction ${current.status}: ${current.error || "Timed out"}`);
    }
    const { parsed, raw } = parsePredictionOutput(current);
    return new Response(
      JSON.stringify({ mode, data: parsed, raw }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
