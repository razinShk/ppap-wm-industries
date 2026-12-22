import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Zap,
  FileText,
  FileSpreadsheet,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Download,
  RotateCcw,
  Trash2,
  Crosshair,
  GitBranch,
  ShieldAlert,
  FileCheck2,
  Sparkles,
} from 'lucide-react';

export interface AutoPipelineSummary {
  partNo: string;
  partName: string;
  balloonCount: number;
  opCount: number;
  mappedCount: number;
  cpCount: number;
  pfmeaCount: number;
}

interface Props {
  activeModelLabel: string;
  analysisMode: 'single' | 'deep';
  onChangeAnalysisMode: (mode: 'single' | 'deep') => void;
  onRunPipeline: (
    drawingFile: File,
    pfdFile: File,
    onProgress: (stageIdx: number, detail: string) => void
  ) => Promise<AutoPipelineSummary>;
  onExportCompletePpap: () => Promise<void>;
  onNavigateTab: (tab: 'drawing' | 'pfd' | 'pfmea_cp' | 'package') => void;
  currentSummary: AutoPipelineSummary & { hasDrawing: boolean };
}

const STAGES = [
  {
    title: '1. Drawing Render, AI Auto-Ballooning & Dimensional Results',
    subtitle: 'Extracts title block, general tolerances, GD&T, and places collision-free balloons',
  },
  {
    title: '2. Extract Process Flow Diagram (PFD)',
    subtitle: 'Parses operations, machines, and product characteristics from your PFD file',
  },
  {
    title: '3. Auto-Map Balloons to Operations (Vision + PFD)',
    subtitle: 'Matches every ballooned characteristic to its exact manufacturing operation',
  },
  {
    title: '4. Generate Control Plan & AI PFMEA',
    subtitle: 'Builds operation-wise Control Plan rows and part-specific PFMEA failure modes',
  },
  {
    title: '5. Assemble Complete PPAP Package',
    subtitle: 'Syncs PSW, PPAP Index, Packaging, SPC, and MSA sheets ready for review & export',
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AutoPipelinePanel: React.FC<Props> = ({
  activeModelLabel,
  analysisMode,
  onChangeAnalysisMode,
  onRunPipeline,
  onExportCompletePpap,
  onNavigateTab,
  currentSummary,
}) => {
  const [drawingFile, setDrawingFile] = useState<File | null>(null);
  const [pfdFile, setPfdFile] = useState<File | null>(null);
  const [dragSide, setDragSide] = useState<'drawing' | 'pfd' | null>(null);

  const [running, setRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<number>(-1);
  const [stageDetail, setStageDetail] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AutoPipelineSummary | null>(null);
  const [exporting, setExporting] = useState(false);

  const drawingInputRef = useRef<HTMLInputElement | null>(null);
  const pfdInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoKeyRef = useRef<string>('');

  async function executePipeline(dFile: File, pFile: File) {
    if (running) return;
    setRunning(true);
    setError(null);
    setResult(null);
    setActiveStage(0);
    setStageDetail(`Starting with ${activeModelLabel}…`);
    try {
      const summary = await onRunPipeline(dFile, pFile, (stageIdx, detail) => {
        setActiveStage(stageIdx);
        setStageDetail(detail);
      });
      setActiveStage(STAGES.length);
      setStageDetail('Complete PPAP generated and ready for review!');
      setResult(summary);
    } catch (err: any) {
      setError(err?.message || 'Automatic PPAP pipeline failed');
    } finally {
      setRunning(false);
    }
  }

  // Automatically trigger the full pipeline as soon as both files are provided
  useEffect(() => {
    if (!drawingFile || !pfdFile || running) return;
    const key = `${drawingFile.name}:${drawingFile.size}:${drawingFile.lastModified}|${pfdFile.name}:${pfdFile.size}:${pfdFile.lastModified}`;
    if (lastAutoKeyRef.current === key) return;
    lastAutoKeyRef.current = key;
    void executePipeline(drawingFile, pfdFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawingFile, pfdFile]);

  function handleReset() {
    if (running) return;
    setDrawingFile(null);
    setPfdFile(null);
    setActiveStage(-1);
    setStageDetail('');
    setError(null);
    setResult(null);
    lastAutoKeyRef.current = '';
  }

  function handleDrop(side: 'drawing' | 'pfd', e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragSide(null);
    if (running) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (side === 'drawing') setDrawingFile(file);
    else setPfdFile(file);
  }

  const displaySummary = result || (currentSummary.hasDrawing && currentSummary.cpCount > 0 ? currentSummary : null);

  return (
    <div className="h-full overflow-y-auto bg-[#F4F7FB] p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">Auto PPAP (1-Step Dual Upload)</h1>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
                  Model: {activeModelLabel}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Upload your <span className="font-semibold text-slate-800">Engineering Drawing</span> on the left and{' '}
                <span className="font-semibold text-slate-800">Process Flow Diagram (PFD)</span> on the right. As soon as
                both are added, the full PPAP runs automatically — no step buttons required.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={analysisMode}
              onChange={(e) => onChangeAnalysisMode(e.target.value as 'single' | 'deep')}
              disabled={running}
              title="Drawing vision scan mode"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-blue-500 disabled:opacity-50"
            >
              <option value="single">Single Pass (1 API Call)</option>
              <option value="deep">Deep Scan (Overview + 4 Tiles)</option>
            </select>

            {drawingFile && pfdFile && (
              <button
                type="button"
                disabled={running}
                onClick={() => void executePipeline(drawingFile, pfdFile)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Re-run Pipeline
              </button>
            )}

            {(drawingFile || pfdFile || result) && (
              <button
                type="button"
                disabled={running}
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Dual Dropzones: Left = Drawing PDF/PNG, Right = PFD Excel/File */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT: Drawing PDF / PNG */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!running) setDragSide('drawing');
            }}
            onDragLeave={() => setDragSide((prev) => (prev === 'drawing' ? null : prev))}
            onDrop={(e) => handleDrop('drawing', e)}
            onClick={() => !running && drawingInputRef.current?.click()}
            className={`group relative flex min-h-[210px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
              dragSide === 'drawing'
                ? 'border-blue-500 bg-blue-50/70'
                : drawingFile
                  ? 'border-emerald-400 bg-emerald-50/40'
                  : 'border-slate-300 bg-white hover:border-blue-400 hover:bg-blue-50/30'
            } ${running ? 'pointer-events-none opacity-80' : ''}`}
          >
            <input
              ref={drawingInputRef}
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setDrawingFile(file);
                e.target.value = '';
              }}
            />

            <div
              className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${
                drawingFile ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-50 text-blue-600 group-hover:bg-blue-100'
              }`}
            >
              {drawingFile ? <CheckCircle2 className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
            </div>

            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Left Input · Engineering Drawing
            </span>
            <h2 className="mt-1 text-base font-bold text-slate-900">
              {drawingFile ? drawingFile.name : 'Upload Engineering Drawing (PDF / PNG)'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {drawingFile
                ? `${formatBytes(drawingFile.size)} · Ready for AI Auto-Ballooning`
                : 'Drag & drop customer 2D drawing PDF or image here, or click to browse'}
            </p>

            <div className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs">
              <Upload className="h-3.5 w-3.5 text-blue-600" />
              {drawingFile ? 'Replace Drawing' : 'Choose Drawing File'}
            </div>
          </div>

          {/* RIGHT: PFD Excel / CSV / PDF / Image */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!running) setDragSide('pfd');
            }}
            onDragLeave={() => setDragSide((prev) => (prev === 'pfd' ? null : prev))}
            onDrop={(e) => handleDrop('pfd', e)}
            onClick={() => !running && pfdInputRef.current?.click()}
            className={`group relative flex min-h-[210px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
              dragSide === 'pfd'
                ? 'border-indigo-500 bg-indigo-50/70'
                : pfdFile
                  ? 'border-emerald-400 bg-emerald-50/40'
                  : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/30'
            } ${running ? 'pointer-events-none opacity-80' : ''}`}
          >
            <input
              ref={pfdInputRef}
              type="file"
              accept=".xlsx,.csv,.txt,.pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setPfdFile(file);
                e.target.value = '';
              }}
            />

            <div
              className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${
                pfdFile ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-50 text-indigo-600 group-hover:bg-indigo-100'
              }`}
            >
              {pfdFile ? <CheckCircle2 className="h-6 w-6" /> : <FileSpreadsheet className="h-6 w-6" />}
            </div>

            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Right Input · Process Flow Diagram
            </span>
            <h2 className="mt-1 text-base font-bold text-slate-900">
              {pfdFile ? pfdFile.name : 'Upload Process Flow Diagram (.xlsx / PDF / CSV)'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {pfdFile
                ? `${formatBytes(pfdFile.size)} · Ready for PFD Extraction & Op Mapping`
                : 'Drag & drop PFD Excel workbook, CSV, PDF, or image here, or click to browse'}
            </p>

            <div className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs">
              <Upload className="h-3.5 w-3.5 text-indigo-600" />
              {pfdFile ? 'Replace PFD' : 'Choose PFD File'}
            </div>
          </div>
        </div>

        {/* Waiting hint when only one file is uploaded */}
        {((drawingFile && !pfdFile) || (!drawingFile && pfdFile)) && !running && (
          <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
            {drawingFile
              ? 'Drawing selected! Now upload the Process Flow Diagram (PFD) on the right — the full PPAP pipeline will start automatically.'
              : 'PFD selected! Now upload the Engineering Drawing on the left — the full PPAP pipeline will start automatically.'}
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <div className="font-semibold">Pipeline interrupted</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
        )}

        {/* Live 5-Stage Automation Progress */}
        {(running || activeStage >= 0) && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Automated Pipeline Progress</h3>
                <p className="text-xs text-slate-500">{stageDetail}</p>
              </div>
              {running && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Running…
                </span>
              )}
              {!running && activeStage >= STAGES.length && !error && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Completed
                </span>
              )}
            </div>

            <div className="space-y-2.5">
              {STAGES.map((stage, idx) => {
                const isDone = activeStage > idx;
                const isCurrent = running && activeStage === idx;
                return (
                  <div
                    key={stage.title}
                    className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      isCurrent
                        ? 'border-blue-300 bg-blue-50/70'
                        : isDone
                          ? 'border-emerald-200 bg-emerald-50/50'
                          : 'border-slate-100 bg-slate-50/60'
                    }`}
                  >
                    <div className="shrink-0">
                      {isDone ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                      ) : isCurrent ? (
                        <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                      ) : (
                        <div className="h-5 w-5 rounded-full border-2 border-slate-300" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-xs font-semibold ${
                          isDone ? 'text-emerald-900' : isCurrent ? 'text-blue-900' : 'text-slate-600'
                        }`}
                      >
                        {stage.title}
                      </div>
                      <div className="text-[11px] text-slate-500">{stage.subtitle}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* PPAP Ready Output & Review Controls */}
        {displaySummary && !running && (
          <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  PPAP Ready for Review
                </span>
                <h3 className="mt-1.5 text-base font-bold text-slate-900">
                  {displaySummary.partNo || 'Part'} {displaySummary.partName ? `· ${displaySummary.partName}` : ''}
                </h3>
              </div>

              <button
                type="button"
                disabled={exporting}
                onClick={async () => {
                  setExporting(true);
                  try {
                    await onExportCompletePpap();
                  } finally {
                    setExporting(false);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Download Complete PPAP (.xlsx)
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: 'Balloons', value: displaySummary.balloonCount },
                { label: 'PFD Ops', value: displaySummary.opCount },
                { label: 'Mapped Ops', value: displaySummary.mappedCount },
                { label: 'Control Plan', value: displaySummary.cpCount },
                { label: 'PFMEA Rows', value: displaySummary.pfmeaCount },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500">{stat.label}</div>
                  <div className="mt-0.5 text-lg font-bold text-slate-900">{stat.value}</div>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <div className="mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Review &amp; Fine-Tune Any Stage
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <button
                  type="button"
                  onClick={() => onNavigateTab('drawing')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  <Crosshair className="h-4 w-4" />
                  1. Drawing &amp; Balloons
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('pfd')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  <GitBranch className="h-4 w-4" />
                  2. PFD &amp; Op Mapping
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('pfmea_cp')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  <ShieldAlert className="h-4 w-4" />
                  3. PFMEA &amp; Control Plan
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('package')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  <FileCheck2 className="h-4 w-4" />
                  4. Complete PPAP
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
