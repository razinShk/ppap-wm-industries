import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  Film,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  Sliders,
  Square,
  Trash2,
  Upload,
  Users,
  Video,
  Wifi,
  WifiOff,
  Copy,
  Check,
} from 'lucide-react';
import {
  BrowserYoloEngine,
  evaluateZoneStatus,
  type MachineLiveStatus,
  type MachineZone,
  type YoloDetection,
  type YoloEngineStatus,
  type ZoneTelemetry,
  type ZoneType,
} from '../lib/yoloEngine';
import { fetchFactoryOsState, type MfgMachine } from '../lib/factoryOsApi';

interface Props {
  companyKey: string;
  companyName: string;
  onToast: (msg: string) => void;
}

type CctvBrand = 'hikvision' | 'cpplus' | 'dahua' | 'generic_rtsp' | 'http_mjpeg';
type InputSourceMode = 'cctv' | 'webcam' | 'upload' | 'demo';

interface CctvCameraConfig {
  id: string;
  name: string;
  bayLocation: string;
  brand: CctvBrand;
  streamUrl: string;
  channel?: string;
  linkedMachines: string[];
  zones: MachineZone[];
}

interface VisionEventLog {
  id: string;
  timestamp: string;
  severity: 'critical' | 'warning' | 'info';
  cameraName: string;
  zoneName: string;
  message: string;
}

const CAMERAS_STORAGE_KEY = 'wm_factory_cctv_cameras_v1';
const BRIDGE_URL_STORAGE_KEY = 'wm_factory_cctv_bridge_url_v1';

const BRAND_TEMPLATES: Record<CctvBrand, { label: string; template: string; hint: string }> = {
  hikvision: {
    label: 'Hikvision NVR / IP Cam',
    template: 'rtsp://admin:PASSWORD@192.168.1.64:554/Streaming/Channels/101',
    hint: 'Channel 101 = Cam 1 Main Stream, 102 = Sub-stream (lower bandwidth)',
  },
  cpplus: {
    label: 'CP Plus DVR / NVR',
    template: 'rtsp://admin:PASSWORD@192.168.1.108:554/cam/realmonitor?channel=1&subtype=0',
    hint: 'subtype=0 (Main HD) or subtype=1 (Sub-stream for faster YOLO)',
  },
  dahua: {
    label: 'Dahua IP / NVR',
    template: 'rtsp://admin:PASSWORD@192.168.1.108:554/cam/realmonitor?channel=1&subtype=0',
    hint: 'Standard Dahua RTSP port 554',
  },
  generic_rtsp: {
    label: 'Uniview / ONVIF / Generic RTSP',
    template: 'rtsp://admin:PASSWORD@192.168.1.50:554/stream1',
    hint: 'Any RTSP H.264/H.265 stream via Local Factory Bridge',
  },
  http_mjpeg: {
    label: 'Direct Browser Stream (MJPEG / HTTP)',
    template: 'http://192.168.1.64:8080/video',
    hint: 'Direct browser-compatible MJPEG or IP Webcam URL (no bridge required if CORS enabled)',
  },
};

const DEFAULT_CAMERAS: CctvCameraConfig[] = [
  {
    id: 'cam_bay1',
    name: 'Bay 1 — CNC Turning Line',
    bayLocation: 'Shop Floor A (CNC Turning)',
    brand: 'hikvision',
    streamUrl: 'rtsp://admin:12345@192.168.1.64:554/Streaming/Channels/101',
    channel: 'CH-01',
    linkedMachines: ['CNC-01', 'CNC-02'],
    zones: [
      {
        id: 'z_cnc1',
        name: 'CNC Turning 01',
        machineCode: 'CNC-01',
        zoneType: 'machine',
        x: 0.06,
        y: 0.2,
        w: 0.36,
        h: 0.62,
        motionThreshold: 0.035,
      },
      {
        id: 'z_cnc2',
        name: 'HMC / CNC 02',
        machineCode: 'CNC-02',
        zoneType: 'machine',
        x: 0.46,
        y: 0.2,
        w: 0.34,
        h: 0.62,
        motionThreshold: 0.035,
      },
      {
        id: 'z_danger1',
        name: 'Chip Conveyor / Danger Zone',
        zoneType: 'safety_restricted',
        x: 0.83,
        y: 0.24,
        w: 0.14,
        h: 0.58,
      },
    ],
  },
  {
    id: 'cam_bay2',
    name: 'Bay 2 — HMC & VTL Heavy Machining',
    bayLocation: 'Shop Floor B (HMC / VTL)',
    brand: 'cpplus',
    streamUrl: 'rtsp://admin:12345@192.168.1.108:554/cam/realmonitor?channel=2&subtype=1',
    channel: 'CH-02',
    linkedMachines: ['HMC-01'],
    zones: [
      {
        id: 'z_hmc1',
        name: 'HMC Mazak 01',
        machineCode: 'HMC-01',
        zoneType: 'machine',
        x: 0.12,
        y: 0.18,
        w: 0.52,
        h: 0.68,
        motionThreshold: 0.035,
      },
      {
        id: 'z_insp1',
        name: 'In-Process Inspection Table',
        zoneType: 'inspection',
        x: 0.68,
        y: 0.28,
        w: 0.26,
        h: 0.52,
      },
    ],
  },
];

// Relevant COCO class IDs for factory floor: person(0), car(2), truck(7), backpack(24), handbag(26), bottle(39), laptop(63), cell phone(67)
const FACTORY_CLASS_IDS = new Set([0, 2, 7, 24, 26, 39, 63, 67]);

function loadSavedCameras(): CctvCameraConfig[] {
  try {
    const raw = localStorage.getItem(CAMERAS_STORAGE_KEY);
    if (!raw) return DEFAULT_CAMERAS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_CAMERAS;
  } catch {
    return DEFAULT_CAMERAS;
  }
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m === 0) return `${rem}s`;
  return `${m}m ${rem}s`;
}

function statusBadgeStyle(status: MachineLiveStatus): {
  bg: string;
  text: string;
  border: string;
  label: string;
  stroke: string;
} {
  switch (status) {
    case 'RUNNING_ATTENDED':
      return {
        bg: 'bg-emerald-50',
        text: 'text-emerald-700',
        border: 'border-emerald-200',
        label: 'RUNNING (Attended)',
        stroke: '#10b981',
      };
    case 'RUNNING_UNATTENDED':
      return {
        bg: 'bg-sky-50',
        text: 'text-sky-700',
        border: 'border-sky-200',
        label: 'RUNNING (Unattended)',
        stroke: '#0ea5e9',
      };
    case 'SETUP_CHANGEOVER':
      return {
        bg: 'bg-amber-50',
        text: 'text-amber-700',
        border: 'border-amber-200',
        label: 'SETUP / OPERATOR',
        stroke: '#f59e0b',
      };
    case 'SAFETY_INTRUSION':
      return {
        bg: 'bg-rose-50',
        text: 'text-rose-700',
        border: 'border-rose-300',
        label: 'SAFETY INTRUSION',
        stroke: '#ef4444',
      };
    default:
      return {
        bg: 'bg-slate-100',
        text: 'text-slate-600',
        border: 'border-slate-200',
        label: 'IDLE / STOPPED',
        stroke: '#64748b',
      };
  }
}

export const FactoryVisionPanel: React.FC<Props> = ({
  companyKey,
  companyName,
  onToast,
}) => {
  // YOLO Engine
  const yoloRef = useRef<BrowserYoloEngine | null>(null);
  const [engineStatus, setEngineStatus] = useState<YoloEngineStatus>({
    state: 'idle',
    modelName: 'YOLOv8n (COCO-80)',
    backend: 'ONNX Runtime WASM',
  });
  const customModelInputRef = useRef<HTMLInputElement | null>(null);

  // Factory OS Machines for linking
  const [factoryMachines, setFactoryMachines] = useState<MfgMachine[]>([]);

  // CCTV Cameras & Selection
  const [cameras, setCameras] = useState<CctvCameraConfig[]>(loadSavedCameras);
  const [selectedCameraId, setSelectedCameraId] = useState<string>(() => loadSavedCameras()[0]?.id || 'cam_bay1');
  const activeCamera = useMemo(
    () => cameras.find((c) => c.id === selectedCameraId) || cameras[0],
    [cameras, selectedCameraId]
  );

  // Input source & playback state
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('demo');
  const [isDetecting, setIsDetecting] = useState(true);
  const [uploadedMediaUrl, setUploadedMediaUrl] = useState<string>('');
  const [uploadedMediaType, setUploadedMediaType] = useState<'video' | 'image'>('video');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const mediaInputRef = useRef<HTMLInputElement | null>(null);

  // Detection parameters
  const [confThreshold, setConfThreshold] = useState(0.35);
  const [factoryClassesOnly, setFactoryClassesOnly] = useState(true);
  const [intervalMs, setIntervalMs] = useState(350);

  // Live telemetry
  const [detections, setDetections] = useState<YoloDetection[]>([]);
  const [inferenceMs, setInferenceMs] = useState(0);
  const [fps, setFps] = useState(0);
  const [zoneTelemetry, setZoneTelemetry] = useState<Record<string, ZoneTelemetry>>({});
  const [eventLogs, setEventLogs] = useState<VisionEventLog[]>([]);
  const lastAlertTimeRef = useRef<Record<string, number>>({});

  // Right sidebar tab
  const [rightTab, setRightTab] = useState<'machines' | 'cctv' | 'events'>('machines');

  // Interactive ROI Zone Drawing
  const [isDrawingZone, setIsDrawingZone] = useState(false);
  const [newZoneType, setNewZoneType] = useState<ZoneType>('machine');
  const [newZoneName, setNewZoneName] = useState('');
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  // Local RTSP Bridge state
  const [bridgeUrl, setBridgeUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(BRIDGE_URL_STORAGE_KEY) || 'http://localhost:8765';
    } catch {
      return 'http://localhost:8765';
    }
  });
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [bridgeChecking, setBridgeChecking] = useState(false);
  const [bridgeInfo, setBridgeInfo] = useState<{ model?: string; activeCameras?: number } | null>(null);
  const bridgeWsRef = useRef<WebSocket | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  // Add Camera Modal/Form state
  const [showAddCamera, setShowAddCamera] = useState(false);
  const [camFormName, setCamFormName] = useState('');
  const [camFormBay, setCamFormBay] = useState('');
  const [camFormBrand, setCamFormBrand] = useState<CctvBrand>('hikvision');
  const [camFormUrl, setCamFormUrl] = useState(BRAND_TEMPLATES.hikvision.template);

  // Media & Canvas Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const bridgeImgRef = useRef<HTMLImageElement | null>(null);
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);

  // Persist cameras
  useEffect(() => {
    try {
      localStorage.setItem(CAMERAS_STORAGE_KEY, JSON.stringify(cameras));
    } catch {
      // ignore
    }
  }, [cameras]);

  useEffect(() => {
    try {
      localStorage.setItem(BRIDGE_URL_STORAGE_KEY, bridgeUrl);
    } catch {
      // ignore
    }
  }, [bridgeUrl]);

  // Load Factory OS machines for zone binding
  useEffect(() => {
    let cancelled = false;
    fetchFactoryOsState(companyKey)
      .then((state) => {
        if (!cancelled && state?.machines) {
          setFactoryMachines(state.machines);
        }
      })
      .catch(() => {
        // optional
      });
    return () => {
      cancelled = true;
    };
  }, [companyKey]);

  // Initialize YOLOv8n ONNX Engine on mount
  const initYoloModel = useCallback(async (source?: string | ArrayBuffer, name?: string) => {
    setEngineStatus((prev) => ({
      ...prev,
      state: 'loading',
      error: undefined,
    }));
    try {
      if (!yoloRef.current) {
        yoloRef.current = new BrowserYoloEngine();
      }
      const res = await yoloRef.current.loadModel(source || './models/yolov8n.onnx', name);
      setEngineStatus({
        state: 'ready',
        modelName: yoloRef.current.modelName,
        backend: res.backend,
        loadTimeMs: res.loadTimeMs,
      });
      onToast(`${yoloRef.current.modelName} loaded in ${(res.loadTimeMs / 1000).toFixed(1)}s`);
    } catch (err: any) {
      setEngineStatus({
        state: 'error',
        modelName: name || 'YOLOv8n (COCO-80)',
        backend: 'ONNX Runtime WASM',
        error: err?.message || 'Failed to load YOLO ONNX model',
      });
    }
  }, [onToast]);

  useEffect(() => {
    initYoloModel();
  }, [initYoloModel]);

  // Handle Custom .onnx model upload
  const handleCustomModelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.onnx')) {
      onToast('Please upload a valid YOLOv8 / YOLOv11 .onnx model file');
      return;
    }
    const buf = await file.arrayBuffer();
    await initYoloModel(buf, file.name);
    e.target.value = '';
  };

  // Start/Stop Webcam when sourceMode === 'webcam'
  useEffect(() => {
    if (sourceMode !== 'webcam') {
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
      }
      return;
    }

    let active = true;
    navigator.mediaDevices
      .getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'environment' },
        audio: false,
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        webcamStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        yoloRef.current?.resetMotionHistory();
      })
      .catch((err) => {
        onToast(`Camera access denied: ${err?.message || 'Check browser permissions'}`);
        setSourceMode('demo');
      });

    return () => {
      active = false;
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
      }
    };
  }, [sourceMode, onToast]);

  // Check Local RTSP Bridge Health
  const checkBridgeHealth = useCallback(async () => {
    setBridgeChecking(true);
    try {
      const cleanUrl = bridgeUrl.replace(/\/+$/, '');
      const resp = await fetch(`${cleanUrl}/health`, { signal: AbortSignal.timeout(3500) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setBridgeConnected(true);
      setBridgeInfo({
        model: data.model || 'Ultralytics YOLOv8n',
        activeCameras: data.active_cameras ?? 0,
      });
      onToast(`Connected to Factory CCTV YOLO Bridge (${data.model || 'YOLOv8n'})`);
    } catch {
      setBridgeConnected(false);
      setBridgeInfo(null);
    } finally {
      setBridgeChecking(false);
    }
  }, [bridgeUrl, onToast]);

  // Connect WebSocket to Local RTSP Bridge when sourceMode === 'cctv' && bridgeConnected
  useEffect(() => {
    if (bridgeWsRef.current) {
      bridgeWsRef.current.close();
      bridgeWsRef.current = null;
    }

    if (sourceMode !== 'cctv' || !bridgeConnected || !activeCamera || activeCamera.brand === 'http_mjpeg') {
      return;
    }

    const cleanHttp = bridgeUrl.replace(/\/+$/, '');
    const wsBase = cleanHttp.replace(/^http/i, 'ws');
    const encodedRtsp = encodeURIComponent(activeCamera.streamUrl);
    const ws = new WebSocket(
      `${wsBase}/ws/detect?rtsp=${encodedRtsp}&conf=${confThreshold}&cam_id=${encodeURIComponent(activeCamera.id)}`
    );
    bridgeWsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (Array.isArray(msg.detections)) {
          setDetections(msg.detections);
          setInferenceMs(msg.inference_ms || 0);
          setFps(msg.fps || 0);
          updateZoneStatsFromDetections(msg.detections, msg.motion_scores || {}, 0.5);
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      setBridgeConnected(false);
    };

    return () => {
      ws.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceMode, bridgeConnected, activeCamera?.id, activeCamera?.streamUrl, bridgeUrl, confThreshold]);

  // Helper to push an alert log with 8s debounce per key
  const pushAlert = useCallback(
    (key: string, severity: VisionEventLog['severity'], zoneName: string, message: string) => {
      const now = Date.now();
      if (now - (lastAlertTimeRef.current[key] || 0) < 8000) return;
      lastAlertTimeRef.current[key] = now;
      const entry: VisionEventLog = {
        id: `evt_${now}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString(),
        severity,
        cameraName: activeCamera?.name || 'Camera',
        zoneName,
        message,
      };
      setEventLogs((prev) => [entry, ...prev].slice(0, 60));
    },
    [activeCamera?.name]
  );

  // Update per-zone machine status and cumulative timers
  const updateZoneStatsFromDetections = useCallback(
    (dets: YoloDetection[], motionScores: Record<string, number>, deltaSec: number) => {
      if (!activeCamera) return;

      // Check phone usage anywhere on shop floor
      const phones = dets.filter((d) => d.label === 'cell phone');
      if (phones.length > 0) {
        pushAlert(
          'phone_usage',
          'warning',
          'Shop Floor',
          `Mobile phone detected near machine bay (${Math.round(phones[0].confidence * 100)}% conf)`
        );
      }

      setZoneTelemetry((prev) => {
        const next: Record<string, ZoneTelemetry> = {};
        for (const z of activeCamera.zones) {
          const motion = motionScores[z.id] ?? 0;
          const evaluated = evaluateZoneStatus(z, dets, motion);
          const old = prev[z.id];

          const runningSec =
            (old?.runningSec || 0) +
            (evaluated.status === 'RUNNING_ATTENDED' || evaluated.status === 'RUNNING_UNATTENDED'
              ? deltaSec
              : 0);
          const setupSec =
            (old?.setupSec || 0) + (evaluated.status === 'SETUP_CHANGEOVER' ? deltaSec : 0);
          const idleSec = (old?.idleSec || 0) + (evaluated.status === 'IDLE' ? deltaSec : 0);
          const total = Math.max(0.1, runningSec + setupSec + idleSec);
          const utilizationPct = Math.round((runningSec / total) * 100);

          if (evaluated.status === 'SAFETY_INTRUSION' && evaluated.alertMessage) {
            pushAlert(`safety_${z.id}`, 'critical', z.name, evaluated.alertMessage);
          }

          next[z.id] = {
            zoneId: z.id,
            zoneName: z.name,
            zoneType: z.zoneType,
            status: evaluated.status,
            workersPresent: evaluated.workersPresent,
            motionScore: motion,
            runningSec,
            setupSec,
            idleSec,
            utilizationPct,
            alertMessage: evaluated.alertMessage,
          };
        }
        return next;
      });
    },
    [activeCamera, pushAlert]
  );

  // Synthetic Shop-Floor Live Simulator (when sourceMode === 'demo')
  useEffect(() => {
    if (sourceMode !== 'demo') return;
    let rafId = 0;
    const startT = performance.now();

    const renderDemo = () => {
      const canvas = demoCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const t = (performance.now() - startT) / 1000;

          // Industrial concrete shop floor backdrop
          ctx.fillStyle = '#181c22';
          ctx.fillRect(0, 0, w, h);

          // Floor grid lines
          ctx.strokeStyle = 'rgba(148,163,184,0.12)';
          ctx.lineWidth = 1;
          for (let gx = 0; gx < w; gx += 48) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          for (let gy = 0; gy < h; gy += 48) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(w, gy);
            ctx.stroke();
          }

          // CNC Machine 1 (Left) — spinning chuck & coolant glow
          ctx.fillStyle = '#2b3440';
          ctx.fillRect(w * 0.08, h * 0.22, w * 0.3, h * 0.54);
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 2;
          ctx.strokeRect(w * 0.08, h * 0.22, w * 0.3, h * 0.54);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(w * 0.12, h * 0.3, w * 0.16, h * 0.26);
          // Rotating CNC chuck
          const cx1 = w * 0.2;
          const cy1 = h * 0.43;
          ctx.save();
          ctx.translate(cx1, cy1);
          ctx.rotate(t * 7);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, 26, 0, Math.PI * 2);
          ctx.stroke();
          for (let k = 0; k < 3; k++) {
            ctx.rotate((Math.PI * 2) / 3);
            ctx.fillStyle = '#94a3b8';
            ctx.fillRect(-5, -24, 10, 14);
          }
          ctx.restore();
          ctx.fillStyle = '#cbd5e1';
          ctx.font = 'bold 13px monospace';
          ctx.fillText('CNC-01 TURNING', w * 0.1, h * 0.27);

          // CNC Machine 2 (Middle) — alternates running / idle every 10s
          const cnc2Running = Math.floor(t / 10) % 2 === 0;
          ctx.fillStyle = '#2b3440';
          ctx.fillRect(w * 0.48, h * 0.22, w * 0.28, h * 0.54);
          ctx.strokeStyle = '#475569';
          ctx.strokeRect(w * 0.48, h * 0.22, w * 0.28, h * 0.54);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(w * 0.52, h * 0.3, w * 0.16, h * 0.26);
          ctx.save();
          ctx.translate(w * 0.6, h * 0.43);
          if (cnc2Running) ctx.rotate(-t * 5.5);
          ctx.strokeStyle = cnc2Running ? '#10b981' : '#64748b';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, 24, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#94a3b8';
          ctx.fillRect(-18, -4, 36, 8);
          ctx.restore();
          ctx.fillStyle = '#cbd5e1';
          ctx.fillText('HMC / CNC-02', w * 0.5, h * 0.27);

          // Danger Zone (Right)
          ctx.fillStyle = 'rgba(239,68,68,0.12)';
          ctx.fillRect(w * 0.84, h * 0.25, w * 0.12, h * 0.54);
          ctx.fillStyle = '#fca5a5';
          ctx.font = 'bold 11px monospace';
          ctx.fillText('RESTRICTED', w * 0.85, h * 0.3);

          // Simulated Worker 1 standing at CNC-01
          const w1x = w * (0.28 + Math.sin(t * 0.9) * 0.04);
          const w1y = h * 0.58;
          drawSimWorker(ctx, w1x, w1y, '#10b981');

          // Simulated Worker 2 patrolling between CNC-02 and Danger Zone
          const w2x = w * (0.66 + Math.sin(t * 0.45) * 0.21);
          const w2y = h * 0.6;
          drawSimWorker(ctx, w2x, w2y, '#f59e0b');

          // CCTV Timestamp HUD
          ctx.fillStyle = 'rgba(0,0,0,0.65)';
          ctx.fillRect(14, 14, 340, 28);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '600 12px monospace';
          ctx.fillText(
            `CAM-SIM • ${companyName.toUpperCase()} • ${new Date().toLocaleTimeString()}`,
            24,
            32
          );
        }
      }
      rafId = requestAnimationFrame(renderDemo);
    };

    rafId = requestAnimationFrame(renderDemo);
    return () => cancelAnimationFrame(rafId);
  }, [sourceMode, companyName]);

  // Main In-Browser YOLOv8n Detection Loop
  useEffect(() => {
    if (!isDetecting) return;

    // If using Local RTSP Bridge via WebSocket, bridge pushes detections directly
    if (sourceMode === 'cctv' && bridgeConnected && activeCamera?.brand !== 'http_mjpeg') {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    let lastTick = performance.now();

    const runStep = async () => {
      if (cancelled) return;
      const now = performance.now();
      const deltaSec = Math.min(2, (now - lastTick) / 1000);
      lastTick = now;

      try {
        if (sourceMode === 'demo' && demoCanvasRef.current) {
          // Compute real motion scores on the demo canvas + simulated worker boxes
          // (or run real YOLOv8n if user switches to Webcam / Uploaded CCTV video)
          const t = performance.now() / 1000;
          const w1x = 0.28 + Math.sin(t * 0.9) * 0.04;
          const w2x = 0.66 + Math.sin(t * 0.45) * 0.21;
          const simDets: YoloDetection[] = [
            {
              id: 'sim_w1',
              classId: 0,
              label: 'person',
              confidence: 0.93,
              x: w1x - 0.04,
              y: 0.45,
              w: 0.08,
              h: 0.26,
            },
            {
              id: 'sim_w2',
              classId: 0,
              label: 'person',
              confidence: 0.89,
              x: w2x - 0.04,
              y: 0.47,
              w: 0.08,
              h: 0.26,
            },
          ];
          const motionScores = yoloRef.current
            ? yoloRef.current.computeZoneMotionScores(demoCanvasRef.current, activeCamera?.zones || [])
            : {};
          setDetections(simDets);
          setInferenceMs(14);
          setFps(Math.round(1000 / Math.max(100, intervalMs)));
          updateZoneStatsFromDetections(simDets, motionScores, deltaSec);
        } else if (yoloRef.current?.isReady()) {
          let sourceEl: HTMLVideoElement | HTMLImageElement | null = null;
          if (sourceMode === 'webcam' && videoRef.current && videoRef.current.readyState >= 2) {
            sourceEl = videoRef.current;
          } else if (sourceMode === 'upload') {
            if (uploadedMediaType === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
              sourceEl = videoRef.current;
            } else if (uploadedMediaType === 'image' && imageRef.current && imageRef.current.complete) {
              sourceEl = imageRef.current;
            }
          } else if (
            sourceMode === 'cctv' &&
            activeCamera?.brand === 'http_mjpeg' &&
            bridgeImgRef.current &&
            bridgeImgRef.current.complete &&
            bridgeImgRef.current.naturalWidth > 0
          ) {
            sourceEl = bridgeImgRef.current;
          }

          if (sourceEl) {
            const { detections: dets, inferenceMs: ms } = await yoloRef.current.detect(
              sourceEl,
              confThreshold,
              0.45,
              factoryClassesOnly ? FACTORY_CLASS_IDS : undefined
            );
            const motionScores = yoloRef.current.computeZoneMotionScores(
              sourceEl,
              activeCamera?.zones || []
            );
            if (!cancelled) {
              setDetections(dets);
              setInferenceMs(ms);
              setFps(ms > 0 ? Math.min(30, Math.round(1000 / Math.max(ms, intervalMs))) : 0);
              updateZoneStatsFromDetections(dets, motionScores, deltaSec);
            }
          }
        }
      } catch {
        // Cross-origin MJPEG canvas taint or transient frame read error
      }

      if (!cancelled) {
        timerId = window.setTimeout(runStep, intervalMs);
      }
    };

    timerId = window.setTimeout(runStep, 120);
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [
    isDetecting,
    sourceMode,
    bridgeConnected,
    activeCamera,
    confThreshold,
    factoryClassesOnly,
    intervalMs,
    uploadedMediaType,
    updateZoneStatsFromDetections,
  ]);

  // Draw Overlay Canvas (Zones + YOLO Bounding Boxes + Draft ROI Box)
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // 1. Draw Machine & Safety Zones
    if (activeCamera) {
      for (const z of activeCamera.zones) {
        const tele = zoneTelemetry[z.id];
        const style = statusBadgeStyle(tele?.status || 'IDLE');
        const zx = z.x * w;
        const zy = z.y * h;
        const zw = z.w * w;
        const zh = z.h * h;

        ctx.save();
        ctx.strokeStyle =
          z.zoneType === 'safety_restricted'
            ? tele?.status === 'SAFETY_INTRUSION'
              ? '#ef4444'
              : '#f97316'
            : style.stroke;
        ctx.lineWidth = tele?.status === 'SAFETY_INTRUSION' ? 3.5 : 2;
        ctx.setLineDash(z.zoneType === 'safety_restricted' ? [8, 5] : []);
        ctx.strokeRect(zx, zy, zw, zh);

        ctx.fillStyle =
          tele?.status === 'SAFETY_INTRUSION'
            ? 'rgba(239,68,68,0.22)'
            : z.zoneType === 'safety_restricted'
            ? 'rgba(249,115,22,0.08)'
            : 'rgba(15,23,42,0.12)';
        ctx.fillRect(zx, zy, zw, zh);

        // Zone Header Pill
        const pillText = `${z.name} • ${tele ? style.label : 'READY'}${
          tele && tele.workersPresent > 0 ? ` (${tele.workersPresent}W)` : ''
        }`;
        ctx.font = 'bold 12px Inter, system-ui, sans-serif';
        const textW = ctx.measureText(pillText).width;
        ctx.fillStyle =
          tele?.status === 'SAFETY_INTRUSION' ? '#dc2626' : 'rgba(15,23,42,0.86)';
        ctx.fillRect(zx, Math.max(0, zy - 24), textW + 14, 22);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(pillText, zx + 7, Math.max(15, zy - 8));
        ctx.restore();
      }
    }

    // 2. Draw YOLO Bounding Boxes
    for (const det of detections) {
      const bx = det.x * w;
      const by = det.y * h;
      const bw = det.w * w;
      const bh = det.h * h;

      const isWorker = det.label === 'person';
      const isPhone = det.label === 'cell phone';
      const color = isWorker ? '#10b981' : isPhone ? '#ef4444' : '#38bdf8';
      const displayLabel = isWorker
        ? `WORKER ${Math.round(det.confidence * 100)}%`
        : `${det.label.toUpperCase()} ${Math.round(det.confidence * 100)}%`;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = isWorker ? 2.5 : 2;
      ctx.strokeRect(bx, by, bw, bh);

      // Corner brackets for industrial HUD feel
      const corner = Math.min(14, bw * 0.25, bh * 0.25);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(bx, by + corner);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + corner, by);
      ctx.moveTo(bx + bw - corner, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + corner);
      ctx.stroke();

      ctx.font = 'bold 11px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(displayLabel).width;
      ctx.fillStyle = color;
      ctx.fillRect(bx, Math.max(0, by - 20), tw + 10, 19);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(displayLabel, bx + 5, Math.max(13, by - 6));
      ctx.restore();
    }

    // 3. Draw Draft ROI Box while user drags
    if (draftBox) {
      ctx.save();
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(draftBox.x * w, draftBox.y * h, draftBox.w * w, draftBox.h * h);
      ctx.fillStyle = 'rgba(249,115,22,0.16)';
      ctx.fillRect(draftBox.x * w, draftBox.y * h, draftBox.w * w, draftBox.h * h);
      ctx.restore();
    }
  }, [activeCamera, detections, zoneTelemetry, draftBox]);

  // Interactive ROI Mouse Handlers
  const getNormalizedCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingZone) return;
    const pt = getNormalizedCoords(e);
    dragStartRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingZone || !dragStartRef.current) return;
    const pt = getNormalizedCoords(e);
    const start = dragStartRef.current;
    setDraftBox({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      w: Math.abs(pt.x - start.x),
      h: Math.abs(pt.y - start.y),
    });
  };

  const handleCanvasMouseUp = () => {
    if (!isDrawingZone || !draftBox || !activeCamera) {
      dragStartRef.current = null;
      return;
    }
    if (draftBox.w > 0.04 && draftBox.h > 0.04) {
      const zoneLabel =
        newZoneName.trim() ||
        (newZoneType === 'safety_restricted'
          ? `Restricted Zone ${activeCamera.zones.length + 1}`
          : `Machine Zone ${activeCamera.zones.length + 1}`);
      const newZone: MachineZone = {
        id: `z_${Date.now()}`,
        name: zoneLabel,
        zoneType: newZoneType,
        x: +draftBox.x.toFixed(3),
        y: +draftBox.y.toFixed(3),
        w: +draftBox.w.toFixed(3),
        h: +draftBox.h.toFixed(3),
        motionThreshold: 0.035,
      };
      setCameras((prev) =>
        prev.map((c) => (c.id === activeCamera.id ? { ...c, zones: [...c.zones, newZone] } : c))
      );
      onToast(`Added zone "${zoneLabel}" to ${activeCamera.name}`);
      setNewZoneName('');
    }
    dragStartRef.current = null;
    setDraftBox(null);
    setIsDrawingZone(false);
  };

  // Delete a zone from active camera
  const handleDeleteZone = (zoneId: string) => {
    if (!activeCamera) return;
    setCameras((prev) =>
      prev.map((c) =>
        c.id === activeCamera.id ? { ...c, zones: c.zones.filter((z) => z.id !== zoneId) } : c
      )
    );
  };

  // Add a new CCTV Camera
  const handleAddCamera = (e: React.FormEvent) => {
    e.preventDefault();
    if (!camFormName.trim() || !camFormUrl.trim()) return;
    const newCam: CctvCameraConfig = {
      id: `cam_${Date.now()}`,
      name: camFormName.trim(),
      bayLocation: camFormBay.trim() || 'Shop Floor',
      brand: camFormBrand,
      streamUrl: camFormUrl.trim(),
      linkedMachines: [],
      zones: [
        {
          id: `z_${Date.now()}_1`,
          name: `${camFormName.trim()} — Zone 1`,
          zoneType: 'machine',
          x: 0.15,
          y: 0.2,
          w: 0.5,
          h: 0.6,
          motionThreshold: 0.035,
        },
      ],
    };
    setCameras((prev) => [...prev, newCam]);
    setSelectedCameraId(newCam.id);
    setSourceMode('cctv');
    setShowAddCamera(false);
    setCamFormName('');
    setCamFormBay('');
    onToast(`Added CCTV camera "${newCam.name}"`);
  };

  const handleDeleteCamera = (camId: string) => {
    if (cameras.length <= 1) {
      onToast('At least one camera profile is required.');
      return;
    }
    const next = cameras.filter((c) => c.id !== camId);
    setCameras(next);
    if (selectedCameraId === camId) {
      setSelectedCameraId(next[0].id);
    }
  };

  // Upload Video / Image file for YOLO analysis
  const handleMediaFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedMediaUrl) URL.revokeObjectURL(uploadedMediaUrl);
    const url = URL.createObjectURL(file);
    setUploadedMediaUrl(url);
    setUploadedFileName(file.name);
    setUploadedMediaType(file.type.startsWith('image/') ? 'image' : 'video');
    setSourceMode('upload');
    yoloRef.current?.resetMotionHistory();
    onToast(`Loaded "${file.name}" for YOLOv8n analysis`);
    e.target.value = '';
  };

  // Capture annotated snapshot PNG
  const handleCaptureSnapshot = () => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const out = document.createElement('canvas');
    out.width = overlay.width;
    out.height = overlay.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    try {
      if (sourceMode === 'demo' && demoCanvasRef.current) {
        ctx.drawImage(demoCanvasRef.current, 0, 0, out.width, out.height);
      } else if ((sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedMediaType === 'video')) && videoRef.current) {
        ctx.drawImage(videoRef.current, 0, 0, out.width, out.height);
      } else if (sourceMode === 'upload' && uploadedMediaType === 'image' && imageRef.current) {
        ctx.drawImage(imageRef.current, 0, 0, out.width, out.height);
      } else if (sourceMode === 'cctv' && bridgeImgRef.current) {
        ctx.drawImage(bridgeImgRef.current, 0, 0, out.width, out.height);
      }
      ctx.drawImage(overlay, 0, 0, out.width, out.height);
      const a = document.createElement('a');
      a.href = out.toDataURL('image/png');
      a.download = `YOLO_Snapshot_${activeCamera?.id || 'cam'}_${Date.now()}.png`;
      a.click();
      onToast('Saved annotated YOLO snapshot PNG');
    } catch {
      onToast('Snapshot blocked by cross-origin camera stream (use Local Bridge for CORS-free capture)');
    }
  };

  // Export Analytics CSV
  const handleExportCsv = () => {
    const rows = [
      ['Zone Name', 'Type', 'Live Status', 'Workers', 'Motion Score', 'Running (s)', 'Setup (s)', 'Idle (s)', 'Utilization %'],
      ...Object.values(zoneTelemetry).map((z) => [
        z.zoneName,
        z.zoneType,
        z.status,
        String(z.workersPresent),
        String(z.motionScore),
        String(Math.round(z.runningSec)),
        String(Math.round(z.setupSec)),
        String(Math.round(z.idleSec)),
        `${z.utilizationPct}%`,
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `WM_Machine_YOLO_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    onToast('Exported Machine & Worker Analytics CSV');
  };

  // KPI Aggregates
  const workerCount = useMemo(() => detections.filter((d) => d.label === 'person').length, [detections]);
  const zoneList = Object.values(zoneTelemetry);
  const runningMachines = zoneList.filter(
    (z) => z.zoneType === 'machine' && (z.status === 'RUNNING_ATTENDED' || z.status === 'RUNNING_UNATTENDED')
  ).length;
  const totalMachineZones = activeCamera?.zones.filter((z) => z.zoneType === 'machine').length || 0;
  const activeAlertsCount = zoneList.filter((z) => z.status === 'SAFETY_INTRUSION').length;

  const bridgeStreamUrl = useMemo(() => {
    if (!activeCamera) return '';
    if (activeCamera.brand === 'http_mjpeg') return activeCamera.streamUrl;
    if (!bridgeConnected) return '';
    const cleanHttp = bridgeUrl.replace(/\/+$/, '');
    return `${cleanHttp}/stream?rtsp=${encodeURIComponent(activeCamera.streamUrl)}&cam_id=${encodeURIComponent(activeCamera.id)}`;
  }, [activeCamera, bridgeConnected, bridgeUrl]);

  const bridgeCommand = `cd ppap-tools/cctv-yolo-bridge && pip install -r requirements.txt && python3 server.py`;

  return (
    <div className="mx-auto max-w-[1560px] space-y-4 p-4 md:p-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-2xl border border-stone-200/90 bg-white p-5 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-orange-700 border border-orange-200/80">
              <Eye className="h-3.5 w-3.5" />
              FACTORY AI VISION & CCTV
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                engineStatus.state === 'ready'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : engineStatus.state === 'loading'
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              {engineStatus.state === 'loading' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Cpu className="h-3 w-3" />
              )}
              {engineStatus.state === 'ready'
                ? `${engineStatus.modelName} Ready`
                : engineStatus.state === 'loading'
                ? 'Loading YOLOv8n ONNX...'
                : 'YOLO Model Error'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                bridgeConnected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {bridgeConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {bridgeConnected ? 'RTSP Bridge Online' : 'Browser Vision Mode'}
            </span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Machine Analysis & Worker Detection (YOLO + Factory CCTV)
          </h1>
          <p className="text-xs text-slate-500">
            Real-time YOLOv8n worker detection, CNC/HMC machine zone activity analysis, safety intrusion alerts, and Hikvision / CP Plus / Dahua RTSP CCTV integration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={customModelInputRef}
            type="file"
            accept=".onnx"
            className="hidden"
            onChange={handleCustomModelUpload}
          />
          <button
            type="button"
            onClick={() => customModelInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            title="Upload a custom-trained YOLOv8 or YOLOv11 .onnx model (e.g. PPE/Helmet/CNC)"
          >
            <Upload className="h-3.5 w-3.5 text-orange-600" />
            Load Custom .onnx
          </button>
          <button
            type="button"
            onClick={handleCaptureSnapshot}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Camera className="h-3.5 w-3.5 text-slate-600" />
            Snapshot
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-slate-600" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setIsDetecting((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-xs transition ${
              isDetecting ? 'bg-slate-900 hover:bg-slate-800' : 'bg-orange-600 hover:bg-orange-700'
            }`}
          >
            {isDetecting ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isDetecting ? 'Pause YOLO' : 'Resume YOLO'}
          </button>
        </div>
      </div>

      {/* Live KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Workers Detected</span>
            <Users className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">{workerCount}</span>
            <span className="text-[11px] font-medium text-emerald-600">
              {detections.length} total objects
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Machines Active</span>
            <Activity className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {runningMachines} / {totalMachineZones}
            </span>
            <span className="text-[11px] font-medium text-slate-500">zones running</span>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Safety & Floor Alerts</span>
            <ShieldAlert className={`h-4 w-4 ${activeAlertsCount > 0 ? 'text-rose-600' : 'text-slate-400'}`} />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className={`text-2xl font-bold ${activeAlertsCount > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              {activeAlertsCount}
            </span>
            <span className="text-[11px] font-medium text-slate-500">
              {eventLogs.length} logged events
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>YOLO Inference Speed</span>
            <Cpu className="h-4 w-4 text-orange-600" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">{inferenceMs} ms</span>
            <span className="text-[11px] font-medium text-slate-500">~{fps} FPS</span>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Live CCTV Feed + YOLO Overlay (8 cols) */}
        <div className="space-y-3 xl:col-span-8">
          <div className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs">
            {/* Source Switcher & Camera Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'cctv', label: 'Factory CCTV', icon: Radio },
                    { id: 'webcam', label: 'Live Webcam', icon: Video },
                    { id: 'upload', label: 'Upload Video/Photo', icon: Film },
                    { id: 'demo', label: 'Shop-Floor Sim', icon: Layers },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = sourceMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        if (m.id === 'upload' && !uploadedMediaUrl) {
                          mediaInputRef.current?.click();
                        } else {
                          setSourceMode(m.id);
                          yoloRef.current?.resetMotionHistory();
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {m.label}
                    </button>
                  );
                })}
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="video/*,image/*"
                  className="hidden"
                  onChange={handleMediaFileUpload}
                />
              </div>

              {/* Camera Dropdown */}
              <div className="flex items-center gap-2">
                <select
                  value={activeCamera?.id || ''}
                  onChange={(e) => {
                    setSelectedCameraId(e.target.value);
                    yoloRef.current?.resetMotionHistory();
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {sourceMode === 'upload' && (
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    className="rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-700 hover:bg-orange-100"
                  >
                    Change File
                  </button>
                )}
              </div>
            </div>

            {/* Video / Canvas Viewport */}
            <div className="relative aspect-video w-full bg-slate-950 select-none">
              {/* Demo Canvas */}
              {sourceMode === 'demo' && (
                <canvas
                  ref={demoCanvasRef}
                  width={960}
                  height={540}
                  className="h-full w-full object-contain"
                />
              )}

              {/* Webcam or Uploaded Video */}
              {(sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedMediaType === 'video')) && (
                <video
                  ref={videoRef}
                  src={sourceMode === 'upload' ? uploadedMediaUrl : undefined}
                  autoPlay
                  loop
                  muted
                  playsInline
                  controls={sourceMode === 'upload'}
                  className="h-full w-full object-contain"
                />
              )}

              {/* Uploaded Image */}
              {sourceMode === 'upload' && uploadedMediaType === 'image' && uploadedMediaUrl && (
                <img
                  ref={imageRef}
                  src={uploadedMediaUrl}
                  alt={uploadedFileName}
                  className="h-full w-full object-contain"
                />
              )}

              {/* Factory CCTV Stream */}
              {sourceMode === 'cctv' && (
                <>
                  {bridgeStreamUrl ? (
                    <img
                      ref={bridgeImgRef}
                      src={bridgeStreamUrl}
                      crossOrigin="anonymous"
                      alt={activeCamera?.name}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-slate-300">
                      <Radio className="h-10 w-10 text-orange-400 mb-3" />
                      <h3 className="text-sm font-bold text-white">
                        RTSP Camera Ready: {activeCamera?.name}
                      </h3>
                      <p className="mt-1 max-w-md text-xs text-slate-400">
                        Browsers cannot decode raw <code className="text-orange-300">rtsp://</code> streams directly. Start the included{' '}
                        <strong className="text-white">Local Factory CCTV YOLO Bridge</strong> on your plant PC/Mac to stream{' '}
                        <code className="text-slate-200 break-all">{activeCamera?.streamUrl}</code> live with Ultralytics YOLO.
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={checkBridgeHealth}
                          disabled={bridgeChecking}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700"
                        >
                          {bridgeChecking ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Connect to Local Bridge ({bridgeUrl})
                        </button>
                        <button
                          type="button"
                          onClick={() => setRightTab('cctv')}
                          className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          Bridge Setup & Camera Settings
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* YOLO + ROI Interactive Overlay Canvas */}
              <canvas
                ref={overlayCanvasRef}
                width={960}
                height={540}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={handleCanvasMouseUp}
                className={`absolute inset-0 h-full w-full ${
                  isDrawingZone ? 'cursor-crosshair pointer-events-auto' : 'pointer-events-none'
                }`}
              />

              {/* Drawing Zone Prompt Banner */}
              {isDrawingZone && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-orange-600 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
                  Click and drag on the video to draw "{newZoneName || (newZoneType === 'safety_restricted' ? 'Restricted Zone' : 'Machine Zone')}"
                </div>
              )}
            </div>

            {/* Bottom YOLO Tuning & ROI Drawing Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Sliders className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-xs font-semibold text-slate-600">
                    Conf: {Math.round(confThreshold * 100)}%
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={0.85}
                    step={0.05}
                    value={confThreshold}
                    onChange={(e) => setConfThreshold(parseFloat(e.target.value))}
                    className="w-24 accent-orange-600"
                  />
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={factoryClassesOnly}
                    onChange={(e) => setFactoryClassesOnly(e.target.checked)}
                    className="rounded accent-orange-600"
                  />
                  Workers & Safety Only
                </label>

                <select
                  value={intervalMs}
                  onChange={(e) => setIntervalMs(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700"
                >
                  <option value={200}>Fast (5 Hz)</option>
                  <option value={350}>Balanced (3 Hz)</option>
                  <option value={750}>Eco (1.3 Hz)</option>
                </select>
              </div>

              {/* Draw Zone Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  placeholder="Zone name (e.g. CNC-03)"
                  list="factory-machines-datalist"
                  className="w-40 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400"
                />
                <datalist id="factory-machines-datalist">
                  {factoryMachines.map((m) => (
                    <option key={m.id} value={`${m.machine_code} — ${m.machine_name}`} />
                  ))}
                </datalist>
                <select
                  value={newZoneType}
                  onChange={(e) => setNewZoneType(e.target.value as ZoneType)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700"
                >
                  <option value="machine">Machine Zone</option>
                  <option value="safety_restricted">Safety Danger Zone</option>
                  <option value="inspection">Inspection Bay</option>
                </select>
                <button
                  type="button"
                  onClick={() => setIsDrawingZone((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isDrawingZone
                      ? 'bg-orange-600 text-white'
                      : 'border border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100'
                  }`}
                >
                  <Square className="h-3.5 w-3.5" />
                  {isDrawingZone ? 'Cancel Draw' : 'Draw Zone'}
                </button>
              </div>
            </div>
          </div>

          {engineStatus.error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{engineStatus.error}</span>
            </div>
          )}
        </div>

        {/* Right: Machine Analysis / Connect CCTV / Alerts (4 cols) */}
        <div className="flex flex-col rounded-2xl border border-stone-200/90 bg-white shadow-xs xl:col-span-4">
          {/* Right Panel Tabs */}
          <div className="grid grid-cols-3 border-b border-slate-100 p-1.5">
            {(
              [
                { id: 'machines', label: 'Machine Zones' },
                { id: 'cctv', label: 'Connect CCTV' },
                { id: 'events', label: `Alerts (${eventLogs.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRightTab(t.id)}
                className={`rounded-xl py-2 text-xs font-semibold transition ${
                  rightTab === t.id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Machine Zones & Live Analysis */}
          {rightTab === 'machines' && (
            <div className="flex-1 space-y-3 overflow-y-auto p-4 max-h-[620px]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {activeCamera?.name} — Zones ({activeCamera?.zones.length || 0})
                </h2>
                <button
                  type="button"
                  onClick={() => setZoneTelemetry({})}
                  className="text-[11px] font-semibold text-orange-600 hover:underline"
                >
                  Reset Timers
                </button>
              </div>

              {activeCamera?.zones.map((z) => {
                const tele = zoneTelemetry[z.id];
                const badge = statusBadgeStyle(tele?.status || 'IDLE');
                return (
                  <div
                    key={z.id}
                    className={`rounded-xl border p-3.5 transition ${
                      tele?.status === 'SAFETY_INTRUSION'
                        ? 'border-rose-300 bg-rose-50/40'
                        : 'border-slate-200/80 bg-slate-50/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">{z.name}</span>
                          {z.zoneType === 'safety_restricted' && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                              DANGER
                            </span>
                          )}
                        </div>
                        <span
                          className={`mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.bg} ${badge.text} ${badge.border}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteZone(z.id)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Remove Zone"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-white p-2 border border-slate-100">
                        <div className="text-[10px] text-slate-400">Workers</div>
                        <div className="text-sm font-bold text-slate-900">
                          {tele?.workersPresent ?? 0}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white p-2 border border-slate-100">
                        <div className="text-[10px] text-slate-400">Motion</div>
                        <div className="text-sm font-bold text-slate-900">
                          {tele?.motionScore ?? 0}%
                        </div>
                      </div>
                      <div className="rounded-lg bg-white p-2 border border-slate-100">
                        <div className="text-[10px] text-slate-400">Util %</div>
                        <div className="text-sm font-bold text-emerald-700">
                          {tele?.utilizationPct ?? 0}%
                        </div>
                      </div>
                    </div>

                    {z.zoneType === 'machine' && (
                      <div className="mt-2.5 space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all"
                            style={{ width: `${tele?.utilizationPct ?? 0}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-500">
                          <span>Run: {formatDuration(tele?.runningSec || 0)}</span>
                          <span>Setup: {formatDuration(tele?.setupSec || 0)}</span>
                          <span>Idle: {formatDuration(tele?.idleSec || 0)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab 2: Factory CCTV Connection Manager & RTSP Bridge */}
          {rightTab === 'cctv' && (
            <div className="flex-1 space-y-4 overflow-y-auto p-4 max-h-[620px]">
              {/* Local RTSP Bridge Connection Card */}
              <div className="rounded-xl border border-orange-200/80 bg-orange-50/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Server className="h-4 w-4 text-orange-600" />
                    Factory RTSP + YOLO Bridge
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      bridgeConnected
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {bridgeConnected ? 'CONNECTED' : 'OFFLINE'}
                  </span>
                </div>

                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Connect your plant&apos;s Hikvision, CP Plus, or Dahua NVR (<code className="text-orange-700">rtsp://</code>) through the local Python FastAPI + Ultralytics YOLO server on your factory LAN.
                </p>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={bridgeUrl}
                    onChange={(e) => setBridgeUrl(e.target.value)}
                    placeholder="http://localhost:8765"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={checkBridgeHealth}
                    disabled={bridgeChecking}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    {bridgeChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                    Test
                  </button>
                </div>

                {bridgeInfo && bridgeConnected && (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Running {bridgeInfo.model} ({bridgeInfo.activeCameras} active streams)
                  </div>
                )}

                <div className="rounded-lg bg-slate-900 p-2.5 text-[10px] font-mono text-slate-200">
                  <div className="flex items-center justify-between text-slate-400 mb-1">
                    <span>Start Factory Bridge (1-time setup):</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(bridgeCommand);
                        setCopiedCmd(true);
                        setTimeout(() => setCopiedCmd(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 text-orange-300 hover:text-orange-200"
                    >
                      {copiedCmd ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedCmd ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="break-all select-all">{bridgeCommand}</div>
                </div>
              </div>

              {/* Saved Factory Cameras */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Configured Cameras ({cameras.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAddCamera((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-orange-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add CCTV
                  </button>
                </div>

                {showAddCamera && (
                  <form
                    onSubmit={handleAddCamera}
                    className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3"
                  >
                    <input
                      type="text"
                      required
                      value={camFormName}
                      onChange={(e) => setCamFormName(e.target.value)}
                      placeholder="Camera Name (e.g. Bay 3 - VMC Area)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={camFormBay}
                      onChange={(e) => setCamFormBay(e.target.value)}
                      placeholder="Shop Floor Location (optional)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={camFormBrand}
                      onChange={(e) => {
                        const b = e.target.value as CctvBrand;
                        setCamFormBrand(b);
                        setCamFormUrl(BRAND_TEMPLATES[b].template);
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                    >
                      {Object.entries(BRAND_TEMPLATES).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={camFormUrl}
                      onChange={(e) => setCamFormUrl(e.target.value)}
                      placeholder="rtsp://user:pass@ip:554/..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                    <p className="text-[10px] text-slate-500">
                      {BRAND_TEMPLATES[camFormBrand].hint}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddCamera(false)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Save Camera
                      </button>
                    </div>
                  </form>
                )}

                {cameras.map((cam) => {
                  const selected = cam.id === activeCamera?.id;
                  return (
                    <div
                      key={cam.id}
                      onClick={() => {
                        setSelectedCameraId(cam.id);
                        setSourceMode('cctv');
                      }}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        selected
                          ? 'border-orange-400 bg-orange-50/50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {cam.name}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {BRAND_TEMPLATES[cam.brand].label} • {cam.zones.length} zones
                          </div>
                          <div className="mt-1 truncate font-mono text-[10px] text-slate-400">
                            {cam.streamUrl}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCamera(cam.id);
                          }}
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 3: Live Safety & Activity Alerts */}
          {rightTab === 'events' && (
            <div className="flex-1 space-y-2.5 overflow-y-auto p-4 max-h-[620px]">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Detection & Safety Log
                </h3>
                {eventLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setEventLogs([])}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>

              {eventLogs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">
                  No safety intrusions or phone-usage alerts logged yet.
                </div>
              ) : (
                eventLogs.map((ev) => (
                  <div
                    key={ev.id}
                    className={`rounded-xl border p-3 text-xs ${
                      ev.severity === 'critical'
                        ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                        : 'border-amber-200 bg-amber-50/70 text-amber-900'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span>{ev.zoneName}</span>
                      <span className="text-[10px] font-mono opacity-75">{ev.timestamp}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug">{ev.message}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function drawSimWorker(ctx: CanvasRenderingContext2D, x: number, y: number, helmetColor: string) {
  ctx.save();
  // High-vis vest body
  ctx.fillStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.roundRect(x - 18, y - 16, 36, 48, 8);
  ctx.fill();
  ctx.fillStyle = '#facc15';
  ctx.fillRect(x - 15, y - 8, 30, 26);
  // Head + Safety Helmet
  ctx.fillStyle = '#fde68a';
  ctx.beginPath();
  ctx.arc(x, y - 28, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = helmetColor;
  ctx.beginPath();
  ctx.arc(x, y - 31, 13, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
