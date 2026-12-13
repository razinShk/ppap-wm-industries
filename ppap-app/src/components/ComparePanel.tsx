import React, { useEffect, useState } from 'react';
import { GitCompare, FolderOpen, Upload, Loader2, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import type { BalloonItem, DrawingHeader, ProcessFlowStep } from '../types';
import { parseManualPpapWorkbook, type ParsedManualPpap } from '../lib/excelParser';

interface Props {
  header: DrawingHeader;
  balloons: BalloonItem[];
  processSteps: ProcessFlowStep[];
}

export const ComparePanel: React.FC<Props> = ({ header, balloons, processSteps }) => {
  const [manualFiles, setManualFiles] = useState<string[]>([]);
  const [selectedManual, setSelectedManual] = useState('');
  const [manualPpap, setManualPpap] = useState<ParsedManualPpap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subView, setSubView] = useState<'dimensional' | 'pfd'>('dimensional');

  useEffect(() => {
    fetch('/api/manual-ppaps')
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((d) => setManualFiles(d.files || []))
      .catch(() => {});
  }, []);

  async function loadManualByName(fileName: string) {
    setSelectedManual(fileName);
    if (!fileName) {
      setManualPpap(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/manual-ppaps?file=${encodeURIComponent(fileName)}`);
      if (!res.ok) throw new Error(`Failed to load ${fileName}`);
      const buf = await res.arrayBuffer();
      const parsed = await parseManualPpapWorkbook(buf, fileName);
      setManualPpap(parsed);
    } catch (err: any) {
      setError(err?.message || 'Could not parse manual PPAP Excel');
    } finally {
      setLoading(false);
    }
  }

  async function handleUploadManual(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setSelectedManual('');
    setLoading(true);
    setError(null);
    try {
      const parsed = await parseManualPpapWorkbook(await file.arrayBuffer(), file.name);
      setManualPpap(parsed);
    } catch (err: any) {
      setError(err?.message || 'Failed to parse uploaded Excel');
    } finally {
      setLoading(false);
    }
  }

  const genNum = balloons.filter((b) => !b.isVisual);
  const manNum = (manualPpap?.dimensions || []).filter((d) => /^\d+$/.test(d.balloonNo));
  const genCtqs = genNum.filter((b) => Boolean(b.ctq)).length;
  const manCtqs = manNum.filter((d) => Boolean(d.ctq)).length;
  const maxRows = Math.max(genNum.length, manNum.length);

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Top Picker Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <FolderOpen className="h-3.5 w-3.5 text-emerald-600" />
            <select
              value={selectedManual}
              onChange={(e) => loadManualByName(e.target.value)}
              className="max-w-72 bg-transparent text-xs font-semibold text-slate-700 focus:outline-none"
            >
              <option value="">Select Manual Reference PPAP ({manualFiles.length})…</option>
              {manualFiles.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" />
            Upload Reference (.xlsx)
            <input type="file" accept=".xlsx" onChange={handleUploadManual} className="hidden" />
          </label>

          {loading && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Parsing reference workbook…
            </span>
          )}
          {error && <span className="text-xs font-semibold text-rose-600">{error}</span>}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('dimensional')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subView === 'dimensional'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Dimensional Result ({genNum.length} vs {manNum.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('pfd')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subView === 'pfd'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Process Flow ({processSteps.length} vs {manualPpap?.processSteps.length || 0})
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase text-slate-400">Generated Part</div>
          <div className="mt-0.5 truncate text-sm font-bold text-slate-900">
            {header.partNo || 'No Part Loaded'}
          </div>
          <div className="truncate text-xs text-slate-500">{header.partName || '—'}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase text-slate-400">Manual Reference</div>
          <div className="mt-0.5 truncate text-sm font-bold text-emerald-700">
            {manualPpap ? manualPpap.partNo || manualPpap.fileName : 'None Selected'}
          </div>
          <div className="truncate text-xs text-slate-500">
            {manualPpap ? `${manualPpap.sheets.length} sheets · ${manualPpap.partName}` : 'Pick a manual PPAP above'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase text-slate-400">Balloons (Gen vs Manual)</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-lg font-black text-blue-700">{genNum.length}</span>
            <span className="text-xs text-slate-400">vs</span>
            <span className="text-lg font-black text-emerald-700">{manNum.length}</span>
          </div>
          <div className="text-xs text-slate-500">
            CTQs: <strong>{genCtqs}</strong> vs <strong>{manCtqs}</strong>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="text-[11px] font-semibold uppercase text-slate-400">Process Flow Ops</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-lg font-black text-blue-700">{processSteps.length}</span>
            <span className="text-xs text-slate-400">vs</span>
            <span className="text-lg font-black text-emerald-700">
              {manualPpap?.processSteps.length || 0}
            </span>
          </div>
          <div className="text-xs text-slate-500">
            Mapped balloons: <strong>{genNum.filter((b) => b.operationNo).length}/{genNum.length}</strong>
          </div>
        </div>
      </div>

      {/* Main Comparison Table */}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        {!manualPpap ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <GitCompare className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-bold text-slate-700">
              Select a Manual PPAP Workbook Above to Compare Side-by-Side
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Compare your current AI-generated balloons, specifications, measuring methods, CTQs, and Process Flow directly against any of your 10 manually created PPAP files.
            </p>
          </div>
        ) : subView === 'dimensional' ? (
          <table className="w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="border-b border-r border-slate-200 px-2 py-2 text-center">#</th>
                <th colSpan={4} className="border-b border-r border-slate-300 bg-blue-50 px-3 py-2 text-blue-800">
                  Generated Output ({header.partNo || 'Current'}) — {genNum.length} Balloons
                </th>
                <th colSpan={4} className="border-b border-slate-200 bg-emerald-50 px-3 py-2 text-emerald-800">
                  Manual Reference ({manualPpap.fileName}) — {manNum.length} Balloons
                </th>
              </tr>
              <tr className="bg-slate-50 text-[10px] text-slate-500">
                <th className="border-b border-r border-slate-200 px-2 py-1 text-center">No</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Parameter</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Spec (Min / Max)</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Measuring Method</th>
                <th className="border-b border-r border-slate-300 px-2 py-1 text-center">CTQ</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Parameter</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Spec (Min / Max)</th>
                <th className="border-b border-r border-slate-200 px-2 py-1">Measuring Method</th>
                <th className="border-b border-slate-200 px-2 py-1 text-center">CTQ</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: maxRows }).map((_, idx) => {
                const g = genNum[idx];
                const m = manNum[idx];
                return (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="border-b border-r border-slate-200 bg-slate-50 px-2 py-2 text-center font-bold text-slate-600">
                      {idx + 1}
                    </td>
                    {/* Generated */}
                    <td className="border-b border-r border-slate-100 px-2 py-2 font-medium text-slate-800">
                      {g ? g.parameter : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="border-b border-r border-slate-100 px-2 py-2 font-mono text-[11px] text-slate-700">
                      {g ? (
                        <div>
                          <div className="font-semibold">{g.specification}</div>
                          {(g.minVal !== '-' || g.maxVal !== '-') && (
                            <div className="text-[10px] text-slate-400">
                              {g.minVal} / {g.maxVal}
                            </div>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border-b border-r border-slate-100 px-2 py-2 text-slate-600">
                      {g ? (
                        <div>
                          <div>{g.measuringMethod}</div>
                          <div className="text-[10px] text-slate-400">{g.leastCount}</div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border-b border-r border-slate-300 px-2 py-2 text-center font-bold text-rose-700">
                      {g?.ctq || ''}
                    </td>

                    {/* Manual */}
                    <td className="border-b border-r border-slate-100 px-2 py-2 font-medium text-slate-800">
                      {m ? m.parameter : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="border-b border-r border-slate-100 px-2 py-2 font-mono text-[11px] text-slate-700">
                      {m ? (
                        <div>
                          <div className="font-semibold">{m.specification}</div>
                          {(m.minVal || m.maxVal) && (m.minVal !== '-' || m.maxVal !== '-') && (
                            <div className="text-[10px] text-slate-400">
                              {m.minVal} / {m.maxVal}
                            </div>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border-b border-r border-slate-100 px-2 py-2 text-slate-600">
                      {m ? (
                        <div>
                          <div>{m.measuringMethod}</div>
                          <div className="text-[10px] text-slate-400">{m.leastCount}</div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border-b border-slate-100 px-2 py-2 text-center font-bold text-rose-700">
                      {m?.ctq || ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-blue-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Generated Process Flow ({processSteps.length} Ops)
              </h3>
              <div className="space-y-2">
                {processSteps.length === 0 ? (
                  <p className="text-xs text-slate-400">No Process Flow loaded in Step 2 yet.</p>
                ) : (
                  processSteps.map((s) => (
                    <div key={s.id} className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5 text-xs">
                      <div className="font-bold text-slate-800">
                        Op {s.step} — {s.operation}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-600">
                        <strong>Product:</strong> {s.productChars || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        <strong>Control:</strong> {s.controlMethod || '—'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase text-emerald-700">
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Manual Reference Process Flow ({manualPpap.processSteps.length} Ops)
              </h3>
              <div className="space-y-2">
                {manualPpap.processSteps.map((s) => (
                  <div key={s.id} className="rounded-lg border border-emerald-100 bg-emerald-50/40 p-2.5 text-xs">
                    <div className="font-bold text-slate-800">
                      Op {s.step} — {s.operation}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      <strong>Product:</strong> {s.productChars || '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      <strong>Control:</strong> {s.controlMethod || '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
