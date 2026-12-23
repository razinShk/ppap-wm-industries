import React, { useEffect, useState } from 'react';
import {
  Wrench,
  ShieldAlert,
  Gauge,
  Building2,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  ControlPlanConfig,
  FmeaLibraryItem,
  InstrumentItem,
  MachineWorkCenter,
  PlantSettings,
  ToolingLibraryItem,
} from '../types';
import {
  addFmeaEntry,
  addInstrument,
  addToolingEntry,
  deleteFmeaEntry,
  deleteInstrument,
  deleteToolingEntry,
  savePlantSettings,
} from '../lib/supabase';

interface Props {
  companyKey: string;
  isWmProfile: boolean;
  settings: PlantSettings | null;
  instruments: InstrumentItem[];
  fmeaLibrary: FmeaLibraryItem[];
  toolingLibrary: ToolingLibraryItem[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

function calibrationStatus(dueDate?: string): {
  label: string;
  cls: string;
  expired: boolean;
} {
  if (!dueDate) return { label: 'No Date', cls: 'bg-slate-100 text-slate-600', expired: false };
  const today = new Date();
  const due = new Date(dueDate);
  const diffDays = Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return {
      label: `Expired (${Math.abs(diffDays)}d ago)`,
      cls: 'bg-rose-100 text-rose-800',
      expired: true,
    };
  }
  if (diffDays <= 30) {
    return {
      label: `Due in ${diffDays}d`,
      cls: 'bg-amber-100 text-amber-800',
      expired: false,
    };
  }
  return { label: 'Valid', cls: 'bg-emerald-100 text-emerald-800', expired: false };
}

function createDefaultSettings(companyKey: string, isWmProfile: boolean): PlantSettings {
  if (isWmProfile) {
    return {
      company_key: companyKey,
      supplier_name: 'WM Industries',
      supplier_code: 'WMI',
      supplier_address: 'Gat No-74/75 Jyotibanagar, Talwade, Pune-411062',
      supplier_city: 'Pune',
      supplier_postal: '411062',
      supplier_country: 'India',
      prepared_by: 'Mr. Rakesh',
      approved_by: 'Mr. Vinayak Aute',
      approver_title: 'Plant Head',
      approver_phone: '+919028056758',
      core_team: 'Gaurav Deshpande, Mr. Vinayak Aute, Mr. Rakesh, Mr. Ashraf',
      lab_name: 'NEW SANGAMESH INSTRUMENT PVT LTD',
      lab_scope: 'Certificate No-CC-4158 | Issue-24.12.2024 | Valid until 22.12.2028',
      lab_nabl: true,
      default_customer: 'Galipoglu Hidromas India Mfg Pvt Ltd.',
      customer_address: 'Eighth Avenue DTA World City, Dist-Chengalpattu, Chennai-603004, India',
      control_plan_config: {},
    };
  }
  return {
    company_key: companyKey,
    supplier_name: '',
    supplier_code: '',
    supplier_address: '',
    supplier_city: '',
    supplier_postal: '',
    supplier_country: '',
    prepared_by: '',
    approved_by: '',
    approver_title: 'Quality Head',
    approver_phone: '',
    core_team: '',
    lab_name: '',
    lab_scope: '',
    lab_nabl: true,
    default_customer: '',
    customer_address: '',
    control_plan_config: {
      docFormNo: 'QA-CP-01',
      machines: [],
      samplingRules: {
        ctqSampleSize: '1/Hr',
        ctqControlMethod: 'In-Process Inspection Report / SPC',
        standardSampleSize: 'First piece',
        standardControlMethod: 'First-Piece Setup Inspection Report',
        incomingSampleSize: 'As per Sampling Plan',
        incomingControlMethod: 'Inward Inspection Report & MTC Verification',
        outsourcedSampleSize: '1 per Lot',
        outsourcedControlMethod: 'Supplier Test Certificate Review',
        finalSampleSize: '5 pcs / Lot',
        finalControlMethod: 'Pre-Dispatch Inspection Report',
      },
      reactionPlans: {
        defaultMachining: 'Stop machine, adjust tool offset / replace insert, and re-verify',
        ctqOutOfSpec: 'Segregate batch to Red Bin, inform QA/Supervisor, adjust offset, 100% check back to last good part',
        incomingNg: 'Hold lot, inform QA Head, and raise Supplier NC',
        outsourcedNg: 'Quarantine lot, verify supplier test report, and re-test',
        markingNg: 'Re-mark / re-etch and verify legibility',
        finalNg: 'Segregate non-conforming lot and raise NC / CAPA',
        storageNg: 'Re-clean, apply rust preventive oil, and re-pack',
      },
      specialCharLegend: {
        cLabel: 'Critical (C)',
        sLabel: 'Safety (S)',
        fLabel: 'Form-Fit-Function (F)',
        scLabel: 'Significant (SC)',
        requireSpcForCtq: true,
      },
    },
  };
}

export const KnowledgeBasePanel: React.FC<Props> = ({
  companyKey,
  isWmProfile,
  settings,
  instruments,
  fmeaLibrary,
  toolingLibrary,
  onRefresh,
  onToast,
  onError,
}) => {
  const [subTab, setSubTab] = useState<'cp_engine' | 'instruments' | 'fmea' | 'tooling' | 'plant'>(
    isWmProfile ? 'instruments' : 'cp_engine'
  );
  const [localSettings, setLocalSettings] = useState<PlantSettings>(
    settings || createDefaultSettings(companyKey, isWmProfile)
  );
  const [savingPlant, setSavingPlant] = useState(false);

  const [newMachine, setNewMachine] = useState<Omit<MachineWorkCenter, 'id'>>({
    machineName: '',
    operationKeywords: '',
    fixtureLocator: '',
    defaultControlMethod: '',
    defaultReactionPlan: '',
  });

  // Sync local form whenever Supabase plantSettings finishes loading or company profile changes
  useEffect(() => {
    setLocalSettings(settings || createDefaultSettings(companyKey, isWmProfile));
  }, [settings, companyKey, isWmProfile]);

  // Quick-add states
  const [newInst, setNewInst] = useState({
    instrument_name: '',
    range_spec: '',
    instrument_id: '',
    make: '',
    least_count: '0.01',
    calibration_date: '',
    due_date: '',
  });

  const [newFmea, setNewFmea] = useState({
    process_category: 'machining',
    process_step: '',
    failure_mode: '',
    effect_next: '',
    effect_customer: '',
    effect_end_user: '',
    sev: 7,
    cause_man: '',
    cause_machine: '',
    cause_method: '',
    occ: 2,
    prevention_control: '',
    detection_control: '',
    det: 3,
    recommended_action: 'Rework If Possible',
    responsibility: 'PRD/QA',
  });

  const [newTool, setNewTool] = useState({
    operation_name: '',
    machine_name: 'CNC Turning',
    characteristic_type: '',
    tooling_insert: '',
    cutting_speed_rpm: '',
    feed_mm_rev: '',
    insert_change_freq: '',
    evaluation_technique: 'Vernier Caliper',
    sample_size: 'First piece',
    control_method: 'First-Piece Setup Inspection Report',
    reaction_plan: 'Halt machine setup, adjust parameters, and re-approve setup',
  });

  const expiredCount = instruments.filter((i) => calibrationStatus(i.due_date).expired).length;

  async function handleAddInstrument(e: React.FormEvent) {
    e.preventDefault();
    if (!newInst.instrument_name || !newInst.instrument_id) return;
    try {
      await addInstrument(
        {
          ...newInst,
          calibration_date: newInst.calibration_date || new Date().toISOString().slice(0, 10),
          due_date: newInst.due_date || new Date().toISOString().slice(0, 10),
        },
        companyKey
      );
      setNewInst({
        instrument_name: '',
        range_spec: '',
        instrument_id: '',
        make: '',
        least_count: '0.01',
        calibration_date: '',
        due_date: '',
      });
      await onRefresh();
      onToast('Instrument added to Calibration Master!');
    } catch (err: any) {
      onError(err?.message || 'Failed to add instrument');
    }
  }

  async function handleAddFmea(e: React.FormEvent) {
    e.preventDefault();
    if (!newFmea.process_step || !newFmea.failure_mode) return;
    try {
      await addFmeaEntry(newFmea, companyKey);
      setNewFmea({ ...newFmea, process_step: '', failure_mode: '', effect_next: '' });
      await onRefresh();
      onToast('FMEA entry added to Plant Library!');
    } catch (err: any) {
      onError(err?.message || 'Failed to add FMEA entry');
    }
  }

  async function handleAddTool(e: React.FormEvent) {
    e.preventDefault();
    if (!newTool.operation_name || !newTool.tooling_insert) return;
    try {
      await addToolingEntry(newTool, companyKey);
      setNewTool({ ...newTool, operation_name: '', characteristic_type: '', tooling_insert: '' });
      await onRefresh();
      onToast('Tooling profile added!');
    } catch (err: any) {
      onError(err?.message || 'Failed to add tooling profile');
    }
  }

  function updateCpConfig(patch: Partial<ControlPlanConfig>) {
    setLocalSettings((prev) => ({
      ...prev,
      control_plan_config: {
        ...(prev.control_plan_config || {}),
        ...patch,
      },
    }));
  }

  function handleAddMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!newMachine.machineName.trim() || !newMachine.operationKeywords.trim()) return;
    const existing = localSettings.control_plan_config?.machines || [];
    updateCpConfig({
      machines: [...existing, { ...newMachine, id: crypto.randomUUID() }],
    });
    setNewMachine({
      machineName: '',
      operationKeywords: '',
      fixtureLocator: '',
      defaultControlMethod: '',
      defaultReactionPlan: '',
    });
  }

  function handleDeleteMachine(id: string) {
    const existing = localSettings.control_plan_config?.machines || [];
    updateCpConfig({ machines: existing.filter((m) => m.id !== id) });
  }

  async function handleSavePlant() {
    setSavingPlant(true);
    try {
      const saved = await savePlantSettings({ ...localSettings, company_key: companyKey }, companyKey);
      setLocalSettings(saved);
      await onRefresh();
      onToast('Company Profile & Control Plan Engine saved!');
    } catch (err: any) {
      onError(err?.message || 'Failed to save Company Profile');
    } finally {
      setSavingPlant(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Sub-Tabs Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('cp_engine')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'cp_engine'
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Control Plan Engine ({localSettings.control_plan_config?.machines?.length || 0} machines)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('instruments')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'instruments'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Gauge className="h-3.5 w-3.5" />
            Instruments &amp; Calibration ({instruments.length})
            {expiredCount > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {expiredCount} Expired
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('fmea')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'fmea'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            FMEA Library ({fmeaLibrary.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('tooling')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'tooling'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            Tooling &amp; Machining ({toolingLibrary.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('plant')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'plant'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Plant &amp; NABL Lab Profile
          </button>
        </div>

        <span className="text-xs text-slate-500">
          {isWmProfile
            ? 'WM Industries Profile · Synced live with Supabase'
            : `Company Profile: ${localSettings.supplier_name || companyKey.replace(/^user:/, '')} · Isolated KB`}
        </span>
      </div>

      {/* Main Content Card */}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        {subTab === 'cp_engine' && (
          <div className="mx-auto max-w-5xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Control Plan Engine Configuration
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Define your company&apos;s machines/work centers, sampling rules, control methods, and reaction plans once. Every PPAP generated for this profile uses these rules automatically.
                </p>
              </div>
              <button
                type="button"
                disabled={savingPlant}
                onClick={handleSavePlant}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingPlant ? 'Saving…' : 'Save Control Plan Engine'}
              </button>
            </div>

            {/* 1. Machines & Work Centers */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  1. Machines &amp; Work Centers
                </h4>
                <p className="text-[11px] text-slate-500">
                  Map PFD operation keywords (comma-separated, e.g. <code>turning, facing, threading</code>) to your actual shop-floor machine, fixture/locator, and default control method.
                </p>
              </div>

              <form onSubmit={handleAddMachine} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-6">
                <input
                  value={newMachine.machineName}
                  onChange={(e) => setNewMachine({ ...newMachine, machineName: e.target.value })}
                  placeholder="Machine / Work Center *"
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  required
                />
                <input
                  value={newMachine.operationKeywords}
                  onChange={(e) => setNewMachine({ ...newMachine, operationKeywords: e.target.value })}
                  placeholder="PFD Keywords (e.g. turning, bore) *"
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  required
                />
                <input
                  value={newMachine.fixtureLocator}
                  onChange={(e) => setNewMachine({ ...newMachine, fixtureLocator: e.target.value })}
                  placeholder="Fixture / Locator"
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={newMachine.defaultControlMethod}
                  onChange={(e) => setNewMachine({ ...newMachine, defaultControlMethod: e.target.value })}
                  placeholder="Default Control Method"
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={newMachine.defaultReactionPlan}
                  onChange={(e) => setNewMachine({ ...newMachine, defaultReactionPlan: e.target.value })}
                  placeholder="Default Reaction Plan"
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Machine
                </button>
              </form>

              {(localSettings.control_plan_config?.machines || []).length === 0 ? (
                <p className="text-xs italic text-slate-400">
                  No custom machines added yet. Add machines above, or the Control Plan will use the machine names from your uploaded PFD.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                        <th className="px-2.5 py-2">Machine / Work Center</th>
                        <th className="px-2.5 py-2">PFD Keywords</th>
                        <th className="px-2.5 py-2">Fixture / Locator</th>
                        <th className="px-2.5 py-2">Control Method</th>
                        <th className="px-2.5 py-2">Reaction Plan</th>
                        <th className="px-2.5 py-2 text-center">Del</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(localSettings.control_plan_config?.machines || []).map((m) => (
                        <tr key={m.id} className="border-b border-slate-100">
                          <td className="px-2.5 py-2 font-semibold text-slate-800">{m.machineName}</td>
                          <td className="px-2.5 py-2 text-slate-600">{m.operationKeywords}</td>
                          <td className="px-2.5 py-2 text-slate-600">{m.fixtureLocator || '—'}</td>
                          <td className="px-2.5 py-2 text-slate-600">{m.defaultControlMethod || '—'}</td>
                          <td className="px-2.5 py-2 text-slate-600">{m.defaultReactionPlan || '—'}</td>
                          <td className="px-2.5 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteMachine(m.id)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Remove machine"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 2. Sampling Size & Control Method Rules */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                2. Sampling Size &amp; Control Method Rules
              </h4>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {[
                  ['CTQ / Critical Sample Size', 'ctqSampleSize', 'e.g. 1/Hr or 5 pcs/shift'],
                  ['CTQ / Critical Control Method', 'ctqControlMethod', 'e.g. In-Process Inspection Report (Y) / SPC'],
                  ['Standard Characteristic Sample Size', 'standardSampleSize', 'e.g. First piece'],
                  ['Standard Characteristic Control Method', 'standardControlMethod', 'e.g. First-Piece Setup Inspection Report'],
                  ['Incoming Inspection Sample Size', 'incomingSampleSize', 'e.g. As per SP or AQL 1.0'],
                  ['Incoming Control Method', 'incomingControlMethod', 'e.g. Inward Inspection Report & MTC'],
                  ['Outsourced / Heat Treat Sample Size', 'outsourcedSampleSize', 'e.g. 1 per Lot'],
                  ['Outsourced Control Method', 'outsourcedControlMethod', 'e.g. Hardness Report & 3.1 Certificate'],
                  ['Final / PDI Sample Size', 'finalSampleSize', 'e.g. 5 pcs / Lot'],
                  ['Final / PDI Control Method', 'finalControlMethod', 'e.g. Pre-Dispatch Inspection Report'],
                ].map(([label, key, placeholder]) => (
                  <label key={key} className="block text-xs">
                    <span className="font-semibold text-slate-600">{label}</span>
                    <input
                      value={(localSettings.control_plan_config?.samplingRules as any)?.[key] || ''}
                      onChange={(e) =>
                        updateCpConfig({
                          samplingRules: {
                            ...(localSettings.control_plan_config?.samplingRules || {}),
                            [key]: e.target.value,
                          },
                        })
                      }
                      placeholder={placeholder}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* 3. Reaction Plan Standards */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                3. Reaction Plan Standards
              </h4>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {[
                  ['Default Machining Reaction Plan', 'defaultMachining', 'Stop machine, adjust offset / replace tool, re-verify'],
                  ['CTQ Out-of-Spec Reaction Plan', 'ctqOutOfSpec', 'Segregate to Red Bin, inform QA, 100% check back to last good part'],
                  ['Incoming / Inward NG Reaction Plan', 'incomingNg', 'Hold lot, inform QA Head, raise Supplier NC'],
                  ['Outsourced / Heat Treat NG Reaction Plan', 'outsourcedNg', 'Quarantine lot, verify certificate, re-test'],
                  ['Marking / Identification NG', 'markingNg', 'Re-mark and verify legibility'],
                  ['Final / PDI NG Reaction Plan', 'finalNg', 'Segregate non-conforming lot and raise NC / CAPA'],
                ].map(([label, key, placeholder]) => (
                  <label key={key} className="block text-xs">
                    <span className="font-semibold text-slate-600">{label}</span>
                    <input
                      value={(localSettings.control_plan_config?.reactionPlans as any)?.[key] || ''}
                      onChange={(e) =>
                        updateCpConfig({
                          reactionPlans: {
                            ...(localSettings.control_plan_config?.reactionPlans || {}),
                            [key]: e.target.value,
                          },
                        })
                      }
                      placeholder={placeholder}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* 4. Document Form & Special Characteristic Legend */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                4. Document Form &amp; Special Characteristics Legend
              </h4>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="block text-xs">
                  <span className="font-semibold text-slate-600">Document / Form Number</span>
                  <input
                    value={localSettings.control_plan_config?.docFormNo || ''}
                    onChange={(e) => updateCpConfig({ docFormNo: e.target.value })}
                    placeholder="e.g. QA-CP-01"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-semibold text-slate-600">Critical Symbol Label (C)</span>
                  <input
                    value={localSettings.control_plan_config?.specialCharLegend?.cLabel || ''}
                    onChange={(e) =>
                      updateCpConfig({
                        specialCharLegend: {
                          ...(localSettings.control_plan_config?.specialCharLegend || {}),
                          cLabel: e.target.value,
                        },
                      })
                    }
                    placeholder="Critical (C)"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-semibold text-slate-600">Safety Symbol Label (S)</span>
                  <input
                    value={localSettings.control_plan_config?.specialCharLegend?.sLabel || ''}
                    onChange={(e) =>
                      updateCpConfig({
                        specialCharLegend: {
                          ...(localSettings.control_plan_config?.specialCharLegend || {}),
                          sLabel: e.target.value,
                        },
                      })
                    }
                    placeholder="Safety (S)"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                  />
                </label>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingPlant}
                onClick={handleSavePlant}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingPlant ? 'Saving…' : 'Save Control Plan Engine'}
              </button>
            </div>
          </div>
        )}

        {subTab === 'instruments' && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddInstrument}
              className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-8"
            >
              <input
                value={newInst.instrument_name}
                onChange={(e) => setNewInst({ ...newInst, instrument_name: e.target.value })}
                placeholder="Instrument Name *"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newInst.range_spec}
                onChange={(e) => setNewInst({ ...newInst, range_spec: e.target.value })}
                placeholder="Range (e.g. 0-300)"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newInst.instrument_id}
                onChange={(e) => setNewInst({ ...newInst, instrument_id: e.target.value })}
                placeholder="ID No. (WMI/...) *"
                className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
              />
              <input
                value={newInst.make}
                onChange={(e) => setNewInst({ ...newInst, make: e.target.value })}
                placeholder="Make (MITUTOYO)"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newInst.least_count}
                onChange={(e) => setNewInst({ ...newInst, least_count: e.target.value })}
                placeholder="LC (0.01)"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                type="date"
                value={newInst.calibration_date}
                onChange={(e) => setNewInst({ ...newInst, calibration_date: e.target.value })}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                title="Calibration Date"
              />
              <input
                type="date"
                value={newInst.due_date}
                onChange={(e) => setNewInst({ ...newInst, due_date: e.target.value })}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                title="Calibration Due Date"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </form>

            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead className="bg-slate-100 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2">Instrument</th>
                  <th className="border-b border-slate-200 px-3 py-2">Range</th>
                  <th className="border-b border-slate-200 px-3 py-2">ID No.</th>
                  <th className="border-b border-slate-200 px-3 py-2">Make</th>
                  <th className="border-b border-slate-200 px-3 py-2">Least Count</th>
                  <th className="border-b border-slate-200 px-3 py-2">Cal. Date</th>
                  <th className="border-b border-slate-200 px-3 py-2">Due Date</th>
                  <th className="border-b border-slate-200 px-3 py-2">Status</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center">Del</th>
                </tr>
              </thead>
              <tbody>
                {instruments.map((inst) => {
                  const st = calibrationStatus(inst.due_date);
                  return (
                    <tr key={inst.id} className="hover:bg-slate-50">
                      <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-800">
                        {inst.instrument_name}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-600">
                        {inst.range_spec}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-700">
                        {inst.instrument_id}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-slate-600">{inst.make}</td>
                      <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-600">
                        {inst.least_count}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-600">
                        {inst.calibration_date}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-600">
                        {inst.due_date}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>
                          {st.expired ? (
                            <XCircle className="h-3 w-3" />
                          ) : st.label.startsWith('Due') ? (
                            <AlertTriangle className="h-3 w-3" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {st.label}
                        </span>
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-center">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteInstrument(inst.id);
                            await onRefresh();
                          }}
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
          </div>
        )}

        {subTab === 'fmea' && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddFmea}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-6"
            >
              <input
                value={newFmea.process_step}
                onChange={(e) => setNewFmea({ ...newFmea, process_step: e.target.value })}
                placeholder="Process Step *"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newFmea.failure_mode}
                onChange={(e) => setNewFmea({ ...newFmea, failure_mode: e.target.value })}
                placeholder="Potential Failure Mode *"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs md:col-span-2"
              />
              <input
                value={newFmea.prevention_control}
                onChange={(e) => setNewFmea({ ...newFmea, prevention_control: e.target.value })}
                placeholder="Prevention Control"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newFmea.detection_control}
                onChange={(e) => setNewFmea({ ...newFmea, detection_control: e.target.value })}
                placeholder="Detection Control"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add FMEA
              </button>
            </form>

            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead className="bg-slate-100 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2">Process Step</th>
                  <th className="border-b border-slate-200 px-3 py-2">Failure Mode</th>
                  <th className="border-b border-slate-200 px-3 py-2">Prevention / Detection Controls</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center">S · O · D</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center">RPN</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center">Del</th>
                </tr>
              </thead>
              <tbody>
                {fmeaLibrary.map((f) => {
                  const rpn = f.sev * f.occ * f.det;
                  return (
                    <tr key={f.id} className="hover:bg-slate-50">
                      <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-800">
                        {f.process_step}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-slate-700">
                        <div className="font-medium">{f.failure_mode}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{f.effect_next}</div>
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-[11px] text-slate-600">
                        <div><strong>Prev:</strong> {f.prevention_control}</div>
                        <div><strong>Det:</strong> {f.detection_control}</div>
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-center font-mono text-slate-700">
                        {f.sev} · {f.occ} · {f.det}
                      </td>
                      <td className="border-b border-slate-100 px-3 py-2 text-center">
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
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
                      <td className="border-b border-slate-100 px-3 py-2 text-center">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteFmeaEntry(f.id);
                            await onRefresh();
                          }}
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
          </div>
        )}

        {subTab === 'tooling' && (
          <div className="space-y-4">
            <form
              onSubmit={handleAddTool}
              className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-7"
            >
              <input
                value={newTool.operation_name}
                onChange={(e) => setNewTool({ ...newTool, operation_name: e.target.value })}
                placeholder="Operation *"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newTool.machine_name}
                onChange={(e) => setNewTool({ ...newTool, machine_name: e.target.value })}
                placeholder="Machine"
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
              />
              <input
                value={newTool.tooling_insert}
                onChange={(e) => setNewTool({ ...newTool, tooling_insert: e.target.value })}
                placeholder="Insert (CNMG 1.2) *"
                className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
              />
              <input
                value={newTool.cutting_speed_rpm}
                onChange={(e) => setNewTool({ ...newTool, cutting_speed_rpm: e.target.value })}
                placeholder="RPM"
                className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
              />
              <input
                value={newTool.feed_mm_rev}
                onChange={(e) => setNewTool({ ...newTool, feed_mm_rev: e.target.value })}
                placeholder="Feed (mm/rev)"
                className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
              />
              <input
                value={newTool.insert_change_freq}
                onChange={(e) => setNewTool({ ...newTool, insert_change_freq: e.target.value })}
                placeholder="Change Freq (pcs)"
                className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Tool
              </button>
            </form>

            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead className="bg-slate-100 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2">Operation</th>
                  <th className="border-b border-slate-200 px-3 py-2">Machine</th>
                  <th className="border-b border-slate-200 px-3 py-2">Tooling / Insert</th>
                  <th className="border-b border-slate-200 px-3 py-2">RPM</th>
                  <th className="border-b border-slate-200 px-3 py-2">Feed</th>
                  <th className="border-b border-slate-200 px-3 py-2">Change Freq</th>
                  <th className="border-b border-slate-200 px-3 py-2">Sample Size</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center">Del</th>
                </tr>
              </thead>
              <tbody>
                {toolingLibrary.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-800">
                      {t.operation_name}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 text-slate-600">{t.machine_name}</td>
                    <td className="border-b border-slate-100 px-3 py-2 font-mono font-semibold text-blue-700">
                      {t.tooling_insert}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-700">
                      {t.cutting_speed_rpm}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-700">
                      {t.feed_mm_rev}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 font-mono text-slate-700">
                      {t.insert_change_freq}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2 text-slate-600">{t.sample_size}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteToolingEntry(t.id);
                          await onRefresh();
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {subTab === 'plant' && (
          <div className="mx-auto max-w-3xl space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Supplier Name</span>
                <input
                  value={localSettings.supplier_name}
                  onChange={(e) => setLocalSettings({ ...localSettings, supplier_name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Supplier Code</span>
                <input
                  value={localSettings.supplier_code}
                  onChange={(e) => setLocalSettings({ ...localSettings, supplier_code: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-slate-800"
                />
              </label>
              <label className="block text-xs md:col-span-2">
                <span className="font-semibold text-slate-600">Plant Address</span>
                <input
                  value={localSettings.supplier_address}
                  onChange={(e) => setLocalSettings({ ...localSettings, supplier_address: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Prepared By</span>
                <input
                  value={localSettings.prepared_by}
                  onChange={(e) => setLocalSettings({ ...localSettings, prepared_by: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Approved By (PSW Signatory)</span>
                <input
                  value={localSettings.approved_by}
                  onChange={(e) => setLocalSettings({ ...localSettings, approved_by: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Approver Title</span>
                <input
                  value={localSettings.approver_title}
                  onChange={(e) => setLocalSettings({ ...localSettings, approver_title: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Approver Phone</span>
                <input
                  value={localSettings.approver_phone}
                  onChange={(e) => setLocalSettings({ ...localSettings, approver_phone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-slate-800"
                />
              </label>
              <label className="block text-xs md:col-span-2">
                <span className="font-semibold text-slate-600">PPAP Core Team</span>
                <input
                  value={localSettings.core_team}
                  onChange={(e) => setLocalSettings({ ...localSettings, core_team: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Qualified NABL Laboratory</span>
                <input
                  value={localSettings.lab_name}
                  onChange={(e) => setLocalSettings({ ...localSettings, lab_name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Lab Certificate Scope &amp; Validity</span>
                <input
                  value={localSettings.lab_scope}
                  onChange={(e) => setLocalSettings({ ...localSettings, lab_scope: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="flex items-center gap-2 text-xs md:col-span-2">
                <input
                  type="checkbox"
                  checked={localSettings.lab_nabl !== false}
                  onChange={(e) => setLocalSettings({ ...localSettings, lab_nabl: e.target.checked })}
                />
                <span className="font-semibold text-slate-700">NABL Accredited Laboratory (YES in Qualified Lab Excel sheet)</span>
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Default Customer</span>
                <input
                  value={localSettings.default_customer}
                  onChange={(e) => setLocalSettings({ ...localSettings, default_customer: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
              <label className="block text-xs">
                <span className="font-semibold text-slate-600">Customer Address</span>
                <input
                  value={localSettings.customer_address}
                  onChange={(e) => setLocalSettings({ ...localSettings, customer_address: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-slate-800"
                />
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingPlant}
                onClick={handleSavePlant}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingPlant ? 'Saving…' : 'Save Plant & Lab Profile'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
