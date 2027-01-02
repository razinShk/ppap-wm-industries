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
Read the exact dimensions, tolerances, GD&T, and title block printed on the attached 2D Engineering Drawing, and map ONLY the parameters explicitly requested in each operation's "PFD Product Chars" — ZERO padding, ZERO hallucinated numbers, ZERO borrowing from other operations!

STRICT ZERO-HALLUCINATION RULES (MANDATORY):
1. STRICT PFD-ONLY PARAMETER RULE (ONE DIMENSION PER ROW):
   - Look at each operation's "PFD Product Chars" column above. Output ONLY rows that directly correspond to the items listed in THAT operation's PFD Product Chars!
   - ONE DIMENSION PER ROW: Never cram two separate dimensions into one row! If PFD says "ID and One Side Face, Outer Face Dimension", split into 3 clean rows: Row 1 = Main Bore ID, Row 2 = One Side Face / Width, Row 3 = Outer Face / OD — so every dimension gets its own circled balloon!
   - NEVER add Surface Roughness (Ra) as a row unless "Surface Finish" or "Ra" is explicitly written in that operation's PFD Product Chars!
   - NEVER add CNC cutting parameters ("Spindle Speed", "Feed Rate", "Tool Life") in "controlRows".
2. VERIFY EVERY NUMBER ON THE 2D DRAWING:
   - Every numeric value you put in "specification" MUST actually be printed on the attached 2D drawing! Always preserve BOTH upper and lower tolerance limits (e.g. "Ø154.5 +0.1/0", never drop "/0").
   - NEVER invent numbers (like 48 or 153) that are NOT visibly printed on the 2D drawing! If the PFD says "ID and One Side Face, Outer Face Dimension" and the drawing only shows Ø154.5 +0.1/0, 95, and (Ø179), use ONLY those real printed values (never invent 48!).
   - NEVER copy a bore tolerance (like "+0.1/0") onto an unmachined/forged outer diameter (e.g., if OD is "(Ø179)" on the drawing, write "(Ø179) Ref", NOT "Ø179 +0.1/0"!).
   - NEVER invent ISO fits (like H7, h7, ±0.1) that are NOT printed on the drawing! If a machined dimension has no explicit tolerance, use the drawing's general tolerance (e.g. ±0.25).
3. NEVER MIX FEATURES BETWEEN OPERATIONS (MAIN BORE vs. CROSS-BORE RULE):
   - Incoming Inspection (OP10): ONLY raw forging/casting envelope checks (raw length/OD, material grade, hardness, forging integrity).
   - ID Rough Turning / Turning (CNC Turning Lathe, e.g. OP20): ALWAYS cuts the LARGE MAIN CYLINDRICAL BORE (e.g. Ø154.5, Ø197, Ø220.5) and its adjacent side face / outer body OD (e.g. 95, Ø179). NEVER assign a smaller perpendicular cross-bore (e.g. Ø65.1, Ø75) or boss offset (58) to CNC ID Turning — those belong to HMC/VMC! Explicitly put ALL other-op features (cross-bore Ø65.1, total length 240, center distance 108, boss offset 58, tapped holes M10x1.5, detail views) into "excludeFeatures"!
   - Finish / HMC / Cross-Bore / Drilling & Tapping (e.g. OP30): ONLY the dimensions machined in that setup (total length, center distance, cross-bore ID, tapped holes, GD&T, Ra).
4. MACHINE-SPECIFIC CLAMPING LOGIC ("fixtureSetup"):
   - IMPORTANT: In "fixtureSetup", describe ONLY geometric surfaces in plain words — NEVER include numeric dimensions (like "Ø179" or "Ø154.5") or datum letters (like "face A") inside "fixtureSetup", because the image model will mistakenly draw those numbers/letters onto the drawing!
   - For CNC Turning / Lathe: "CLAMP with 2 vertical inward T-arrows on top & bottom outer cylindrical body, REST with down-arrow against back flat face, LOCATE with filled triangle on main bore centerline."
   - For HMC / VMC / Milling / Drilling: "REST with down-arrows on machined flat datum face, LOCATE with filled triangle on main bore axis, CLAMP with T-arrow from above."
5. Read the EXACT Title Block values from the attached 2D drawing ("partNo", "partName", "drawingRev", "material", "weightKg").
6. Write a concise, exact "partGeometrySummary" describing the TRUE 2D silhouette & symmetry of this part from the drawing: explicitly state whether the main bore is an OPEN through-bore or blind/closed, and whether bosses/ears/pins are SYMMETRIC on two opposite sides (e.g. Base Eye / Trunnion) or on ONE side only (e.g. Rod Eye). NEVER call a symmetric two-ear part "asymmetric"!

Reply with ONLY valid JSON (no markdown fences) matching this exact schema:
{
  "header": {
    "partNo": "exact part number from drawing title block",
    "partName": "exact part name from drawing title block",
    "drawingRev": "00",
    "material": "exact material e.g. SAE 1030/1035",
    "weightKg": "exact weight number e.g. 8.51"
  },
  "partGeometrySummary": "2-sentence exact geometric description of the part's 2D profile, open/closed bore, true symmetry (symmetric 2-ear vs 1-side lug), and proportions from the reference drawing",
  "operations": [
    {
      "id": "exact id from PFD list above",
      "viewsToDraw": "For CNC Turning / single-axis ops: '1 SINGLE large hatched SECTION A-A ONLY (no second view)'. Only request a 2nd flat 2D orthographic view for Incoming (OP10) or multi-axis HMC/tapping ops — NEVER any 3D or isometric wireframe!",
      "fixtureSetup": "exact machine-appropriate CLAMP (T-arrow), REST (down arrow), and LOCATE (triangle) contact surfaces ON SECTION A-A ONLY",
      "excludeFeatures": "comma-separated list of ALL dimensions, holes, taps, and detail views belonging to OTHER operations that must be ERASED from this sheet",
      "controlRows": [
        {
          "balloonNo": "1",
          "parameter": "Exact parameter matching PFD (e.g. Main Bore ID Rough)",
          "specification": "Exact value & tolerance actually printed on the 2D drawing",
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
  const isTurning = op.machine.toLowerCase().includes("turning") || op.operation.toLowerCase().includes("turning");

  const hasGroundedSpecs = Array.isArray(params.mappedSpecs) && params.mappedSpecs.length > 0;
  const rowCount = hasGroundedSpecs ? Math.min(6, params.mappedSpecs!.length) : 3;

  const specsLines = hasGroundedSpecs
    ? params.mappedSpecs!
        .slice(0, 6)
        .map((s, idx) => {
          const bNo = s.balloonNo && s.balloonNo !== "-" ? `(${s.balloonNo})` : "-";
          return `  Row ${idx + 1}: Sl no="${idx + 1}" | Ballooning Ref="${bNo}" | Parameter="${
            s.parameter || "Dimension"
          }" | Specification="${s.specification || "As per Drg"}" | Measurement Method="${
            s.measuringMethod || "Vernier / Bore Gauge"
          }" | Operator Freq="1st pc & 1/5 pcs" | Quality Inspector Freq="Setup & 1/Shift" | Reaction Plan="RW/REJ"`;
        })
        .join("\n")
    : `  Render ONLY rows matching these exact PFD characteristics (DO NOT invent extra rows, DO NOT add Ra/Spindle Speed/Feed Rate):
  - PFD Product Characteristics: ${op.productChars || "Dimensions as per drawing"}
  - Operator Freq="1st pc & 1/5 pcs" | Quality Inspector Freq="Setup & 1/Shift" | Reaction Plan="RW/REJ"`;

  const geometryLock = ctx.partGeometrySummary
    ? `PART SILHOUETTE LOCK:\n${ctx.partGeometrySummary}\nPreserve this EXACT 2D part outline and proportions from the attached reference drawing (keep all protruding eyes/bosses/lugs — NEVER morph into a plain symmetric cylinder).`
    : `PART SILHOUETTE LOCK: Preserve the EXACT 2D part outline and proportions from the attached reference drawing (keep all protruding eyes/bosses/lugs — NEVER morph into a plain symmetric cylinder).`;

  const defaultFixture = isTurning
    ? `CNC TURNING LATHE FIXTURE (ON SECTION A-A ONLY): Draw 2 bold blue CLAMP T-shaped arrows pointing VERTICALLY INWARD onto the top & bottom outer OD surfaces (top T-arrow pointing DOWN, bottom T-arrow pointing UP — never sideways!), 1–2 blue REST arrows pressing against the back datum face, and 1 blue LOCATE filled triangle on the bore centerline.`
    : `MACHINING FIXTURE (ON SECTION A-A ONLY): Draw 1–2 blue REST arrows on the datum face, 1 blue LOCATE filled triangle on the datum bore/axis, and 1–2 bold blue CLAMP T-shaped arrows pressing inward onto the clamped face.`;

  const viewsBlock = isIncoming
    ? `- LEFT & CENTER 2D DRAWING AREA:
  • Draw clean black-line 2D orthographic view(s) (${ctx.viewsToDraw || "1 Front View + 1 Side View"}) preserving the exact part silhouette from the reference drawing. NEVER copy any 3D isometric wireframe from the reference PDF!
  • ERASE ALL existing black dimension lines, detail zooms, and tapped-hole callouts from the reference drawing!
  • Draw ONLY the ${rowCount} active dimensions from the Control Details table in BRIGHT BLUE — each dimension value printed clearly ONCE with its inline circled balloon (①, ②, ...).`
    : isTurning
    ? `- LEFT & CENTER 2D DRAWING AREA (1 SINGLE LARGE HATCHED "SECTION A-A" ONLY — NO SECOND VIEW!):
  • Draw ONLY ONE large, centered, crisp black-line hatched "SECTION A-A" view cutting along the lathe turning axis, preserving the EXACT open/through-bore profile and symmetry of the reference drawing for ${opCode} (${op.operation}). If the main bore is an open through-bore in the reference drawing, keep BOTH ends open (NEVER close one end into a cup!). Label it strictly "SECTION A-A" (NEVER write "2D SECTION A-A" and NEVER draw stray section cutting-plane "A →" arrows around SECTION A-A!).
  • DO NOT DRAW A SECOND VIEW, DO NOT DRAW A "2D Side View", AND NEVER COPY ANY 3D ISOMETRIC WIREFRAME FROM THE REFERENCE PDF! Leave clean engineering whitespace between SECTION A-A and the right-hand table.
  • CRITICAL CLEANUP RULE: ERASE ALL existing black dimension lines, detail views, and ALL other-operation dimensions! ${
    ctx.excludeFeatures ? `SPECIFICALLY ERASE AND OMIT: ${ctx.excludeFeatures}.` : ""
  }
  • BRIGHT BLUE ACTIVE DIMENSIONS ONLY (NO DUPLICATES, NO BLANK BALLOONS): Draw ZERO black dimensions. Draw ONLY the exact ${rowCount} active dimensions from the Control Details table in crisp BRIGHT BLUE — each dimension MUST appear EXACTLY ONCE (never draw Ø154.5 on both left and right!) and MUST show BOTH its numeric value AND its circled balloon (①, ②, ...) together (never draw a balloon on a blank dimension line!).
  • DIMENSION ORIENTATION RULE: ALL DIAMETERS (Ø) MUST be drawn VERTICALLY spanning top-to-bottom across the bore/OD walls. ALL LENGTHS / WIDTHS / DEPTHS MUST be drawn HORIZONTALLY spanning left-to-right between faces (never vertically across a radial wall!).
  • BRIGHT BLUE FIXTURE SYMBOLS (ON SECTION A-A ONLY): ${ctx.fixtureSetup || defaultFixture} Draw all CLAMP (T-arrow), REST (down arrow), and LOCATE (filled triangle) symbols in BRIGHT BLUE.`
    : `- LEFT & CENTER 2D DRAWING AREA (CLEAN FLAT 2D CAD ONLY — NEVER ANY 3D ISOMETRIC WIREFRAME):
  • Draw clean black-line 2D view(s) (${ctx.viewsToDraw || "1 Large Hatched SECTION A-A"}) preserving the exact part silhouette from the reference drawing for ${opCode} (${op.operation}). Label the section view strictly "SECTION A-A" (NEVER write "2D SECTION A-A"). NEVER copy any 3D isometric wireframe from the reference PDF!
  • CRITICAL CLEANUP RULE: ERASE ALL existing black dimension lines, unrelated detail views, and ALL other-operation dimensions! ${
    ctx.excludeFeatures ? `SPECIFICALLY ERASE AND OMIT: ${ctx.excludeFeatures}.` : ""
  }
  • BRIGHT BLUE ACTIVE DIMENSIONS ONLY (NO DUPLICATES, NO BLANK BALLOONS): Draw ZERO black dimensions. Draw ONLY the exact ${rowCount} active dimensions from the Control Details table in crisp BRIGHT BLUE — each dimension MUST appear EXACTLY ONCE with BOTH its numeric value AND its inline circled balloon (①, ②, ...) together!
  • DIMENSION ORIENTATION RULE: On a horizontal SECTION A-A, ALL DIAMETERS (Ø) MUST be drawn VERTICALLY across the bore/OD walls; ALL LENGTHS / WIDTHS / DEPTHS MUST be drawn HORIZONTALLY between faces.
  • BRIGHT BLUE FIXTURE SYMBOLS (ON SECTION A-A ONLY): ${ctx.fixtureSetup || defaultFixture} Draw all CLAMP (T-arrow), REST (down arrow), and LOCATE (filled triangle) symbols in BRIGHT BLUE.`;

  return `Create an ultra-clean A3 landscape (16:9) SolidWorks/AutoCAD PURE 2D "PROCESS CONTROL PLAN" sheet for ${opCode} (${op.operation.toUpperCase()}) of "${partName}" (Part No. ${partNo}, Rev ${rev}, Material: ${material}, Weight: ${weight}, Machine: ${op.machine}).

${geometryLock}

MANDATORY ZERO-ERROR RULES:
1. PURE 2D ONLY (ZERO 3D WIREFRAMES): Black-line 2D orthographic & hatched 2D cross-section views ONLY on pure white background. ZERO 3D isometric views, ZERO 3D wireframes (DO NOT copy any 3D wireframe from the reference PDF!), ZERO 3D cutaways, ZERO shaded 3D models.
2. EXACT TABLE ROWS ONLY (${rowCount} ROWS TOTAL): Render ONLY the exact rows listed below — DO NOT add extra rows, DO NOT add unrequested Ra roughness rows, DO NOT add Spindle Speed/Feed Rate/Tool Life!
3. EXACT TABLE TEXT: Write plain uncircled digits (1, 2, 3...) in "Sl no" and circled numbers (①, ②, ③...) ONLY in "Ballooning Ref". In Operator Freq write "1st pc & 1/5 pcs", in Quality Inspector Freq write "Setup & 1/Shift", and in Reaction Plan write "RW/REJ" — NEVER write "10% / 100%", "10% / Sample", or "Segregate & Rectify/Scrap"!
4. EXACT A3 BORDER GRID: Top & bottom border strictly "8 | 7 | 6 | 5 | 4 | 3 | 2 | 1" left-to-right; BOTH left AND right vertical borders strictly 4 distinct letters top-to-bottom: "D", "C", "B", "A" (NEVER repeat B or C!).

A3 SHEET LAYOUT:
- TOP-RIGHT TABLE ("Control Details - ${opCode}"): Crisp black-bordered table with columns: Sl no | Ballooning Ref | Parameter | Specification | Measurement Method | Operator (Insp / Rec Freq) | Quality Inspector (Insp / Rec Freq) | Reaction Plan.
${specsLines}
${viewsBlock}
- BOTTOM-LEFT NOTES (compact clean black CAD font):
  "NOTE:" 1. USE PROPER DEBURRING TOOL. 2. VISUAL INSPECTION MUST BE 100% REQUIRED. 3. REMOVE ALL BURRS & SHARP EDGES. 4. ENSURE AFTER DEBURRING NO SCRATCH AND DENT MARK.
  "PART HANDLING INSTRUCTION:" 1. PUT THE MACHINED PART ON PLASTIC PALLET OR WOODEN BOX CAREFULLY. 2. USE 12mm PLY AND PP SHEET OR FOAM SHEET FOR VERTICAL STORAGE. 3. PALLET MUST BE CLEAN OF DUST, BURRS AND ANY OTHER GARBAGE. 4. KEEP DISTANCE BETWEEN EACH PART FOR AVOIDING SCRATCHES & DAMAGES. 5. USE RUST PREVENTIVE OIL AFTER WASH MACHINING AREA.
- BOTTOM-CENTER: Blue rectangular stamp "MASTER COPY".
- BOTTOM-RIGHT TITLE BLOCK: Crisp black-bordered title block with bold red header "PROCESS CONTROL PLAN". Place the "LEGEND" box (blue CLAMP T-arrow, blue REST down-arrow, blue LOCATE filled triangle) INSIDE the left column of the Title Block border — NEVER float legend text above the Title Block! Exact fields:
  OP. NAME: ${op.operation.toUpperCase()} | OP. NO.: ${opCode} | PART NO.: ${partNo} | DRW. NO.: ${partNo} | D. REV. NO.: ${rev} | MACHINE: ${op.machine} | MATERIAL: ${material} | WEIGHT: ${weight} | SCALE: NTS | THIRD ANGLE PROJ. | SIZE: A3 | PREPARED: ${preparedBy} | APPROVED: ${approvedBy} | DATE: ${dateStr} | PART NAME: ${partName} | SHEET: ${sheetStr} | PROCESS PLAN NO.: ${docNo} | REV. NO.: ${rev}.
${params.extraNotes ? `\nUSER TWEAK:\n${params.extraNotes}\n` : ""}
Keep every CAD line, hatch, bright-blue dimension, inline balloon, table border, and text label razor-sharp and 100% legible like a real SolidWorks engineering PDF export.`;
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

      // Try fast/cheap openai/gpt-4.1-mini on Replicate first, then fall back to google/gemini-3-pro
      const candidateModels: Array<{ model: string; input: Record<string, unknown> }> = [
        {
          model: "openai/gpt-4.1-mini",
          input: {
            prompt: planPrompt,
            system_prompt:
              "You are a precise CNC manufacturing & PPAP engineer. Reply with ONLY valid JSON, no markdown fences.",
            temperature: 0.1,
            max_completion_tokens: 4000,
            image_input: [drawingImageDataUrl],
          },
        },
        {
          model: "google/gemini-3-pro",
          input: {
            prompt: planPrompt,
            images: [drawingImageDataUrl],
          },
        },
      ];

      let createRes: Response | null = null;
      let chosenModel = candidateModels[0].model;
      for (const cand of candidateModels) {
        chosenModel = cand.model;
        createRes = await runReplicateWithRetry(
          token,
          `https://api.replicate.com/v1/models/${cand.model}/predictions`,
          cand.input
        );
        if (createRes && createRes.ok) break;
        if (createRes && ![404, 410].includes(createRes.status)) break;
      }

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
        model: chosenModel,
      });
    }

    // STAGE 1: Poll (Replicate fallback)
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
