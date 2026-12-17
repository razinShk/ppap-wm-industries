import React, { useEffect, useState } from 'react';
import ExcelJS from 'exceljs';
import {
  Upload,
  Sparkles,
  Plus,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Layers,
  FileSpreadsheet,
  FolderOpen,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import type { BalloonItem, PfdSymbol, ProcessFlowStep, ProcessFlowTemplate } from '../types';
import { renderDrawingFile } from '../lib/pdfRenderer';
import { extractProcessFlowAI, mapBalloonsToOpsAI, type BalloonOpMappingResult } from '../lib/supabase';
import { parseProcessFlowFromXlsx } from '../lib/excelParser';

interface Props {
  partName: string;
  steps: ProcessFlowStep[];
  templates: ProcessFlowTemplate[];
  balloons: BalloonItem[];
  getBalloonedImage?: () => string | null;
  onChangeSteps: (steps: ProcessFlowStep[]) => void;
  onAssignBalloonOp: (balloonId: string, operationNo: string, operationName: string) => void;
  onBulkAssignOps: (mappings: BalloonOpMappingResult[]) => void;
  onExportPfd: () => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const SYMBOL_LABELS: Record<PfdSymbol, { label: string; color: string }> = {
  receipt: { label: 'Receipt', color: 'bg-sky-100 text-sky-800' },
  manufacture: { label: 'Operation', color: 'bg-blue-100 text-blue-800' },
  handling: { label: 'Handling', color: 'bg-slate-100 text-slate-700' },
  outsourced: { label: 'Outsourced', color: 'bg-purple-100 text-purple-800' },
  store: { label: 'Storage', color: 'bg-emerald-100 text-emerald-800' },
  inspect: { label: 'Inspection', color: 'bg-amber-100 text-amber-800' },
  manufacture_inspect: { label: 'Op + Inspect', color: 'bg-indigo-100 text-indigo-800' },
  outsourced_inspect: { label: 'Inward + Inspect', color: 'bg-violet-100 text-violet-800' },
};

export const ProcessFlowPanel: React.FC<Props> = ({
  partName,
  steps,
  templates,
  balloons,
  getBalloonedImage,
  onChangeSteps,
  onAssignBalloonOp,
  onBulkAssignOps,
  onExportPfd,
  onToast,
  onError,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [filterUnmapped, setFilterUnmapped] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [mobilePane, setMobilePane] = useState<'ops' | 'mapping'>('ops');
  const [extractedPfds, setExtractedPfds] = useState<
    Array<{ workbook: string; fileName: string; relPath: string }>
  >([]);

  useEffect(() => {
    fetch('/api/extracted-pfds')
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((d) => setExtractedPfds(d.files || []))
      .catch(() => {});
  }, []);

  async function loadExtractedPfd(relPath: string, label: string) {
    if (!relPath) return;
    setBusy(`Loading PFD from ${label}…`);
    try {
      const res = await fetch(`/api/extracted-pfds?file=${encodeURIComponent(relPath)}`);
      if (!res.ok) throw new Error(`Failed to load ${relPath}`);
      const buf = await res.arrayBuffer();
      const parsed = await parseProcessFlowFromXlsx(buf);
      if (parsed.length === 0) {
        onError('No Process Flow rows found in that extracted sheet.');
      } else {
        onChangeSteps(parsed);
        onToast(`Loaded ${parsed.length} operations directly from ${label} (instant, $0)!`);
      }
    } catch (err: any) {
      onError(err?.message || 'Failed to load extracted PFD');
    } finally {
      setBusy(null);
    }
  }

  const numberedBalloons = balloons.filter((b) => !b.isVisual);
  const mappedCount = numberedBalloons.filter((b) => Boolean(b.operationNo)).length;
  const visibleBalloons = filterUnmapped
    ? numberedBalloons.filter((b) => !b.operationNo)
    : numberedBalloons;

  function applyTemplate(templateId: string) {
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    const loaded: ProcessFlowStep[] = (tpl.steps || []).map((s, idx) => ({
      id: crypto.randomUUID(),
      step: Number(s.step) || (idx + 1) * 10,
      symbol: (s.symbol as PfdSymbol) || 'manufacture_inspect',
      operation: s.operation || '',
      machine: s.machine || '',
      productChars: s.productChars || '',
      processChars: s.processChars || '',
      controlMethod: s.controlMethod || '',
    }));
    onChangeSteps(loaded);
    onToast(`Loaded template: ${tpl.template_name} (${loaded.length} operations)`);
  }

  async function handleUploadPfd(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setBusy(`Reading ${file.name}…`);
    try {
      const lower = file.name.toLowerCase();
      let extracted: ProcessFlowStep[] = [];

      if (lower.endsWith('.xlsx')) {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const ws =
          wb.worksheets.find((s) => s.name.toLowerCase().includes('process')) || wb.worksheets[0];
        const lines: string[] = [];
        ws.eachRow((row) => {
          const vals = (row.values as any[])
            .slice(1)
            .map((v) => (v && typeof v === 'object' && 'text' in v ? v.text : String(v ?? '')).trim())
            .filter(Boolean);
          if (vals.length) lines.push(vals.join(' | '));
        });
        setBusy('Extracting Process Flow steps via AI…');
        extracted = await extractProcessFlowAI({ pfdText: lines.join('\n') });
      } else if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const text = await file.text();
        setBusy('Extracting Process Flow steps via AI…');
        extracted = await extractProcessFlowAI({ pfdText: text });
      } else {
        const rendered = await renderDrawingFile(file, file.name);
        setBusy('Extracting Process Flow from image via AI…');
        extracted = await extractProcessFlowAI({ imageDataUrl: rendered.dataUrl });
      }

      if (extracted.length === 0) {
        onError('No process flow steps were detected in that file.');
      } else {
        onChangeSteps(extracted);
        onToast(`Extracted ${extracted.length} Process Flow operations!`);
      }
    } catch (err: any) {
      onError(err?.message || 'Failed to extract Process Flow');
    } finally {
      setBusy(null);
    }
  }

  async function handleAutoMap() {
    if (steps.length === 0) {
      onError('Load a Process Flow template or upload a PFD first.');
      return;
    }
    if (numberedBalloons.length === 0) {
      onError('Auto-balloon a drawing in Step 1 first.');
      return;
    }
    setBusy(`Mapping ${numberedBalloons.length} balloons to ${steps.length} operations via Vision + PFD AI…`);
    try {
      const imgUrl = getBalloonedImage ? getBalloonedImage() : null;
      const mappings = await mapBalloonsToOpsAI(partName, steps, numberedBalloons, imgUrl);
      onBulkAssignOps(mappings);
      onToast(`Mapped ${mappings.length} balloons using Drawing Vision + PFD & updated Control Plan!`);
    } catch (err: any) {
      onError(err?.message || 'Failed to map balloons');
    } finally {
      setBusy(null);
    }
  }

  function addStep() {
    const nextStep = steps.length > 0 ? Math.max(...steps.map((s) => s.step)) + 10 : 10;
    onChangeSteps([
      ...steps,
      {
        id: crypto.randomUUID(),
        step: nextStep,
        symbol: 'manufacture_inspect',
        operation: 'New Operation',
        machine: 'CNC / HMC',
        productChars: '',
        processChars: 'Spindle Speed, Feed Rate',
        controlMethod: 'First-Piece Setup Inspection Report',
      },
    ]);
  }

  function updateStep(id: string, patch: Partial<ProcessFlowStep>) {
    onChangeSteps(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function deleteStep(id: string) {
    onChangeSteps(steps.filter((s) => s.id !== id));
  }

  return (
    <div className="flex h-full flex-col gap-2.5 p-2.5 md:gap-3 md:p-3">
      {/* Collapsible Top Action Strip */}
      <div
        data-tour="pfd-actions"
        className="shrink-0 rounded-xl border border-slate-200 bg-white shadow-2xs"
      >
        {actionsOpen ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 md:px-4">
            <div className="flex flex-wrap items-center gap-2">
              {extractedPfds.length > 0 && (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5">
                  <FolderOpen className="h-3.5 w-3.5 text-emerald-700" />
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const rel = e.target.value;
                      const found = extractedPfds.find((x) => x.relPath === rel);
                      if (found) loadExtractedPfd(found.relPath, found.workbook);
                      e.target.value = '';
                    }}
                    className="max-w-52 bg-transparent text-xs font-semibold text-emerald-900 focus:outline-none sm:max-w-60"
                  >
                    <option value="">Load PFD from Extracted PPAPs ({extractedPfds.length})…</option>
                    {extractedPfds.map((f) => (
                      <option key={f.relPath} value={f.relPath}>
                        {f.workbook}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                <Layers className="h-3.5 w-3.5 text-blue-600" />
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyTemplate(e.target.value);
                    e.target.value = '';
                  }}
                  className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none"
                >
                  <option value="">Standard Templates ({templates.length})…</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.template_name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5" />
                Upload PFD
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.xlsx,.csv,.txt"
                  onChange={handleUploadPfd}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={addStep}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Step
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {numberedBalloons.length > 0 && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    mappedCount === numberedBalloons.length
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {mappedCount === numberedBalloons.length ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  {mappedCount} / {numberedBalloons.length} Mapped
                </span>
              )}

              <button
                type="button"
                disabled={steps.length === 0}
                onClick={onExportPfd}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export PFD
              </button>

              <button
                type="button"
                data-tour="pfd-automap"
                disabled={Boolean(busy) || steps.length === 0 || numberedBalloons.length === 0}
                onClick={handleAutoMap}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {busy || 'Auto-Map AI'}
              </button>

              <button
                type="button"
                onClick={() => setActionsOpen(false)}
                aria-expanded={true}
                title="Collapse PFD actions"
                className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5">
            <button
              type="button"
              onClick={() => setActionsOpen(true)}
              aria-expanded={false}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
              <span>PFD Actions</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            </button>

            <div className="flex items-center gap-1.5">
              {numberedBalloons.length > 0 && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    mappedCount === numberedBalloons.length
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {mappedCount}/{numberedBalloons.length}
                </span>
              )}
              <button
                type="button"
                disabled={Boolean(busy) || steps.length === 0 || numberedBalloons.length === 0}
                onClick={handleAutoMap}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                Auto-Map
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mobile / Tablet Pane Switcher */}
      <div className="flex shrink-0 items-center rounded-xl border border-slate-200 bg-white p-1 shadow-2xs lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('ops')}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
            mobilePane === 'ops' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600'
          }`}
        >
          Operations ({steps.length})
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('mapping')}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
            mobilePane === 'mapping' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600'
          }`}
        >
          Balloon Mapping ({mappedCount}/{numberedBalloons.length})
        </button>
      </div>

      {/* Main 2-Column Split: Process Flow Steps (Left) & Balloon Mapping (Right) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:grid lg:grid-cols-12">
        {/* Left: Process Flow Operations */}
        <section
          className={`min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-7 lg:flex ${
            mobilePane === 'ops' ? 'flex' : 'hidden'
          }`}
        >
          <div className="border-b border-slate-200 px-4 py-2.5">
            <h2 className="text-sm font-bold text-slate-800">
              Process Flow Diagram <span className="font-normal text-slate-500">({steps.length} operations)</span>
            </h2>
            <p className="text-xs text-slate-500">
              Define your manufacturing route — feeds directly into PFMEA and Control Plan.
            </p>
          </div>

          <div className="flex-1 space-y-2 overflow-auto p-3">
            {steps.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-200 text-center">
                <p className="text-sm font-semibold text-slate-700">No Process Flow Loaded Yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Pick one of your <strong>WM Industries PFD Templates</strong> above or upload a Process Flow file.
                </p>
              </div>
            ) : (
              steps.map((s) => {
                const sym = SYMBOL_LABELS[s.symbol] || SYMBOL_LABELS.manufacture_inspect;
                const assignedCount = numberedBalloons.filter(
                  (b) => String(b.operationNo) === String(s.step)
                ).length;

                return (
                  <div
                    key={s.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 transition hover:border-blue-300"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                        Op {s.step}
                      </span>
                      <select
                        value={s.symbol}
                        onChange={(e) => updateStep(s.id, { symbol: e.target.value as PfdSymbol })}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold focus:outline-none ${sym.color}`}
                      >
                        {Object.entries(SYMBOL_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <input
                        value={s.operation}
                        onChange={(e) => updateStep(s.id, { operation: e.target.value })}
                        placeholder="Operation Description"
                        className="min-w-44 flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-900"
                      />
                      <input
                        value={s.machine}
                        onChange={(e) => updateStep(s.id, { machine: e.target.value })}
                        placeholder="Machine / Station"
                        className="w-44 rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                      />
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                        {assignedCount} dims
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteStep(s.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Remove step"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
                      <label className="block">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">
                          Product Characteristics
                        </span>
                        <input
                          value={s.productChars}
                          onChange={(e) => updateStep(s.id, { productChars: e.target.value })}
                          className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">
                          Process Characteristics
                        </span>
                        <input
                          value={s.processChars}
                          onChange={(e) => updateStep(s.id, { processChars: e.target.value })}
                          className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">
                          Control Method
                        </span>
                        <input
                          value={s.controlMethod}
                          onChange={(e) => updateStep(s.id, { controlMethod: e.target.value })}
                          className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                        />
                      </label>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Balloon-to-Operation Mapping */}
        <section
          className={`min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-5 lg:flex ${
            mobilePane === 'mapping' ? 'flex' : 'hidden'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Balloon → Operation Mapping</h2>
              <p className="text-xs text-slate-500">
                Every ballooned dimension links to the operation that produces it.
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={filterUnmapped}
                onChange={(e) => setFilterUnmapped(e.target.checked)}
                className="rounded border-slate-300"
              />
              Unmapped only
            </label>
          </div>

          <div className="flex-1 overflow-auto p-2">
            {numberedBalloons.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center p-4 text-center">
                <p className="text-sm font-semibold text-slate-700">No Numbered Balloons Yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Go to <strong>Step 1: Drawing &amp; Balloons</strong> and run Auto-Balloon AI first.
                </p>
              </div>
            ) : (
              <table className="w-full border-separate border-spacing-0 text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-[11px] font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="border-b border-slate-200 px-2 py-2 text-center">#</th>
                    <th className="border-b border-slate-200 px-2 py-2">Characteristic &amp; Spec</th>
                    <th className="border-b border-slate-200 px-2 py-2">Assigned Operation</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleBalloons.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="border-b border-slate-100 px-2 py-2 text-center font-bold text-blue-700">
                        {b.balloonNo}
                      </td>
                      <td className="border-b border-slate-100 px-2 py-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                          <span>{b.parameter}</span>
                          {b.ctq && (
                            <span className="rounded bg-rose-100 px-1 py-0.5 text-[10px] font-bold text-rose-700">
                              {b.ctq}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{b.specification}</div>
                      </td>
                      <td className="border-b border-slate-100 px-2 py-2">
                        <div className="flex items-center gap-1">
                          <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                          <select
                            value={b.operationNo || ''}
                            onChange={(e) => {
                              const stepVal = e.target.value;
                              const found = steps.find((st) => String(st.step) === stepVal);
                              onAssignBalloonOp(b.id, stepVal, found?.operation || '');
                            }}
                            className={`w-full rounded border px-2 py-1 text-xs focus:outline-none ${
                              b.operationNo
                                ? 'border-emerald-200 bg-emerald-50/50 font-medium text-slate-800'
                                : 'border-amber-300 bg-amber-50/60 text-amber-900'
                            }`}
                          >
                            <option value="">— Unassigned —</option>
                            {steps.map((st) => (
                              <option key={st.id} value={String(st.step)}>
                                Op {st.step} — {st.operation}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
