import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResp(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface OperationPlanInput {
  id: string;
  step: number;
  opLabel?: string;
  operation: string;
  machine: string;
  productChars?: string;
  processChars?: string;
  controlMethod?: string;
}

function cleanPartNameForTitleBlock(raw: string, partNo: string): string {
  let s = (raw || "").trim();
  if (partNo) {
    const escaped = partNo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(`^${escaped}\\s*[-_–—]?\\s*`, "i"), "");
  }
  s = s.replace(/\s*\bREV[\s._-]*\d+\b.*$/i, "").replace(/\s*\bEDITED\b.*$/i, "").trim();
  if (s.includes("(") && !s.includes(")")) s = `${s})`;
  return s || "MACHINED COMPONENT";
}

function buildEngineeringPlannerPrompt(operations: OperationPlanInput[]): string {
  const opsList = operations
    .map(
      (op) =>
        `- id="${op.id}" | ${op.opLabel || `OP${String(op.step).padStart(2, "0")}`} | Operation: "${op.operation}" | Machine: "${op.machine}" | PFD Product Chars: "${op.productChars || ""}"`
    )
    .join("\n");

  return `You are a Senior CNC Manufacturing & PPAP Process Engineer analyzing the attached 2D Engineering Drawing together with the Process Flow Diagram (PFD) operations below.

PFD OPERATIONS TO PLAN:
${opsList}

YOUR JOB:
Read EVERY dimension, tolerance, GD&T symbol, thread callout, surface finish (Ra), and title-block field from the attached 2D Engineering Drawing accurately, and map the EXACT dimensions to each operation so our 2D Process Control Plan generator has 100% accurate data (zero hallucinations).

STRICT ENGINEERING RULES:
1. NEVER invent tolerances or ISO fits (like H7, h7, ±0.1) that are NOT printed on the drawing! If a machined dimension has no explicit tolerance, use the drawing's general tolerance (e.g. ±0.25) or mark raw/forged envelope dims as "(Ref)" / "±1.0".
2. NEVER mix features between operations:
   - Incoming Inspection (OP10): ONLY raw forging/casting envelope checks (overall raw length, raw OD/height, raw material grade & hardness, forging integrity). Do NOT put finish machined bores here.
   - Rough Turning / ID Rough Turning (e.g. OP20): ONLY the ID bore(s), one-side face, and outer face/step actually cut in that turning setup. Explicitly list features from OTHER ops (like cross-bore, tapping, total milled length) under "excludeFeatures".
   - Finish / HMC / Cross-Bore / Drilling & Tapping (e.g. OP30): ONLY the dimensions machined in that setup (total length, center distance, finish cross-bore ID with exact tolerance, tapped holes, perpendicularity/runout GD&T, surface roughness Ra).
3. NEVER put CNC cutting parameters ("Spindle Speed", "Feed Rate", "Tool Life") in "controlRows". Every row MUST be a real dimensional, GD&T, surface finish, or material/visual inspection characteristic from the drawing/PFD.
4. Keep 4 to 6 crisp "controlRows" per operation, numbered "1", "2", "3", ... matching the exact circled balloons to draw on that sheet. Match realistic gauges (e.g. Bore Gauge / Bore Micrometer for tight bores, Vernier Caliper for ±0.25+ lengths, Thread Plug/Ring Gauge for threads, CMM for GD&T).
5. Read the EXACT Title Block values from the attached 2D drawing ("partNo", "partName", "drawingRev", "material", "weightKg").
6. Write a vivid, exact "partGeometrySummary" describing the true 2D silhouette of this part from the drawing — explicitly naming any protruding eye boss, clevis, trunnion pins, flange, or asymmetric feature so the 2D renderer NEVER simplifies the part into a plain symmetric cylinder/bushing!

Reply with ONLY valid JSON (no markdown fences) matching this exact schema:
{
  "header": {
    "partNo": "exact part number from drawing title block",
    "partName": "exact part name from drawing title block",
    "drawingRev": "00",
    "material": "exact material e.g. SAE 1030/1035",
    "weightKg": "exact weight number e.g. 8.51"
  },
  "partGeometrySummary": "2-sentence exact geometric description of the part's 2D profile, asymmetric bosses/eyes/pins, bores, and proportions from the reference drawing",
  "operations": [
    {
      "id": "exact id from PFD list above",
      "viewsToDraw": "exact 2D views copied from the reference drawing (e.g. 'Hatched 2D SECTION A-A showing the full cylinder body AND protruding eye boss + 2D End View')",
      "fixtureSetup": "exact CLAMP (T-arrow), REST (down arrow), and LOCATE (triangle) contact surfaces ON SECTION A-A ONLY for this machine",
      "excludeFeatures": "comma-separated features belonging to OTHER operations that must NOT be dimensioned on this sheet",
      "controlRows": [
        {
          "balloonNo": "1",
          "parameter": "Short crisp parameter name (e.g. Main Bore ID Rough)",
          "specification": "Exact value & tolerance from drawing (e.g. Ø154.5 +0.1/0)",
          "measuringMethod": "Vernier Caliper / Bore Gauge / Depth Micrometer / Thread Plug Gauge / CMM"
        }
      ]
    }
  ]
}`;
}

function buildProcessControlPlanPrompt(params: {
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
}): string {
  const h = params.partHeader || {};
  const op = params.operation;
  const ctx = params.engineeringContext || {};
  const opCode = op.opLabel || `OP${String(op.step).padStart(2, "0")}`;
  const sheetStr = `${String(op.sheetIndex).padStart(2, "0")} OF ${String(op.totalSheets).padStart(2, "0")}`;
  const partNo = (h.partNo || "").trim() || "AS PER DRG";
  const partName = cleanPartNameForTitleBlock(h.partName || "", partNo);
  const rev = (h.drawingRev || "00").trim();
  const material = (h.material || "").trim() || "AS PER DRG";
  const weight = h.weightKg ? `${String(h.weightKg).replace(/kg/gi, "").trim()} KG` : "AS PER DRG";
  const preparedBy = (h.preparedBy || "").replace(/^prepared\s*by\s*:?\s*/i, "").trim() || "Mr. Rakesh";
  const approvedBy = (h.approvedBy || "").replace(/^approved\s*by\s*:?\s*/i, "").trim() || "Mr. Vinayak Aute";
  const baseDoc = (h.docNo || "WMI/PCP").trim().replace(/-+$/, "");
  const docNo = `${baseDoc}-${opCode.replace(/^OP/i, "")}`;
  const dateStr = h.date || new Date().toLocaleDateString("en-GB").replace(/\//g, "-");

  const isIncoming =
    op.operation.toLowerCase().includes("incoming") ||
    op.operation.toLowerCase().includes("inward") ||
    op.step === 0;

  const hasGroundedSpecs = Array.isArray(params.mappedSpecs) && params.mappedSpecs.length > 0;
  const specsLines = hasGroundedSpecs
    ? params.mappedSpecs!
        .slice(0, 6)
        .map((s, idx) => {
          const bNo = s.balloonNo && s.balloonNo !== "-" ? `(${s.balloonNo})` : "-";
          return `  Sl ${idx + 1} | Ref ${bNo} | ${s.parameter || "Dimension"} | ${
            s.specification || "As per Drg"
          } | ${s.measuringMethod || "Vernier / Bore Gauge"} | 1st pc & Every 5 pcs | Setup approval & 1/Shift | RW/REJ`;
        })
        .join("\n")
    : `  Create 4 to 5 dimensional rows ONLY from the reference drawing (NEVER invent H7/h7 fits or Spindle Speed/Feed Rate/Tool Life):
  - Product Characteristics: ${op.productChars || "Dimensions as per drawing"}
  - Control Method: ${op.controlMethod || "First-Piece Setup Inspection & In-Process Check"}`;

  const geometryLock = ctx.partGeometrySummary
    ? `VISUAL-TRACE GEOMETRY LOCK (MANDATORY):
${ctx.partGeometrySummary}
TRACE/COPY the exact 2D part silhouette, protruding bosses/eyes/pins, bores, and proportions directly from the attached reference engineering drawing. DO NOT simplify the part into a generic symmetric cylinder, spool, or bushing!`
    : `VISUAL-TRACE GEOMETRY LOCK (MANDATORY):
TRACE/COPY the exact 2D part silhouette — INCLUDING all protruding eyes, bosses, clevises, pins, lugs, and bores — directly from the attached reference engineering drawing. Even for CNC Turning, DO NOT delete asymmetric bosses or replace the part with a generic symmetric spool/bushing!`;

  const viewsBlock = isIncoming
    ? `- LEFT & CENTER 2D DRAWING ZONE: Trace 2 clean pure-2D black-line orthographic views (${ctx.viewsToDraw || "Front View + Side/Section View"}) directly from the attached reference drawing showing the full raw forging/casting silhouette. Strip unrelated finish tolerances and overlay ONLY the blue dimensions + inline circled balloons from the Control Details table.`
    : `- LEFT & CENTER 2D DRAWING ZONE: Trace clean pure-2D black-line views (${ctx.viewsToDraw || "Large hatched 2D SECTION A-A + matching 2D Orthographic Front/Side View"}) directly from the attached reference drawing, preserving the FULL true part silhouette for ${opCode} (${op.operation}) on ${op.machine}:
  • INLINE BALLOONS RULE: Place each circled balloon (①, ②, ③...) DIRECTLY ADJACENT to its blue dimension number on the dimension line — NEVER draw separate orphan balloon leader arrows pointing to corners or empty flanges! Every balloon number in the table must appear EXACTLY ONCE.
  • FIXTURE SYMBOLS (ON SECTION A-A ONLY): ${ctx.fixtureSetup || `Place crisp blue CLAMP (T-arrow), REST (down arrow), and LOCATE (filled triangle) symbols directly on the contact faces of SECTION A-A showing how ${op.machine} holds the part.`} DO NOT place stray clamping arrows or random letters (like "E ->") on the End/Side view!
  • SURFACE FINISH: ONLY draw Ra roughness symbols if explicitly listed in the Control Details table — never add duplicate or clipped Ra symbols.
  ${ctx.excludeFeatures ? `• EXCLUDE OTHER-OP FEATURES: Do NOT dimension ${ctx.excludeFeatures}.` : ""}`;

  return `Create an ultra-clean A3 landscape (16:9) SolidWorks/AutoCAD PURE 2D "PROCESS CONTROL PLAN" engineering drawing for ${opCode} (${op.operation.toUpperCase()}) of "${partName}" (Part No. ${partNo}, Rev ${rev}, Material: ${material}, Weight: ${weight}, Machine: ${op.machine}).

${geometryLock}

STRICT ZERO-ERROR CAD RULES:
1. PURE 2D ONLY: Black-line 2D orthographic & hatched 2D cross-section views on pure white background. ZERO 3D isometric views, ZERO 3D cutaways, ZERO shaded 3D solids.
2. EXACT TABLE ONLY: In "Control Details - ${opCode}", write plain uncircled digits (1, 2, 3...) in "Sl no" and circled numbers (①, ②, ③...) ONLY in "Ballooning Ref". Render ONLY the exact rows below — NEVER add Spindle Speed, Feed Rate, Tool Life, or unrequested fits.
3. REAL ISO SYMBOLS ONLY: Never write literal text "GD&T" inside a frame; use real ISO symbols (⊥, ◎, //, ↗, Ra) only when specified in the table.
4. EXACT A3 BORDER GRID: Top & bottom zones strictly "8 | 7 | 6 | 5 | 4 | 3 | 2 | 1" left-to-right; left & right zones strictly "D | C | B | A" top-to-bottom.

A3 SHEET LAYOUT:
- TOP-RIGHT TABLE ("Control Details - ${opCode}"): Columns: Sl no | Ballooning Ref | Parameter | Specification | Measurement Method | Operator (Inspection Freq / Record Freq) | Quality Inspector (Inspection Freq / Record Freq) | Reaction Plan.
${specsLines}
${viewsBlock}
- BOTTOM-LEFT NOTES (compact clean black CAD font):
  "NOTE:" 1. USE PROPER DEBURRING TOOL. 2. VISUAL INSPECTION MUST BE 100% REQUIRED. 3. REMOVE ALL BURRS & SHARP EDGES. 4. ENSURE AFTER DEBURRING NO SCRATCH AND DENT MARK.
  "PART HANDLING INSTRUCTION:" 1. PUT THE MACHINED PART ON PLASTIC PALLET OR WOODEN BOX CAREFULLY. 2. USE 12mm PLY AND PP SHEET OR FOAM SHEET FOR VERTICAL STORAGE. 3. PALLET MUST BE CLEAN OF DUST, BURRS AND ANY OTHER GARBAGE. 4. KEEP DISTANCE BETWEEN EACH PART FOR AVOIDING SCRATCHES & DAMAGES. 5. USE RUST PREVENTIVE OIL AFTER WASH MACHINING AREA.
- BOTTOM-CENTER: Blue rectangular stamp "MASTER COPY".
- BOTTOM-RIGHT TITLE BLOCK: Red header "PROCESS CONTROL PLAN". Left legend: CLAMP (T-arrow), REST (down arrow), LOCATE (filled triangle). Fields:
  OP. NAME: ${op.operation.toUpperCase()} | OP. NO.: ${opCode} | PART NO.: ${partNo} | DRW. NO.: ${partNo} | D. REV. NO.: ${rev} | MACHINE: ${op.machine} | MATERIAL: ${material} | WEIGHT: ${weight} | SCALE: NTS | THIRD ANGLE PROJ. | SIZE: A3 | PREPARED: ${preparedBy} | APPROVED: ${approvedBy} | DATE: ${dateStr} | PART NAME: ${partName} | SHEET: ${sheetStr} | PROCESS PLAN NO.: ${docNo} | REV. NO.: ${rev}.
${params.extraNotes ? `\nUSER TWEAK:\n${params.extraNotes}\n` : ""}
Keep every CAD line, hatch, inline balloon, table border, and text label razor-sharp and 100% legible like a real SolidWorks engineering PDF export.`;
}

async function runReplicateWithRetry(token: string, url: string, input: Record<string, unknown>) {
  let res: Response | null = null;
  for (let retry = 0; retry < 3; retry++) {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input }),
    });
    if (![429, 502, 503, 504].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  return res;
}

async function runGeminiFlashLiteDirect(
  geminiKey: string,
  prompt: string,
  imageDataUrl: string
): Promise<{ plan: unknown; model: string } | null> {
  const match = imageDataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const base64Data = match[2];
  const model = "gemini-2.5-flash-lite";

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      geminiKey
    )}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: base64Data } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    }
  );
  if (!resp.ok) return null;
  const json = await resp.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const objMatch = String(text).match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  return { plan: JSON.parse(objMatch[0]), model };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const token = Deno.env.get("REPLICATE_API_TOKEN2") || Deno.env.get("REPLICATE_API_TOKEN");
    const geminiKey = Deno.env.get("GEMINI_API_KEY");
    if (!token) {
      return jsonResp({ error: "REPLICATE_API_TOKEN is not set in Edge Function Secrets." }, 500);
    }

    const body = await req.json();
    const action = String(body.action || "start");

    // STAGE 1: Lightweight Engineering Vision Planner (gemini-2.5-flash-lite direct -> fallback Replicate google/gemini-2.5-flash)
    if (action === "plan") {
      const drawingImageDataUrl = String(body.drawingImageDataUrl || "");
      const operations = Array.isArray(body.operations) ? body.operations : [];
      if (!drawingImageDataUrl || operations.length === 0) {
        return jsonResp({ error: "Missing drawingImageDataUrl or operations for planning." }, 400);
      }

      const planPrompt = buildEngineeringPlannerPrompt(operations);

      // 1) Prefer ultra-fast, low-cost gemini-2.5-flash-lite directly if GEMINI_API_KEY is available
      if (geminiKey) {
        try {
          const direct = await runGeminiFlashLiteDirect(geminiKey, planPrompt, drawingImageDataUrl);
          if (direct?.plan) {
            return jsonResp({
              status: "succeeded",
              plan: direct.plan,
              model: direct.model,
            });
          }
        } catch {
          // Fall through to Replicate
        }
      }

      // 2) Fallback: Replicate google/gemini-2.5-flash (small & fast)
      const planModel = "google/gemini-2.5-flash";
      const createRes = await runReplicateWithRetry(
        token,
        `https://api.replicate.com/v1/models/${planModel}/predictions`,
        { prompt: planPrompt, images: [drawingImageDataUrl] }
      );

      if (!createRes || !createRes.ok) {
        const errText = createRes ? await createRes.text() : "No response";
        return jsonResp(
          { error: `Vision planner error (${createRes?.status ?? 500}): ${errText.slice(0, 220)}` },
          502
        );
      }

      const prediction = await createRes.json();
      return jsonResp({
        status: prediction.status,
        predictionId: prediction.id,
        model: planModel,
      });
    }

    // STAGE 1: Poll (for Replicate fallback)
    if (action === "poll_plan") {
      const predictionId = String(body.predictionId || "");
      if (!predictionId) return jsonResp({ error: "Missing predictionId" }, 400);

      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const prediction = await pollRes.json();

      if (prediction.status === "succeeded") {
        const rawOutput = Array.isArray(prediction.output)
          ? prediction.output.join("")
          : String(prediction.output ?? "");
        const match = rawOutput.match(/\{[\s\S]*\}/);
        if (!match) {
          return jsonResp({ status: "failed", error: "Planner returned non-JSON output." }, 502);
        }
        try {
          const plan = JSON.parse(match[0]);
          return jsonResp({ status: "succeeded", plan });
        } catch {
          return jsonResp({ status: "failed", error: "Could not parse planner JSON." }, 502);
        }
      }
      if (prediction.status === "failed" || prediction.status === "canceled") {
        return jsonResp(
          { status: prediction.status, error: prediction.error || "Vision planning failed" },
          502
        );
      }
      return jsonResp({ status: prediction.status, predictionId: prediction.id });
    }

    // STAGE 2: Image Generation (poll)
    if (action === "poll") {
      const predictionId = String(body.predictionId || "");
      if (!predictionId) return jsonResp({ error: "Missing predictionId" }, 400);

      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const prediction = await pollRes.json();

      if (prediction.status === "succeeded") {
        const out = prediction.output;
        const imageUrl = Array.isArray(out) ? String(out[0] || "") : String(out || "");
        if (!imageUrl) {
          return jsonResp({ status: "failed", error: "Model returned no image URL." }, 502);
        }
        return jsonResp({ status: "succeeded", imageUrl });
      }
      if (prediction.status === "failed" || prediction.status === "canceled") {
        return jsonResp(
          { status: prediction.status, error: prediction.error || "Image generation failed" },
          502
        );
      }
      return jsonResp({ status: prediction.status, predictionId: prediction.id });
    }

    // STAGE 2: Image Generation (start)
    const drawingImageDataUrl = String(body.drawingImageDataUrl || "");
    if (!drawingImageDataUrl) {
      return jsonResp({ error: "Missing engineering drawing image." }, 400);
    }
    if (!body.operation) {
      return jsonResp({ error: "Missing operation details." }, 400);
    }

    const prompt = buildProcessControlPlanPrompt({
      partHeader: body.partHeader || {},
      operation: body.operation,
      mappedSpecs: body.mappedSpecs || [],
      engineeringContext: body.engineeringContext || {},
      extraNotes: body.extraNotes || "",
    });

    const createRes = await runReplicateWithRetry(
      token,
      "https://api.replicate.com/v1/models/google/nano-banana-pro/predictions",
      {
        prompt,
        image_input: [drawingImageDataUrl],
        aspect_ratio: "16:9",
        resolution: body.resolution === "4K" ? "4K" : "2K",
        output_format: "png",
        safety_filter_level: "block_only_high",
      }
    );

    if (!createRes || !createRes.ok) {
      const errText = createRes ? await createRes.text() : "No response";
      return jsonResp(
        { error: `Replicate image generation error (${createRes?.status ?? 500}): ${errText.slice(0, 220)}` },
        502
      );
    }

    const prediction = await createRes.json();
    return jsonResp({
      status: prediction.status,
      predictionId: prediction.id,
      model: "google/nano-banana-pro",
    });
  } catch (err: any) {
    return jsonResp({ error: err?.message || "Internal server error" }, 500);
  }
});
