import React, { useState } from 'react';
import {
  Sparkles,
  Zap,
  Plus,
  Trash2,
  Loader2,
  ShieldAlert,
  ClipboardList,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  BalloonItem,
  ControlPlanRow,
  DrawingHeader,
  FmeaLibraryItem,
  InstrumentItem,
  PfmeaRow,
  PlantSettings,
  ProcessFlowStep,
  ToolingLibraryItem,
} from '../types';
import {
  generateControlPlanFromKnowledgeBase,
  generatePfmeaFromKnowledgeBase,
} from '../lib/ppapGenerators';

interface Props {
  header: DrawingHeader;
  partName: string;
  material: string;
  steps: ProcessFlowStep[];
  balloons: BalloonItem[];
  instruments?: InstrumentItem[];
  plantSettings?: PlantSettings | null;
  fmeaLibrary: FmeaLibraryItem[];
  toolingLibrary: ToolingLibraryItem[];
  pfmeaRows: PfmeaRow[];
  controlPlanRows: ControlPlanRow[];
  aiBusy: boolean;
  onChangePfmea: (rows: PfmeaRow[]) => void;
  onChangeControlPlan: (rows: ControlPlanRow[]) => void;
  onRunAiPfmea: () => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

export const PfmeaControlPlanPanel: React.FC<Props> = ({
  header,
  steps,
  balloons,
  instruments = [],
  plantSettings = null,
  fmeaLibrary,
  toolingLibrary,
  pfmeaRows,
  controlPlanRows,
  aiBusy,
  onChangePfmea,
  onChangeControlPlan,
  onRunAiPfmea,
  onToast,
  onError,
}) => {
  const [subTab, setSubTab] = useState<'pfmea' | 'cp'>('pfmea');
  const [actionsOpen, setActionsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  const highRpnCount = pfmeaRows.filter((r) => r.sev * r.occ * r.det > 100).length;
  const numberedBalloons = balloons.filter((b) => !b.isVisual);
  const unmappedBalloonCount = numberedBalloons.filter((b) => !b.operationNo).length;

  // Check for Control Plan gauges that do not have a matching instrument in Checking Aids / Knowledge Base
  const missingGauges = React.useMemo(() => {
    if (instruments.length === 0 || controlPlanRows.length === 0) return [] as string[];
    const instNames = instruments.map((i) => `${i.instrument_name} ${i.range_spec}`.toLowerCase());
    const missing = new Set<string>();
    const nonGaugeRe = /visual|mtc|storage|tag|pdir|instruments?\s*&?\s*gauges?|report|lab|etch|as per/i;
    for (const row of controlPlanRows) {
      const tech = (row.evaluationTechnique || '').trim();
      if (!tech || nonGaugeRe.test(tech)) continue;
      const tLow = tech.toLowerCase();
      const keywords = [
        ['vernier', 'vernier'],
        ['bore', 'bore'],
        ['height', 'height'],
        ['micrometer', 'micrometer'],
        ['thread', 'thread'],
        ['tpg', 'thread'],
        ['roughness', 'roughness'],
        ['radius', 'radius'],
        ['depth', 'depth'],
        ['cmm', 'cmm'],
        ['dial', 'dial'],
        ['angle', 'angle'],
        ['optical', 'optical'],
        ['pin gauge', 'pin'],
        ['hardness', 'hardness'],
      ];
      const matchedKw = keywords.find(([k]) => tLow.includes(k));
      if (matchedKw) {
        const hasInst = instNames.some((n) => n.includes(matchedKw[1]));
        if (!hasInst) missing.add(tech);
      }
    }
    return Array.from(missing);
  }, [controlPlanRows, instruments]);

  function handleInstantGenerate() {
    if (steps.length === 0) {
      onError('Load or create a Process Flow in Step 2 first.');
      return;
    }
    const nextPfmea = generatePfmeaFromKnowledgeBase(steps, balloons, fmeaLibrary);
    const nextCp = generateControlPlanFromKnowledgeBase(steps, balloons, toolingLibrary, header, plantSettings);
    onChangePfmea(nextPfmea);
    onChangeControlPlan(nextCp);
    onToast(`Generated ${nextPfmea.length} PFMEA rows & ${nextCp.length} Control Plan rows ($0 instant)!`);
  }

  function handleRebuildControlPlanOnly() {
    if (steps.length === 0) {
      onError('Load or create a Process Flow in Step 2 first.');
      return;
    }
    const nextCp = generateControlPlanFromKnowledgeBase(steps, balloons, toolingLibrary, header, plantSettings);
    onChangeControlPlan(nextCp);
    onToast(`Rebuilt ${nextCp.length} Control Plan rows from active PFD & mapped balloons!`);
  }

  function addPfmeaRow() {
    onChangePfmea([
      ...pfmeaRows,
      {
        id: crypto.randomUUID(),
        opNo: '20',
        processStep: '20 / Machining',
        failureMode: 'Dimensional deviation out of tolerance',
        effectNext: 'Rework or clamping issue at next stage',
        effectCustomer: 'Assembly fitment rejection',
        effectEndUser: 'Premature wear in service',
        cc: '',
        sev: 7,
        causeMan: 'Tool offset error',
        causeMachine: 'Insert wear or chuck runout',
        causeMethod: 'Missed in-process check',
        occ: 2,
        preventionControl: 'Approved CNC program & tool change schedule',
        detectionControl: 'First-piece & hourly inspection',
        det: 3,
        recommendedAction: 'Rework If Possible',
        responsibility: 'PRD/QA',
      },
    ]);
  }

  function addOp10ForgingRow() {
    const op10Step = steps.find((s) => s.step === 10) || steps[0];
    const opNo = String(op10Step?.step ?? 10);
    const processDesc = op10Step?.operation || 'Incoming Inward Inspection';
    const machineStation = op10Step?.machine || 'Receiving stock / Inward area';
    const newRow: ControlPlanRow = {
      id: crypto.randomUUID(),
      opNo,
      processDesc,
      machineStation,
      balloonNo: '-',
      productChar: 'Raw Forging Dim',
      specTolerance: 'e.g. 263.5 +2.0/-0.5',
      specialChar: '',
      toolingInsert: 'NA',
      cuttingSpeedRpm: 'N/A',
      feedMmRev: 'N/A',
      insertChangeFreq: 'N/A',
      evaluationTechnique: 'Vernier Caliper',
      sampleSize: 'As per SP',
      responsibility: 'Quality Inspector',
      controlMethod: 'Work Instruction of Inward Inspection / Inward Inspection Report',
      reactionPlan: 'Hold lot, inform QA Head, and issue Supplier NC Log',
    };
    // Insert right before Op 10 MTC Verification row if present, else at top
    const mtcIdx = controlPlanRows.findIndex(
      (r) => r.opNo === opNo && /mtc|burr/i.test(r.productChar)
    );
    if (mtcIdx >= 0) {
      const next = [...controlPlanRows];
      next.splice(mtcIdx, 0, newRow);
      onChangeControlPlan(next);
    } else {
      onChangeControlPlan([newRow, ...controlPlanRows]);
    }
    setSubTab('cp');
  }

  function addCpRow() {
    onChangeControlPlan([
      ...controlPlanRows,
      {
        id: crypto.randomUUID(),
        opNo: '20',
        processDesc: 'Machining',
        machineStation: 'CNC Turning',
        balloonNo: '-',
        productChar: 'Dimension',
        specTolerance: '',
        specialChar: '',
        toolingInsert: 'Standard Tooling',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Vernier Caliper',
        sampleSize: 'First piece',
        responsibility: 'Quality Inspector',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Halt setup, adjust parameters, re-approve',
      },
    ]);
  }

  return (
    <div className="flex h-full flex-col gap-2.5 p-2.5 md:gap-3 md:p-3">
      {/* Top Toolbar */}
      <div className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs md:px-4 md:py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('pfmea')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'pfmea'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              PFMEA ({pfmeaRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('cp')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'cp'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Control Plan ({controlPlanRows.length})
            </button>

            {highRpnCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-800">
                <AlertTriangle className="h-3.5 w-3.5" />
                {highRpnCount} item(s) RPN &gt; 100
              </span>
            )}
            {unmappedBalloonCount > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800"
                title="Unmapped balloons in Step 2 will not appear in the Control Plan until assigned to an operation"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {unmappedBalloonCount} Unmapped
              </span>
            )}
            {subTab === 'cp' && missingGauges.length > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200"
                title={`Add these instruments in Tab 5 (Knowledge Base) or update Evaluation Technique so Checking Aids (WMI/CA/01) matches Control Plan: ${missingGauges.join(', ')}`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {missingGauges.length} Gauge(s) Missing
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setActionsOpen((o) => !o)}
            aria-expanded={actionsOpen}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
            <span>{actionsOpen ? 'Hide Actions' : 'Actions'}</span>
            {actionsOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            )}
          </button>
        </div>

        {actionsOpen && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
            {subTab === 'cp' && (
              <button
                type="button"
                onClick={addOp10ForgingRow}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                title="Insert a raw forging stock dimension row into Op 10 (Incoming Inward Inspection)"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Forging Dim (Op 10)
              </button>
            )}
            <button
              type="button"
              onClick={handleRebuildControlPlanOnly}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
              title="Refresh Control Plan from current PFD + Mapped Balloons without overwriting your AI PFMEA"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Rebuild Control Plan ($0)
            </button>
            <button
              type="button"
              onClick={subTab === 'pfmea' ? addPfmeaRow : addCpRow}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Row
            </button>
            <button
              type="button"
              data-tour="pfmea-generate"
              onClick={handleInstantGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
              title="Cascade PFMEA & Control Plan instantly from your WM Industries Knowledge Base ($0)"
            >
              <Zap className="h-3.5 w-3.5" />
              Auto-Generate PFMEA &amp; CP (Instant)
            </button>
            <button
              type="button"
              disabled={aiBusy}
              onClick={onRunAiPfmea}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
              title="Tailor part-specific failure modes & 4M causes"
            >
              {aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {aiBusy ? 'Generating PFMEA…' : 'Tailor PFMEA'}
            </button>
          </div>
        )}
      </div>

      {/* Main Editable Grid */}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        {subTab === 'pfmea' ? (
          pfmeaRows.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <ShieldAlert className="h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-bold text-slate-700">No PFMEA Generated Yet</p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Click <strong>Auto-Generate PFMEA &amp; CP (Instant)</strong> above to cascade from your Process Flow, Mapped Balloons, and WM Industries Knowledge Base.
              </p>
            </div>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="min-w-36 border-b border-r border-slate-200 px-2 py-2">Op / Process Step</th>
                  <th className="min-w-48 border-b border-r border-slate-200 px-2 py-2">Potential Failure Mode</th>
                  <th className="min-w-52 border-b border-r border-slate-200 px-2 py-2">Effects (Next / Cust / End User)</th>
                  <th className="w-12 border-b border-r border-slate-200 px-1 py-2 text-center">CC</th>
                  <th className="w-12 border-b border-r border-slate-200 px-1 py-2 text-center">SEV</th>
                  <th className="min-w-52 border-b border-r border-slate-200 px-2 py-2">Causes (Man / Machine / Method)</th>
                  <th className="w-12 border-b border-r border-slate-200 px-1 py-2 text-center">OCC</th>
                  <th className="min-w-48 border-b border-r border-slate-200 px-2 py-2">Prevention &amp; Detection Controls</th>
                  <th className="w-12 border-b border-r border-slate-200 px-1 py-2 text-center">DET</th>
                  <th className="w-14 border-b border-r border-slate-200 px-2 py-2 text-center">RPN</th>
                  <th className="min-w-36 border-b border-r border-slate-200 px-2 py-2">Action / Resp</th>
                  <th className="w-10 border-b border-slate-200 px-1 py-2 text-center">Del</th>
                </tr>
              </thead>
              <tbody>
                {pfmeaRows.map((row) => {
                  const rpn = row.sev * row.occ * row.det;
                  const update = (patch: Partial<PfmeaRow>) =>
                    onChangePfmea(pfmeaRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)));
                  return (
                    <tr key={row.id} className={rpn > 100 ? 'bg-rose-50/40' : 'hover:bg-slate-50'}>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top">
                        <input
                          value={row.processStep}
                          onChange={(e) => update({ processStep: e.target.value })}
                          className="w-full rounded bg-transparent px-1 py-0.5 font-semibold text-slate-800 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top">
                        <textarea
                          rows={3}
                          value={row.failureMode}
                          onChange={(e) => update({ failureMode: e.target.value })}
                          className="w-full resize-none rounded bg-transparent px-1 py-0.5 text-slate-800 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top space-y-1 text-[11px]">
                        <input
                          value={row.effectNext}
                          onChange={(e) => update({ effectNext: e.target.value })}
                          placeholder="Next Op Effect"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.effectCustomer}
                          onChange={(e) => update({ effectCustomer: e.target.value })}
                          placeholder="Customer Effect"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.effectEndUser}
                          onChange={(e) => update({ effectEndUser: e.target.value })}
                          placeholder="End User Effect"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1 text-center align-top">
                        <input
                          value={row.cc}
                          onChange={(e) => update({ cc: e.target.value })}
                          className="w-9 rounded bg-transparent px-1 py-0.5 text-center font-bold text-rose-700"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1 text-center align-top">
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={row.sev}
                          onChange={(e) => update({ sev: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
                          className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center font-mono"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top space-y-1 text-[11px]">
                        <input
                          value={row.causeMan}
                          onChange={(e) => update({ causeMan: e.target.value })}
                          placeholder="Man"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.causeMachine}
                          onChange={(e) => update({ causeMachine: e.target.value })}
                          placeholder="Machine"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.causeMethod}
                          onChange={(e) => update({ causeMethod: e.target.value })}
                          placeholder="Method"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1 text-center align-top">
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={row.occ}
                          onChange={(e) => update({ occ: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
                          className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center font-mono"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top space-y-1 text-[11px]">
                        <input
                          value={row.preventionControl}
                          onChange={(e) => update({ preventionControl: e.target.value })}
                          placeholder="Prevention"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.detectionControl}
                          onChange={(e) => update({ detectionControl: e.target.value })}
                          placeholder="Detection"
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1 text-center align-top">
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={row.det}
                          onChange={(e) => update({ det: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
                          className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center font-mono"
                        />
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 text-center align-top">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
                            rpn > 100
                              ? 'bg-rose-100 text-rose-800'
                              : rpn >= 50
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {rpn}
                        </span>
                      </td>
                      <td className="border-b border-r border-slate-200 p-1.5 align-top space-y-1 text-[11px]">
                        <input
                          value={row.recommendedAction}
                          onChange={(e) => update({ recommendedAction: e.target.value })}
                          className="w-full rounded border border-slate-100 px-1 py-0.5"
                        />
                        <input
                          value={row.responsibility}
                          onChange={(e) => update({ responsibility: e.target.value })}
                          className="w-full rounded border border-slate-100 px-1 py-0.5 font-semibold text-slate-600"
                        />
                      </td>
                      <td className="border-b border-slate-200 p-1 text-center align-top">
                        <button
                          type="button"
                          onClick={() => onChangePfmea(pfmeaRows.filter((r) => r.id !== row.id))}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : controlPlanRows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <ClipboardList className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-bold text-slate-700">No Control Plan Generated Yet</p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Click <strong>Auto-Generate PFMEA &amp; CP (Instant)</strong> above to cascade every mapped balloon into your WM Industries Control Plan with Tooling, RPM, Feed, and Reaction Plans.
            </p>
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="w-12 border-b border-r border-slate-200 px-2 py-2 text-center">Op</th>
                <th className="min-w-36 border-b border-r border-slate-200 px-2 py-2">Operation &amp; Machine</th>
                <th className="w-12 border-b border-r border-slate-200 px-1 py-2 text-center">Bal#</th>
                <th className="min-w-32 border-b border-r border-slate-200 px-2 py-2">Product Characteristic</th>
                <th className="min-w-28 border-b border-r border-slate-200 px-2 py-2">Specification</th>
                <th className="w-10 border-b border-r border-slate-200 px-1 py-2 text-center">CTQ</th>
                <th className="min-w-28 border-b border-r border-slate-200 px-2 py-2">Tooling / Insert</th>
                <th className="w-16 border-b border-r border-slate-200 px-1 py-2 text-center">RPM</th>
                <th className="w-20 border-b border-r border-slate-200 px-1 py-2 text-center">Feed (rev/min)</th>
                <th className="w-16 border-b border-r border-slate-200 px-1 py-2 text-center">Freq</th>
                <th className="min-w-28 border-b border-r border-slate-200 px-2 py-2">Evaluation</th>
                <th className="min-w-24 border-b border-r border-slate-200 px-2 py-2">Sample Size</th>
                <th className="min-w-28 border-b border-r border-slate-200 px-2 py-2">Responsibility</th>
                <th className="min-w-40 border-b border-r border-slate-200 px-2 py-2">Control Method</th>
                <th className="min-w-44 border-b border-r border-slate-200 px-2 py-2">Reaction Plan</th>
                <th className="w-10 border-b border-slate-200 px-1 py-2 text-center">Del</th>
              </tr>
            </thead>
            <tbody>
              {controlPlanRows.map((row) => {
                const update = (patch: Partial<ControlPlanRow>) =>
                  onChangeControlPlan(
                    controlPlanRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r))
                  );
                return (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="border-b border-r border-slate-200 p-1 text-center font-mono font-bold text-slate-700">
                      <input
                        value={row.opNo}
                        onChange={(e) => update({ opNo: e.target.value })}
                        className="w-10 bg-transparent text-center"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-[11px]">
                      <input
                        value={row.processDesc}
                        onChange={(e) => update({ processDesc: e.target.value })}
                        className="w-full bg-transparent font-semibold text-slate-800"
                      />
                      <input
                        value={row.machineStation}
                        onChange={(e) => update({ machineStation: e.target.value })}
                        className="w-full bg-transparent text-[10px] text-slate-500"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-center font-bold text-blue-700">
                      {row.balloonNo}
                    </td>
                    <td className="border-b border-r border-slate-200 p-1">
                      <input
                        value={row.productChar}
                        onChange={(e) => update({ productChar: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 font-mono">
                      <input
                        value={row.specTolerance}
                        onChange={(e) => update({ specTolerance: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-center font-bold text-rose-700">
                      <input
                        value={row.specialChar}
                        onChange={(e) => update({ specialChar: e.target.value })}
                        className="w-8 bg-transparent text-center"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 font-mono text-blue-800">
                      <input
                        value={row.toolingInsert}
                        onChange={(e) => update({ toolingInsert: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-center font-mono">
                      <input
                        value={row.cuttingSpeedRpm}
                        onChange={(e) => update({ cuttingSpeedRpm: e.target.value })}
                        className="w-12 bg-transparent text-center"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-center font-mono">
                      <input
                        value={row.feedMmRev}
                        onChange={(e) => update({ feedMmRev: e.target.value })}
                        className="w-12 bg-transparent text-center"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-center font-mono">
                      <input
                        value={row.insertChangeFreq}
                        onChange={(e) => update({ insertChangeFreq: e.target.value })}
                        className="w-12 bg-transparent text-center"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1">
                      <input
                        value={row.evaluationTechnique}
                        onChange={(e) => update({ evaluationTechnique: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1">
                      <input
                        value={row.sampleSize}
                        onChange={(e) => update({ sampleSize: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-[11px]">
                      <input
                        value={row.responsibility}
                        onChange={(e) => update({ responsibility: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-[11px]">
                      <input
                        value={row.controlMethod}
                        onChange={(e) => update({ controlMethod: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-r border-slate-200 p-1 text-[11px]">
                      <input
                        value={row.reactionPlan}
                        onChange={(e) => update({ reactionPlan: e.target.value })}
                        className="w-full bg-transparent px-1"
                      />
                    </td>
                    <td className="border-b border-slate-200 p-1 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeControlPlan(controlPlanRows.filter((r) => r.id !== row.id))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
