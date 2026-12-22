import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function buildPfmeaPrompt(partName: string, material: string, steps: any[], balloons: any[], library: any[]) {
  return `You are a senior Automotive Quality Engineer (IATF 16949 / AIAG 4th Ed. PFMEA) for WM Industries (CNC machining plant).
Generate a thorough, part-specific Process FMEA (PFMEA) for this part using its Process Flow, mapped Ballooned Dimensions, and the plant's historical FMEA Library.

Part: ${partName} | Material: ${material || "Alloy Steel"}
Process Flow Operations:
${JSON.stringify(steps, null, 2)}

Mapped Ballooned Dimensions (with exact Measuring Instruments):
${JSON.stringify(
    balloons.map((b) => ({
      balloonNo: b.balloonNo,
      opNo: b.operationNo,
      parameter: b.parameter,
      specification: b.specification,
      ctq: b.ctq,
      measuringMethod: b.measuringMethod,
    })),
    null,
    2
  )}

Plant FMEA Reference Library:
${JSON.stringify(library.slice(0, 10), null, 2)}

Return ONLY valid JSON (no markdown fences):
{
  "pfmea": [
    {
      "opNo": "10",
      "processStep": "10 / Incoming Inward Inspection",
      "failureMode": "...",
      "effectNext": "...",
      "effectCustomer": "...",
      "effectEndUser": "...",
      "cc": "",
      "sev": 8,
      "causeMan": "...",
      "causeMachine": "...",
      "causeMethod": "...",
      "occ": 2,
      "preventionControl": "...",
      "detectionControl": "...",
      "det": 3,
      "recommendedAction": "Rework If Possible",
      "responsibility": "PRD/QA"
    }
  ]
}

Rules:
- Cover EVERY operation in the Process Flow in exact step order (never skip an operation!).
- Generate separate high-risk PFMEA entries when an operation combines distinct machining sub-processes (e.g. Milling/Boring + Drilling/Tapping, or Roughing + CTQ Finishing).
- Set "cc" to the CTQ code ("C", "S", "SC", etc.) if any mapped balloon in that entry has a CTQ.
- In "detectionControl", cite the exact measuring instruments assigned to that operation's balloons (e.g. Bore Gauge, Height Gauge, Depth Vernier, Thread Plug/Ring Gauge, CMM / Dial Indicator, Surface Roughness Tester).
- Be specific to the actual part features (cite actual bore sizes, center distances, threads, GD&T, or hardening specs).`;
}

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

async function startPrediction(token: string, prompt: string, model: string) {
  let createRes: Response | null = null;
  for (let retry = 0; retry < 3; retry++) {
    createRes = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input: buildModelInput(model, prompt) }),
    });
    if (![429, 502, 503, 504].includes(createRes.status)) break;
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!createRes || !createRes.ok) {
    throw new Error(`Replicate API error (${createRes?.status ?? 500}): ${createRes ? await createRes.text() : "No response"}`);
  }
  return await createRes.json();
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const token = Deno.env.get("REPLICATE_API_TOKEN2") || Deno.env.get("REPLICATE_API_TOKEN");
    if (!token) {
      return new Response(JSON.stringify({ error: "REPLICATE_API_TOKEN not set" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const { action = "start", partName, material, steps, balloons, fmeaLibrary, predictionId } = body;
    const model = safeModel(body.model);

    if (action === "poll") {
      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${predictionId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const prediction = await pollRes.json();
      if (prediction.status === "succeeded") {
        const raw = Array.isArray(prediction.output) ? prediction.output.join("") : String(prediction.output ?? "");
        const m = raw.match(/\{[\s\S]*\}/);
        if (!m) throw new Error("No JSON in model output");
        return new Response(JSON.stringify({ status: "succeeded", data: JSON.parse(m[0]) }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (prediction.status === "failed" || prediction.status === "canceled") {
        return new Response(JSON.stringify({ status: prediction.status, error: prediction.error || "Failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ status: prediction.status, predictionId: prediction.id }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const prompt = buildPfmeaPrompt(partName || "", material || "", steps || [], balloons || [], fmeaLibrary || []);
    const prediction = await startPrediction(token, prompt, model);
    return new Response(JSON.stringify({ status: prediction.status, predictionId: prediction.id }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
