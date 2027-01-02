import * as ort from 'onnxruntime-web';

// Standard COCO 80 class labels used by Ultralytics YOLOv8 / YOLOv11
export const COCO_CLASSES: string[] = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat',
  'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack',
  'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket',
  'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier',
  'toothbrush',
];

export interface YoloDetection {
  id: string;
  classId: number;
  label: string;
  confidence: number;
  /** Normalized 0..1 box coordinates relative to source video/image frame */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ZoneType = 'machine' | 'safety_restricted' | 'inspection';

export interface MachineZone {
  id: string;
  name: string;
  machineCode?: string;
  zoneType: ZoneType;
  /** Normalized 0..1 coordinates */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Motion sensitivity threshold (0.01 .. 0.25, default 0.035) */
  motionThreshold?: number;
}

export type MachineLiveStatus =
  | 'RUNNING_ATTENDED'
  | 'RUNNING_UNATTENDED'
  | 'SETUP_CHANGEOVER'
  | 'IDLE'
  | 'SAFETY_INTRUSION';

export interface ZoneTelemetry {
  zoneId: string;
  zoneName: string;
  zoneType: ZoneType;
  status: MachineLiveStatus;
  workersPresent: number;
  motionScore: number; // 0..100
  runningSec: number;
  setupSec: number;
  idleSec: number;
  utilizationPct: number;
  alertMessage?: string;
}

export interface YoloEngineStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  modelName: string;
  backend: string;
  loadTimeMs?: number;
  error?: string;
}

const INPUT_SIZE = 640;

// Reusable offscreen canvases to avoid GC churn per frame
let letterboxCanvas: HTMLCanvasElement | null = null;
let letterboxCtx: CanvasRenderingContext2D | null = null;
let motionCanvas: HTMLCanvasElement | null = null;
let motionCtx: CanvasRenderingContext2D | null = null;

function getLetterboxContext() {
  if (!letterboxCanvas) {
    letterboxCanvas = document.createElement('canvas');
    letterboxCanvas.width = INPUT_SIZE;
    letterboxCanvas.height = INPUT_SIZE;
    letterboxCtx = letterboxCanvas.getContext('2d', { willReadFrequently: true });
  }
  return { canvas: letterboxCanvas, ctx: letterboxCtx! };
}

function getMotionContext(w = 160, h = 90) {
  if (!motionCanvas || motionCanvas.width !== w || motionCanvas.height !== h) {
    motionCanvas = document.createElement('canvas');
    motionCanvas.width = w;
    motionCanvas.height = h;
    motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
  }
  return { canvas: motionCanvas, ctx: motionCtx!, w, h };
}

export class BrowserYoloEngine {
  private session: ort.InferenceSession | null = null;
  private inputName = 'images';
  private outputName = 'output0';
  public modelName = 'YOLOv8n (COCO-80)';
  public backend = 'wasm';
  private prevGrayFrame: Uint8Array | null = null;

  async loadModel(
    source: string | ArrayBuffer = './models/yolov8n.onnx',
    customModelName?: string
  ): Promise<{ backend: string; loadTimeMs: number }> {
    const start = performance.now();

    // Serve WASM runtime files from public/ort/
    ort.env.wasm.wasmPaths = './ort/';
    ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);

    const options: ort.InferenceSession.SessionOptions = {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    };

    if (typeof source === 'string') {
      const resp = await fetch(source);
      if (!resp.ok) {
        throw new Error(`Failed to fetch YOLO model (${resp.status}): ${source}`);
      }
      const buffer = await resp.arrayBuffer();
      this.session = await ort.InferenceSession.create(buffer, options);
      this.modelName = customModelName || 'YOLOv8n (COCO-80)';
    } else {
      this.session = await ort.InferenceSession.create(source, options);
      this.modelName = customModelName || 'Custom YOLO (.onnx)';
    }

    this.inputName = this.session.inputNames[0] || 'images';
    this.outputName = this.session.outputNames[0] || 'output0';
    this.backend = 'ONNX Runtime WASM (SIMD)';
    this.prevGrayFrame = null;

    return {
      backend: this.backend,
      loadTimeMs: Math.round(performance.now() - start),
    };
  }

  isReady(): boolean {
    return this.session !== null;
  }

  resetMotionHistory() {
    this.prevGrayFrame = null;
  }

  /**
   * Run YOLOv8/v11 inference on a video, canvas, or image element.
   */
  async detect(
    source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
    confThreshold = 0.35,
    iouThreshold = 0.45,
    classFilter?: Set<number>
  ): Promise<{ detections: YoloDetection[]; inferenceMs: number }> {
    if (!this.session) {
      throw new Error('YOLO model not loaded yet.');
    }

    const srcW =
      source instanceof HTMLVideoElement
        ? source.videoWidth
        : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
    const srcH =
      source instanceof HTMLVideoElement
        ? source.videoHeight
        : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

    if (!srcW || !srcH) {
      return { detections: [], inferenceMs: 0 };
    }

    const t0 = performance.now();

    // 1. Letterbox resize to 640x640
    const { ctx } = getLetterboxContext();
    const scale = Math.min(INPUT_SIZE / srcW, INPUT_SIZE / srcH);
    const newW = Math.round(srcW * scale);
    const newH = Math.round(srcH * scale);
    const padX = Math.floor((INPUT_SIZE - newW) / 2);
    const padY = Math.floor((INPUT_SIZE - newH) / 2);

    ctx.fillStyle = '#727272';
    ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    ctx.drawImage(source, 0, 0, srcW, srcH, padX, padY, newW, newH);

    const imgData = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
    const area = INPUT_SIZE * INPUT_SIZE;
    const float32 = new Float32Array(3 * area);

    // Convert RGBA HWC -> RGB CHW normalized [0, 1]
    for (let i = 0, p = 0; i < area; i++, p += 4) {
      float32[i] = imgData[p] / 255;
      float32[area + i] = imgData[p + 1] / 255;
      float32[2 * area + i] = imgData[p + 2] / 255;
    }

    const inputTensor = new ort.Tensor('float32', float32, [1, 3, INPUT_SIZE, INPUT_SIZE]);
    const results = await this.session.run({ [this.inputName]: inputTensor });
    const output = results[this.outputName];
    if (!output) {
      return { detections: [], inferenceMs: Math.round(performance.now() - t0) };
    }

    const data = output.data as Float32Array;
    const dims = output.dims; // Typically [1, 84, 8400] for YOLOv8/v11

    const candidates: Array<{
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      score: number;
      classId: number;
    }> = [];

    if (dims.length === 3) {
      const dim1 = dims[1];
      const dim2 = dims[2];

      // Standard YOLOv8/v11 layout: [1, 4 + numClasses, numBoxes] (e.g. [1, 84, 8400])
      if (dim1 < dim2) {
        const numAttrs = dim1;
        const numBoxes = dim2;
        const numClasses = numAttrs - 4;

        for (let b = 0; b < numBoxes; b++) {
          let bestClass = -1;
          let bestScore = confThreshold;

          for (let c = 0; c < numClasses; c++) {
            if (classFilter && !classFilter.has(c)) continue;
            const score = data[(4 + c) * numBoxes + b];
            if (score > bestScore) {
              bestScore = score;
              bestClass = c;
            }
          }

          if (bestClass === -1) continue;

          const cx = data[0 * numBoxes + b];
          const cy = data[1 * numBoxes + b];
          const bw = data[2 * numBoxes + b];
          const bh = data[3 * numBoxes + b];

          const x1 = (cx - bw / 2 - padX) / scale;
          const y1 = (cy - bh / 2 - padY) / scale;
          const x2 = (cx + bw / 2 - padX) / scale;
          const y2 = (cy + bh / 2 - padY) / scale;

          candidates.push({ x1, y1, x2, y2, score: bestScore, classId: bestClass });
        }
      } else {
        // Alternative layout: [1, numBoxes, 4 + numClasses] or [1, numBoxes, 6] (NMS-embedded)
        const numBoxes = dim1;
        const numAttrs = dim2;
        if (numAttrs === 6) {
          for (let b = 0; b < numBoxes; b++) {
            const offset = b * 6;
            const score = data[offset + 4];
            const classId = Math.round(data[offset + 5]);
            if (score < confThreshold) continue;
            if (classFilter && !classFilter.has(classId)) continue;
            const x1 = (data[offset] - padX) / scale;
            const y1 = (data[offset + 1] - padY) / scale;
            const x2 = (data[offset + 2] - padX) / scale;
            const y2 = (data[offset + 3] - padY) / scale;
            candidates.push({ x1, y1, x2, y2, score, classId });
          }
        } else {
          const numClasses = numAttrs - 4;
          for (let b = 0; b < numBoxes; b++) {
            const offset = b * numAttrs;
            let bestClass = -1;
            let bestScore = confThreshold;
            for (let c = 0; c < numClasses; c++) {
              if (classFilter && !classFilter.has(c)) continue;
              const score = data[offset + 4 + c];
              if (score > bestScore) {
                bestScore = score;
                bestClass = c;
              }
            }
            if (bestClass === -1) continue;
            const cx = data[offset];
            const cy = data[offset + 1];
            const bw = data[offset + 2];
            const bh = data[offset + 3];
            const x1 = (cx - bw / 2 - padX) / scale;
            const y1 = (cy - bh / 2 - padY) / scale;
            const x2 = (cx + bw / 2 - padX) / scale;
            const y2 = (cy + bh / 2 - padY) / scale;
            candidates.push({ x1, y1, x2, y2, score: bestScore, classId: bestClass });
          }
        }
      }
    }

    // 2. Non-Maximum Suppression (class-aware)
    candidates.sort((a, b) => b.score - a.score);
    const kept: typeof candidates = [];
    for (const cand of candidates) {
      let suppressed = false;
      for (const k of kept) {
        if (k.classId === cand.classId && computeIoU(k, cand) > iouThreshold) {
          suppressed = true;
          break;
        }
      }
      if (!suppressed) kept.push(cand);
      if (kept.length >= 40) break;
    }

    const detections: YoloDetection[] = kept.map((k, idx) => {
      const nx1 = clamp01(k.x1 / srcW);
      const ny1 = clamp01(k.y1 / srcH);
      const nx2 = clamp01(k.x2 / srcW);
      const ny2 = clamp01(k.y2 / srcH);
      return {
        id: `det_${idx}_${k.classId}`,
        classId: k.classId,
        label: COCO_CLASSES[k.classId] || `class_${k.classId}`,
        confidence: k.score,
        x: nx1,
        y: ny1,
        w: Math.max(0.005, nx2 - nx1),
        h: Math.max(0.005, ny2 - ny1),
      };
    });

    return {
      detections,
      inferenceMs: Math.round(performance.now() - t0),
    };
  }

  /**
   * Compute per-zone motion intensity (0..100) by comparing consecutive frames.
   * Used to detect whether a CNC spindle/table/chuck inside a Machine Zone is active.
   */
  computeZoneMotionScores(
    source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
    zones: MachineZone[]
  ): Record<string, number> {
    const scores: Record<string, number> = {};
    if (zones.length === 0) return scores;

    const { ctx, w, h } = getMotionContext(160, 90);
    ctx.drawImage(source, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);

    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }

    if (!this.prevGrayFrame || this.prevGrayFrame.length !== gray.length) {
      this.prevGrayFrame = gray;
      for (const z of zones) scores[z.id] = 0;
      return scores;
    }

    for (const z of zones) {
      const x0 = Math.max(0, Math.floor(z.x * w));
      const y0 = Math.max(0, Math.floor(z.y * h));
      const x1 = Math.min(w, Math.ceil((z.x + z.w) * w));
      const y1 = Math.min(h, Math.ceil((z.y + z.h) * h));

      let changed = 0;
      let total = 0;
      for (let yy = y0; yy < y1; yy++) {
        const rowOffset = yy * w;
        for (let xx = x0; xx < x1; xx++) {
          const idx = rowOffset + xx;
          const diff = Math.abs(gray[idx] - this.prevGrayFrame[idx]);
          if (diff > 18) changed++;
          total++;
        }
      }
      const ratio = total > 0 ? changed / total : 0;
      scores[z.id] = Math.min(100, Math.round(ratio * 400));
    }

    this.prevGrayFrame = gray;
    return scores;
  }
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function computeIoU(
  a: { x1: number; y1: number; x2: number; y2: number },
  b: { x1: number; y1: number; x2: number; y2: number }
): number {
  const xx1 = Math.max(a.x1, b.x1);
  const yy1 = Math.max(a.y1, b.y1);
  const xx2 = Math.min(a.x2, b.x2);
  const yy2 = Math.min(a.y2, b.y2);
  const interW = Math.max(0, xx2 - xx1);
  const interH = Math.max(0, yy2 - yy1);
  const inter = interW * interH;
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  return inter / Math.max(1e-6, areaA + areaB - inter);
}

/**
 * Check if a detection (e.g. a detected worker) overlaps a zone.
 * Uses worker center + lower-body foot point for accurate shop-floor zone assignment.
 */
export function isDetectionInZone(det: YoloDetection, zone: MachineZone): boolean {
  const cx = det.x + det.w / 2;
  const cy = det.y + det.h * 0.65; // torso/waist height
  const footY = det.y + det.h * 0.92; // feet position

  const centerInside =
    cx >= zone.x && cx <= zone.x + zone.w && cy >= zone.y && cy <= zone.y + zone.h;
  const footInside =
    cx >= zone.x && cx <= zone.x + zone.w && footY >= zone.y && footY <= zone.y + zone.h;

  if (centerInside || footInside) return true;

  // Fallback: at least 20% box overlap
  const ix1 = Math.max(det.x, zone.x);
  const iy1 = Math.max(det.y, zone.y);
  const ix2 = Math.min(det.x + det.w, zone.x + zone.w);
  const iy2 = Math.min(det.y + det.h, zone.y + zone.h);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const detArea = det.w * det.h;
  return detArea > 0 && inter / detArea >= 0.2;
}

export function evaluateZoneStatus(
  zone: MachineZone,
  detections: YoloDetection[],
  motionScore: number
): { status: MachineLiveStatus; workersPresent: number; alertMessage?: string } {
  const workers = detections.filter(
    (d) => d.label === 'person' && isDetectionInZone(d, zone)
  );
  const workersPresent = workers.length;
  const threshold = Math.round((zone.motionThreshold ?? 0.035) * 100);
  const isMoving = motionScore >= Math.max(6, threshold * 2);

  if (zone.zoneType === 'safety_restricted') {
    if (workersPresent > 0) {
      return {
        status: 'SAFETY_INTRUSION',
        workersPresent,
        alertMessage: `Safety Alert: ${workersPresent} worker(s) entered restricted zone "${zone.name}"`,
      };
    }
    return { status: 'IDLE', workersPresent: 0 };
  }

  if (isMoving && workersPresent > 0) {
    return { status: 'RUNNING_ATTENDED', workersPresent };
  }
  if (isMoving && workersPresent === 0) {
    return { status: 'RUNNING_UNATTENDED', workersPresent: 0 };
  }
  if (!isMoving && workersPresent > 0) {
    return { status: 'SETUP_CHANGEOVER', workersPresent };
  }
  return { status: 'IDLE', workersPresent: 0 };
}
