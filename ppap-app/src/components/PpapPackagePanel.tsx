import React, { useState } from 'react';
import {
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Package,
  FileCheck2,
  BarChart3,
  RefreshCw,
  ClipboardPaste,
  Trash2,
} from 'lucide-react';
import type {
  BalloonItem,
  ControlPlanRow,
  DrawingHeader,
  InstrumentItem,
  MsaStudyConfig,
  PackagingConfig,
  PfmeaRow,
  PlantSettings,
  PpapIndexItem,
  ProcessFlowStep,
  PswConfig,
  SpcConfig,
} from '../types';
import { computeSpcStats, computeMsaStats } from '../lib/ppapGenerators';

interface Props {
  header: DrawingHeader;
  balloons: BalloonItem[];
  processSteps: ProcessFlowStep[];
  pfmeaRows: PfmeaRow[];
  controlPlanRows: ControlPlanRow[];
  instruments: InstrumentItem[];
  plantSettings: PlantSettings | null;
  indexItems: PpapIndexItem[];
  psw: PswConfig;
  packaging: PackagingConfig;
  spc: SpcConfig;
  msaStudies: MsaStudyConfig[];
  onChangeBalloons: (items: BalloonItem[]) => void;
  onChangeIndex: (items: PpapIndexItem[]) => void;
  onChangePsw: (psw: PswConfig) => void;
  onChangePackaging: (pkg: PackagingConfig) => void;
  onChangeSpc: (spc: SpcConfig) => void;
  onChangeMsa: (studies: MsaStudyConfig[]) => void;
  onAutoFillAll: () => void;
  onExportCompletePpap: () => void;
  onToast?: (msg: string) => void;
}

export const PpapPackagePanel: React.FC<Props> = ({
  header,
  balloons,
  processSteps,
  pfmeaRows,
  controlPlanRows,
  instruments,
  plantSettings,
  indexItems,
  psw,
  packaging,
  spc,
  msaStudies,
  onChangeBalloons,
  onChangeIndex,
  onChangePsw,
  onChangePackaging,
  onChangeSpc,
  onChangeMsa,
  onAutoFillAll,
  onExportCompletePpap,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'psw' | 'packaging' | 'dim_obs' | 'spc_msa'>('psw');
  const [spcRawText, setSpcRawText] = useState(spc.readings.join(', '));
  const [dimObsRaw, setDimObsRaw] = useState('');
  const [msaRawMap, setMsaRawMap] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    msaStudies.forEach((m) => {
      if (m.readings && m.readings.length > 0) {
        init[m.id] = m.readings.join(', ');
      }
    });
    return init;
  });

  const numbered = balloons.filter((b) => !b.isVisual);
  const mappedCount = numbered.filter((b) => Boolean(b.operationNo)).length;
  const highRpnNoAction = pfmeaRows.filter(
    (r) => r.sev * r.occ * r.det > 100 && !r.recommendedAction.trim()
  ).length;
  const expiredInstruments = instruments.filter(
    (i) => i.due_date && new Date(i.due_date) < new Date()
  ).length;

  const spcStats = computeSpcStats(
    spc.readings,
    parseFloat(spc.ltl),
    parseFloat(spc.utl)
  );

  function handleSpcReadingsChange(raw: string) {
    setSpcRawText(raw);
    const nums = raw
      .split(/[\s,;]+/)
      .map((s) => parseFloat(s.trim()))
      .filter((n) => Number.isFinite(n))
      .slice(0, 50);
    onChangeSpc({ ...spc, readings: nums });
  }

  function handleMsaReadingsChange(idx: number, raw: string) {
    const study = msaStudies[idx];
    setMsaRawMap((prev) => ({ ...prev, [study.id]: raw }));
    const nums = raw
      .split(/[\s,;]+/)
      .map((s) => parseFloat(s.trim()))
      .filter((n) => Number.isFinite(n))
      .slice(0, 90);
    const next = [...msaStudies];
    next[idx] = { ...study, readings: nums };
    onChangeMsa(next);
  }

  function handleApplyDimObsPaste() {
    const lines = dimObsRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (lines.length === 0) return;

    const next = balloons.map((b) => ({ ...b, obs: [...b.obs] as [string, string, string, string, string] }));
    const byNo = new Map<string, number>();
    next.forEach((b, i) => byNo.set(b.balloonNo.trim().toUpperCase(), i));
    const numberedIndices = next.map((b, i) => (!b.isVisual ? i : -1)).filter((i) => i >= 0);

    let updated = 0;
    let seqIdx = 0;

    for (const line of lines) {
      // Support "BalloonNo | o1, o2, o3, o4, o5" or tab/comma/semicolon separated
      let targetIndex: number | undefined;
      let valuesPart = line;

      if (line.includes('|')) {
        const [left, ...rest] = line.split('|');
        const key = left.trim().replace(/^#/, '').toUpperCase();
        if (byNo.has(key)) {
          targetIndex = byNo.get(key);
          valuesPart = rest.join('|');
        }
      }

      const tokens = valuesPart
        .split(/[\t,;]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      if (targetIndex === undefined && tokens.length >= 6) {
        const firstKey = tokens[0].replace(/^#/, '').toUpperCase();
        if (byNo.has(firstKey)) {
          targetIndex = byNo.get(firstKey);
          tokens.shift();
        }
      }

      if (targetIndex === undefined && seqIdx < numberedIndices.length) {
        targetIndex = numberedIndices[seqIdx++];
      }

      if (targetIndex !== undefined && tokens.length > 0) {
        const obs: [string, string, string, string, string] = [
          tokens[0] ?? '',
          tokens[1] ?? '',
          tokens[2] ?? '',
          tokens[3] ?? '',
          tokens[4] ?? '',
        ];
        next[targetIndex].obs = obs;
        updated++;
      }
    }

    onChangeBalloons(next);
    onToast?.(`Applied 5-piece observations to ${updated} characteristics!`);
  }

  function handleClearAllDimObs() {
    onChangeBalloons(
      balloons.map((b) => ({ ...b, obs: ['', '', '', '', ''] as [string, string, string, string, string] }))
    );
    setDimObsRaw('');
    onToast?.('Cleared all Dimensional Result observations.');
  }

  const filledObsCount = balloons.filter((b) => b.obs.some((o) => o.trim() !== '')).length;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Compliance Audit Strip + Export Complete PPAP CTA */}
      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:col-span-8">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase text-slate-400">Traceability</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
              {numbered.length > 0 && mappedCount === numbered.length ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              )}
              {mappedCount}/{numbered.length} Mapped
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase text-slate-400">PFMEA &amp; CP</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
              {pfmeaRows.length > 0 && controlPlanRows.length > 0 && highRpnNoAction === 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              )}
              {pfmeaRows.length} FMEA · {controlPlanRows.length} CP
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase text-slate-400">Calibration Audit</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
              {expiredInstruments === 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
              )}
              {expiredInstruments > 0 ? `${expiredInstruments} Expired Gages` : 'All Valid'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase text-slate-400">Workbook Scope</div>
            <div className="mt-0.5 text-xs font-bold text-blue-700">
              14 Level-3 Sheets Ready
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 lg:col-span-4">
          <button
            type="button"
            onClick={onAutoFillAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync All Sheets
          </button>
          <button
            type="button"
            onClick={onExportCompletePpap}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Complete Level-3 PPAP (.xlsx)
          </button>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 shadow-2xs">
        <button
          type="button"
          onClick={() => setSubTab('psw')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'psw' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <FileCheck2 className="h-3.5 w-3.5" />
          INDEX &amp; PSW
        </button>
        <button
          type="button"
          onClick={() => setSubTab('packaging')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'packaging' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Package className="h-3.5 w-3.5" />
          Packaging &amp; Qualified Lab
        </button>
        <button
          type="button"
          onClick={() => setSubTab('dim_obs')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'dim_obs' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          Dimensional Obs Paste ({filledObsCount}/{balloons.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('spc_msa')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'spc_msa' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          SPC &amp; MSA Paste (Live Calc)
        </button>
      </div>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        {subTab === 'psw' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* PSW Form */}
            <div className="space-y-3 lg:col-span-6">
              <h3 className="text-sm font-bold text-slate-800">Part Submission Warrant (PSW)</h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block">
                  <span className="font-semibold text-slate-600">Submission Level</span>
                  <select
                    value={psw.submissionLevel}
                    onChange={(e) =>
                      onChangePsw({ ...psw, submissionLevel: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  >
                    <option value={1}>Level 1 (Warrant Only)</option>
                    <option value={2}>Level 2</option>
                    <option value={3}>Level 3 (Full Package — Standard)</option>
                    <option value={4}>Level 4</option>
                    <option value={5}>Level 5</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Reason for Submission</span>
                  <select
                    value={psw.reasonForSubmission}
                    onChange={(e) => onChangePsw({ ...psw, reasonForSubmission: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  >
                    <option>Initial Submission</option>
                    <option>Engineering Change(s)</option>
                    <option>Tooling: Transfer, Replacement, Refurbishment</option>
                    <option>Heat Treatment Process Changed</option>
                    <option>Change in Optional Construction or Material</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Production Process</span>
                  <input
                    value={psw.productionProcess}
                    onChange={(e) => onChangePsw({ ...psw, productionProcess: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Application</span>
                  <input
                    value={psw.application}
                    onChange={(e) => onChangePsw({ ...psw, application: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Checking Aid No.</span>
                  <input
                    value={psw.checkingAidNo}
                    onChange={(e) => onChangePsw({ ...psw, checkingAidNo: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Purchase Order No.</span>
                  <input
                    value={psw.purchaseOrderNo}
                    onChange={(e) => onChangePsw({ ...psw, purchaseOrderNo: e.target.value })}
                    placeholder="Optional"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Production Rate (Qty)</span>
                  <input
                    type="number"
                    value={psw.productionRateQty}
                    onChange={(e) => onChangePsw({ ...psw, productionRateQty: Number(e.target.value) || 0 })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Per Hours</span>
                  <input
                    type="number"
                    value={psw.productionRateHours}
                    onChange={(e) => onChangePsw({ ...psw, productionRateHours: Number(e.target.value) || 8 })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="col-span-2 block">
                  <span className="font-semibold text-slate-600">Explanation / Comments</span>
                  <textarea
                    rows={2}
                    value={psw.comments}
                    onChange={(e) => onChangePsw({ ...psw, comments: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  />
                </label>
              </div>
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                <strong>Auto-Filled on PSW:</strong> Part `{header.partNo}` · Weight `{header.weightKg || '-'} kg` · Signatory `{plantSettings?.approved_by || 'Mr. Vinayak Aute'}` ({plantSettings?.approver_title || 'Plant Head'}) · `{plantSettings?.supplier_address || 'Talwade, Pune'}`
              </div>
            </div>

            {/* INDEX Checklist */}
            <div className="space-y-2 lg:col-span-6">
              <h3 className="text-sm font-bold text-slate-800">PPAP INDEX (Submission Level {psw.submissionLevel})</h3>
              <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-2 py-1.5">Sr</th>
                      <th className="px-2 py-1.5">Requirement</th>
                      <th className="px-2 py-1.5 text-center">L3</th>
                      <th className="px-2 py-1.5">Applicability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {indexItems.map((it, idx) => (
                      <tr key={it.srNo} className="border-t border-slate-100">
                        <td className="px-2 py-1 font-mono font-semibold text-slate-500">{it.srNo}</td>
                        <td className="px-2 py-1 text-slate-800">{it.requirement}</td>
                        <td className="px-2 py-1 text-center font-bold text-slate-600">{it.level3Code}</td>
                        <td className="px-2 py-1">
                          <select
                            value={it.applicable}
                            onChange={(e) => {
                              const next = [...indexItems];
                              next[idx] = { ...it, applicable: e.target.value };
                              onChangeIndex(next);
                            }}
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                              it.applicable === 'NA'
                                ? 'border-slate-200 bg-slate-50 text-slate-500'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            <option value="Applicable">Applicable</option>
                            <option value="Customer Drawing">Customer Drawing</option>
                            <option value="NA">NA</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {subTab === 'packaging' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">Hidromas Packing Standard &amp; Specifications</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['plasticTray', 'Plastic Tray'],
                  ['woodenBox', 'Wooden Box'],
                  ['cartonBox', 'Carton Box'],
                  ['plasticCover', 'Plastic Cover'],
                  ['protectionCap', 'Protection Cap'],
                  ['containerClosed', 'Closed Container with Separator'],
                ].map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean((packaging as any)[key])}
                      onChange={(e) => onChangePackaging({ ...packaging, [key]: e.target.checked })}
                    />
                    <span className="font-medium text-slate-700">{label}</span>
                  </label>
                ))}
              </div>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Minimum No. of Components per Box/Tray</span>
                <input
                  type="number"
                  value={packaging.piecesPerBox}
                  onChange={(e) =>
                    onChangePackaging({ ...packaging, piecesPerBox: Number(e.target.value) || 0 })
                  }
                  className="mt-1 w-32 rounded-lg border border-slate-200 px-3 py-1.5 font-mono"
                />
              </label>
              <div className="space-y-2 text-xs">
                <input
                  value={packaging.rustOilNote}
                  onChange={(e) => onChangePackaging({ ...packaging, rustOilNote: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
                <input
                  value={packaging.threadProtectionNote}
                  onChange={(e) =>
                    onChangePackaging({ ...packaging, threadProtectionNote: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
                <input
                  value={packaging.separatorNote}
                  onChange={(e) => onChangePackaging({ ...packaging, separatorNote: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">Qualified Laboratory Documents</h3>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-xs">
                <div className="font-bold text-slate-900">
                  {plantSettings?.lab_name || 'NEW SANGAMESH INSTRUMENT PVT LTD'}
                </div>
                <div className="mt-1 text-slate-700">
                  {plantSettings?.lab_scope || 'Certificate No-CC-4158 | Issue-24.12.2024 | Valid until 22.12.2028'}
                </div>
                <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  NABL Accredited: {plantSettings?.lab_nabl !== false ? 'YES' : 'NO'}
                </div>
                <p className="mt-3 text-[11px] text-slate-500">
                  Edit laboratory details anytime in <strong>Tab 5: Plant Knowledge Base → Plant &amp; NABL Lab Profile</strong>.
                </p>
              </div>
            </div>
          </div>
        )}

        {subTab === 'dim_obs' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800">
                  Paste 5-Piece Dimensional Observations
                </h3>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {filledObsCount}/{balloons.length} Filled
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Paste from Excel / CMM / QA sheet using <code className="rounded bg-slate-100 px-1">BalloonNo | Obs1, Obs2, Obs3, Obs4, Obs5</code> (or tab/comma-separated). Blank rows stay blank — nothing is ever fabricated.
              </p>
              <textarea
                rows={12}
                value={dimObsRaw}
                onChange={(e) => setDimObsRaw(e.target.value)}
                placeholder={`A1 | OK, OK, OK, OK, OK\nA2 | OK, OK, OK, OK, OK\nA3 | OK, OK, OK, OK, OK\n1 | 58.02, 58.05, 57.98, 58.01, 58.04\n5 | 65.14, 65.15, 65.14, 65.16, 65.15`}
                className="w-full rounded-lg border border-slate-200 p-2.5 font-mono text-[11px] leading-relaxed"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleApplyDimObsPaste}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Apply Pasted Observations
                </button>
                <button
                  type="button"
                  onClick={handleClearAllDimObs}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear All
                </button>
              </div>
            </div>

            <div className="space-y-2 lg:col-span-7">
              <h3 className="text-sm font-bold text-slate-800">Live Dimensional Observations Preview</h3>
              <div className="max-h-[420px] overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-2 py-1.5">No</th>
                      <th className="px-2 py-1.5">Characteristic</th>
                      <th className="px-2 py-1.5">Limits</th>
                      <th className="px-1.5 py-1.5 text-center">Obs 1</th>
                      <th className="px-1.5 py-1.5 text-center">Obs 2</th>
                      <th className="px-1.5 py-1.5 text-center">Obs 3</th>
                      <th className="px-1.5 py-1.5 text-center">Obs 4</th>
                      <th className="px-1.5 py-1.5 text-center">Obs 5</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balloons.map((b) => {
                      const minN = parseFloat(b.minVal);
                      const maxN = parseFloat(b.maxVal);
                      const hasNumLimits = Number.isFinite(minN) && Number.isFinite(maxN);
                      return (
                        <tr key={b.id} className="border-t border-slate-100">
                          <td className="px-2 py-1 font-mono font-bold text-slate-700">{b.balloonNo}</td>
                          <td className="px-2 py-1 text-slate-800">
                            <span className="font-medium">{b.parameter}</span>{' '}
                            <span className="font-mono text-slate-500">{b.specification}</span>
                          </td>
                          <td className="px-2 py-1 font-mono text-[10px] text-slate-500">
                            {b.minVal !== '-' && b.maxVal !== '-' ? `${b.minVal}–${b.maxVal}` : '-'}
                          </td>
                          {b.obs.map((o, oi) => {
                            const valN = parseFloat(o);
                            const outOfSpec =
                              hasNumLimits && Number.isFinite(valN) && (valN < minN || valN > maxN);
                            return (
                              <td
                                key={oi}
                                className={`px-1.5 py-1 text-center font-mono ${
                                  outOfSpec
                                    ? 'bg-rose-50 font-bold text-rose-700'
                                    : o.trim()
                                      ? 'bg-emerald-50/50 text-emerald-900'
                                      : 'text-slate-300'
                                }`}
                              >
                                {o || '—'}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {subTab === 'spc_msa' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* SPC */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">
                Initial Process Study (SPC — 50-Piece Template)
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="col-span-2 block">
                  <span className="font-semibold text-slate-600">Characteristic Studied</span>
                  <input
                    value={spc.characteristic}
                    onChange={(e) => onChangeSpc({ ...spc, characteristic: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Instrument</span>
                  <input
                    value={spc.instrument}
                    onChange={(e) => onChangeSpc({ ...spc, instrument: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">Operation</span>
                  <input
                    value={spc.operation}
                    onChange={(e) => onChangeSpc({ ...spc, operation: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">L.T.L. (Lower Limit)</span>
                  <input
                    value={spc.ltl}
                    onChange={(e) => onChangeSpc({ ...spc, ltl: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1 font-mono"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-slate-600">U.T.L. (Upper Limit)</span>
                  <input
                    value={spc.utl}
                    onChange={(e) => onChangeSpc({ ...spc, utl: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-200 px-2 py-1 font-mono"
                  />
                </label>
              </div>

              <label className="block text-xs">
                <span className="font-semibold text-slate-600">
                  Optional: Paste Actual 50 Readings (comma/space separated — leave blank to export empty template with live Excel formulas)
                </span>
                <textarea
                  rows={3}
                  value={spcRawText}
                  onChange={(e) => handleSpcReadingsChange(e.target.value)}
                  placeholder="Leave blank if not yet measured — never fabricated automatically."
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 font-mono text-[11px]"
                />
              </label>

              {spcStats && (
                <div className="grid grid-cols-4 gap-2 rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 text-center text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">Mean</div>
                    <div className="font-mono font-bold text-slate-800">{spcStats.mean}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Pp</div>
                    <div className="font-mono font-bold text-blue-700">{spcStats.pp}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Ppk</div>
                    <div className="font-mono font-bold text-emerald-700">{spcStats.ppk}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Verdict</div>
                    <div className="font-bold text-emerald-800">{spcStats.verdict}</div>
                  </div>
                </div>
              )}
            </div>

            {/* MSA 1, 2, 3 */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-800">
                MSA 1, 2, 3 (Gage R&amp;R 10×3×3 Ready Templates)
              </h3>
              <p className="text-xs text-slate-500">
                Headers auto-linked from your Instrument Master. Data grids export blank with live Excel formulas (EV, AV, %GRR, ndc) ready for appraiser entry.
              </p>
              <div className="space-y-3">
                {msaStudies.map((m, idx) => {
                  const msaStats = computeMsaStats(
                    m.readings,
                    parseFloat(m.lowerSpec),
                    parseFloat(m.upperSpec)
                  );
                  const rawVal = msaRawMap[m.id] ?? (m.readings?.length ? m.readings.join(', ') : '');
                  return (
                    <div key={m.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-bold text-blue-800">{m.title}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {m.readings?.length || 0}/90 readings
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={m.gaugeName}
                          onChange={(e) => {
                            const next = [...msaStudies];
                            next[idx] = { ...m, gaugeName: e.target.value };
                            onChangeMsa(next);
                          }}
                          placeholder="Gauge Name"
                          className="rounded border border-slate-200 bg-white px-2 py-1"
                        />
                        <input
                          value={m.gaugeNumber}
                          onChange={(e) => {
                            const next = [...msaStudies];
                            next[idx] = { ...m, gaugeNumber: e.target.value };
                            onChangeMsa(next);
                          }}
                          placeholder="Gauge ID"
                          className="rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                        />
                        <input
                          value={m.characteristic}
                          onChange={(e) => {
                            const next = [...msaStudies];
                            next[idx] = { ...m, characteristic: e.target.value };
                            onChangeMsa(next);
                          }}
                          placeholder="Characteristic"
                          className="col-span-2 rounded border border-slate-200 bg-white px-2 py-1"
                        />
                        <input
                          value={m.lowerSpec}
                          onChange={(e) => {
                            const next = [...msaStudies];
                            next[idx] = { ...m, lowerSpec: e.target.value };
                            onChangeMsa(next);
                          }}
                          placeholder="Lower Spec (LTL)"
                          className="rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                        />
                        <input
                          value={m.upperSpec}
                          onChange={(e) => {
                            const next = [...msaStudies];
                            next[idx] = { ...m, upperSpec: e.target.value };
                            onChangeMsa(next);
                          }}
                          placeholder="Upper Spec (UTL)"
                          className="rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                        />
                      </div>

                      <label className="mt-2 block">
                        <span className="text-[10px] font-semibold text-slate-500">
                          Optional: Paste 90 Readings (App A T1–T3, App B T1–T3, App C T1–T3 × 10 parts)
                        </span>
                        <textarea
                          rows={2}
                          value={rawVal}
                          onChange={(e) => handleMsaReadingsChange(idx, e.target.value)}
                          placeholder="Leave blank to export empty template with live Excel formulas"
                          className="mt-1 w-full rounded border border-slate-200 bg-white p-1.5 font-mono text-[10px]"
                        />
                      </label>

                      {msaStats && (
                        <div className="mt-2 grid grid-cols-4 gap-1.5 rounded border border-emerald-200 bg-emerald-50/60 p-2 text-center text-[11px]">
                          <div>
                            <div className="text-[9px] text-slate-500">GRR</div>
                            <div className="font-mono font-bold text-slate-800">{msaStats.grr}</div>
                          </div>
                          <div>
                            <div className="text-[9px] text-slate-500">%GRR</div>
                            <div className="font-mono font-bold text-blue-700">{msaStats.pctGrr}%</div>
                          </div>
                          <div>
                            <div className="text-[9px] text-slate-500">ndc</div>
                            <div className="font-mono font-bold text-slate-800">{msaStats.ndc}</div>
                          </div>
                          <div>
                            <div className="text-[9px] text-slate-500">Status</div>
                            <div className="font-bold text-emerald-800">{msaStats.verdict.split(' ')[0]}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
