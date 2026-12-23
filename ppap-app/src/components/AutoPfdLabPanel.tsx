import React, { useRef, useState } from 'react';
import {
  FlaskConical,
  Upload,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Download,
  RotateCcw,
  Trash2,
  Plus,
  ArrowRight,
  FileText,
} from 'lucide-react';
import type { DrawingHeader, PfdSymbol, PlantSettings, ProcessFlowStep, RenderedDrawing } from '../types';
import { renderDrawingFile } from '../lib/pdfRenderer';
import {
  generatePfdFromDrawingAI,
  type GeneratedPfdFromDrawingResult,
} from '../lib/supabase';
import { exportProcessFlowExcel } from '../lib/excelExporter';

interface Props {
  plantSettings: PlantSettings | null;
  onSendStepsToWorkflow: (steps: ProcessFlowStep[]) => void;
  onToast: (msg: string) => void;
}

const SYMBOL_OPTIONS: Array<{ value: PfdSymbol; label: string }> = [
  { value: 'outsourced_inspect', label: 'Outsourced + Inspect' },
  { value: 'manufacture_inspect', label: 'Manufacture + Inspect' },
  { value: 'manufacture', label: 'Manufacture' },
  { value: 'inspect', label: 'Inspect' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'handling', label: 'Handling' },
  { value: 'outsourced', label: 'Outsourced' },
  { value: 'store', label: 'Store' },
];

export const AutoPfdLabPanel: React.FC<Props> = ({
  plantSettings,
  onSendStepsToWorkflow,
  onToast,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [rendered, setRendered] = useState<RenderedDrawing | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [partSummary, setPartSummary] = useState<GeneratedPfdFromDrawingResult['partSummary'] | null>(null);
  const [steps, setSteps] = useState<ProcessFlowStep[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  async function processDrawingFile(targetFile: File) {
    setFile(targetFile);
    setError(null);
    setPartSummary(null);
    setSteps([]);
    setBusyMsg(`Rendering ${targetFile.name}…`);
    try {
      const img = await renderDrawingFile(targetFile, targetFile.name);
      setRendered(img);
      setBusyMsg('Analyzing drawing & generating Process Flow Diagram…');
      const res = await generatePfdFromDrawingAI(img.dataUrl);
      if (res.steps.length === 0) {
        setError('No process flow steps were generated for this drawing. Please try again.');
      } else {
        setPartSummary(res.partSummary);
        setSteps(res.steps);
        onToast(`Generated ${res.steps.length} Process Flow operations from drawing!`);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to generate PFD from drawing');
    } finally {
      setBusyMsg(null);
    }
  }

  function handleReset() {
    if (busyMsg) return;
    setFile(null);
    setRendered(null);
    setPartSummary(null);
    setSteps([]);
    setError(null);
  }

  function updateStep(id: string, patch: Partial<ProcessFlowStep>) {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function deleteStep(id: string) {
    setSteps((prev) => prev.filter((s) => s.id !== id));
  }

  function addStep() {
    const nextNo = steps.length > 0 ? Math.max(...steps.map((s) => s.step)) + 10 : 10;
    setSteps((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        step: nextNo,
        symbol: 'manufacture_inspect',
        operation: 'New Operation',
        machine: 'CNC Turning',
        productChars: '',
        processChars: 'Spindle Speed, Feed Rate, Tool Life',
        controlMethod: 'First-Piece Setup Inspection Report',
      },
    ]);
  }

  async function handleExportExcel() {
    if (steps.length === 0) return;
    const tempHeader: DrawingHeader = {
      partNo: partSummary?.partNo || file?.name.replace(/\.[^.]+$/, '') || 'PART',
      partName: partSummary?.partName || 'Generated Part',
      modelNo: '',
      drawingRev: '00',
      revDate: '',
      customerName: plantSettings?.default_customer || 'Customer',
      supplierName: plantSettings?.supplier_name || 'WM Industries',
      supplierCode: plantSettings?.supplier_code || 'WMI',
      material: partSummary?.material || '',
      weightKg: '',
      generalTolDistance: null,
      generalTolAngle: null,
      notes: [],
      qty: '5',
      inspectionDate: new Date().toLocaleDateString('en-GB').replace(/\//g, '-'),
    };
    await exportProcessFlowExcel(tempHeader, steps, plantSettings);
    onToast('Exported generated Process Flow (.xlsx)!');
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F4F7FB] p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-sm">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">Auto PFD from Drawing</h1>
                <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-bold text-violet-700">
                  TESTING LAB
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Upload any 2D Engineering Drawing (<strong>PDF or PNG/JPG</strong>) and automatically generate a complete Process Flow Diagram (PFD). Isolated from your main workflow until you choose to export or send it.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {file && (
              <button
                type="button"
                disabled={Boolean(busyMsg)}
                onClick={() => void processDrawingFile(file)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-violet-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Regenerate PFD
              </button>
            )}
            {(file || steps.length > 0) && (
              <button
                type="button"
                disabled={Boolean(busyMsg)}
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!busyMsg) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (busyMsg) return;
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void processDrawingFile(dropped);
          }}
          onClick={() => !busyMsg && inputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
            dragging
              ? 'border-violet-500 bg-violet-50/70'
              : file
                ? 'border-emerald-400 bg-emerald-50/40'
                : 'border-slate-300 bg-white hover:border-violet-400 hover:bg-violet-50/30'
          } ${busyMsg ? 'pointer-events-none opacity-80' : ''}`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) void processDrawingFile(picked);
              e.target.value = '';
            }}
          />

          <div
            className={`mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl ${
              busyMsg
                ? 'bg-violet-100 text-violet-700'
                : file
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-violet-50 text-violet-600'
            }`}
          >
            {busyMsg ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : file ? (
              <CheckCircle2 className="h-6 w-6" />
            ) : (
              <FileText className="h-6 w-6" />
            )}
          </div>

          <h2 className="text-sm font-bold text-slate-900">
            {busyMsg
              ? busyMsg
              : file
                ? file.name
                : 'Upload Engineering Drawing (PDF / PNG / JPG)'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {busyMsg
              ? 'Reading views, dimensions, threads, GD&T & heat-treatment notes…'
              : 'Drop a drawing here or click to browse — PFD generates automatically'}
          </p>

          {!busyMsg && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs">
              <Upload className="h-3.5 w-3.5 text-violet-600" />
              {file ? 'Upload Another Drawing' : 'Choose Drawing File'}
            </div>
          )}
        </div>

        {/* Error Alert */}
        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>{error}</div>
          </div>
        )}

        {/* Drawing Preview + Part Summary */}
        {(rendered || partSummary) && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {rendered && (
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs lg:col-span-5">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Uploaded Drawing Preview
                </div>
                <div className="max-h-72 overflow-auto rounded-lg border border-slate-100 bg-slate-50 p-1">
                  <img
                    src={rendered.dataUrl}
                    alt={rendered.fileName}
                    className="h-auto w-full object-contain"
                  />
                </div>
              </div>
            )}

            {partSummary && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Detected Part &amp; Process Planning Summary
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Part No.</div>
                    <div className="mt-0.5 font-bold text-slate-800">{partSummary.partNo || '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5 sm:col-span-2">
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Part Name</div>
                    <div className="mt-0.5 font-bold text-slate-800">{partSummary.partName || '—'}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-slate-400">Material</div>
                    <div className="mt-0.5 font-bold text-slate-800">{partSummary.material || '—'}</div>
                  </div>
                </div>
                {partSummary.reasoning && (
                  <div className="rounded-xl border border-violet-100 bg-violet-50/60 p-3 text-xs text-slate-700">
                    <span className="font-bold text-violet-900">Why this route: </span>
                    {partSummary.reasoning}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Generated PFD Table */}
        {steps.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Generated Process Flow Diagram ({steps.length} Operations)
                </h3>
                <p className="text-xs text-slate-500">
                  Review or edit any step below, export to Excel, or send it to Step 2 when ready.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={addStep}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Step
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportExcel()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export PFD (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => onSendStepsToWorkflow(steps)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700"
                >
                  Use in Step 2 (Process Flow)
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                    <th className="w-16 px-2 py-2">Op</th>
                    <th className="w-40 px-2 py-2">Symbol</th>
                    <th className="px-2 py-2">Operation</th>
                    <th className="px-2 py-2">Machine / Station</th>
                    <th className="px-2 py-2">Product Characteristics</th>
                    <th className="px-2 py-2">Control Method</th>
                    <th className="w-10 px-2 py-2 text-center">Del</th>
                  </tr>
                </thead>
                <tbody>
                  {steps.map((s) => (
                    <tr key={s.id} className="border-b border-slate-100 align-top">
                      <td className="p-1.5">
                        <input
                          type="number"
                          value={s.step}
                          onChange={(e) => updateStep(s.id, { step: Number(e.target.value) || 10 })}
                          className="w-14 rounded border border-slate-200 px-1.5 py-1 text-xs font-bold"
                        />
                      </td>
                      <td className="p-1.5">
                        <select
                          value={s.symbol}
                          onChange={(e) => updateStep(s.id, { symbol: e.target.value as PfdSymbol })}
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-xs"
                        >
                          {SYMBOL_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1.5">
                        <input
                          value={s.operation}
                          onChange={(e) => updateStep(s.id, { operation: e.target.value })}
                          className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-800"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          value={s.machine}
                          onChange={(e) => updateStep(s.id, { machine: e.target.value })}
                          className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-700"
                        />
                      </td>
                      <td className="p-1.5">
                        <textarea
                          rows={2}
                          value={s.productChars}
                          onChange={(e) => updateStep(s.id, { productChars: e.target.value })}
                          className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-700"
                        />
                      </td>
                      <td className="p-1.5">
                        <textarea
                          rows={2}
                          value={s.controlMethod}
                          onChange={(e) => updateStep(s.id, { controlMethod: e.target.value })}
                          className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-700"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => deleteStep(s.id)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete step"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
