import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FlaskConical,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  deleteRawMaterialInspection,
  saveRawMaterialInspection,
  type MfgPurchaseOrder,
  type MfgRawDimCheck,
  type MfgRawMaterialInspection,
} from '../lib/factoryOsApi';

interface Props {
  companyName: string;
  currentUserName?: string;
  purchaseOrders: MfgPurchaseOrder[];
  lots: MfgRawMaterialInspection[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

const CARD = 'rounded-2xl border border-[#EAE6DE] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.03)]';

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  return s.includes(',') || s.includes('"') || s.includes('\n')
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

function defaultGrn(): string {
  const d = new Date();
  const ym = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `GRN-${ym}-${Math.floor(100 + Math.random() * 899)}`;
}

export const RawMaterialIqcPanel: React.FC<Props> = ({
  companyName,
  currentUserName,
  purchaseOrders,
  lots,
  onRefresh,
  onToast,
  onError,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [grnNumber, setGrnNumber] = useState(() => defaultGrn());
  const [heatLotNo, setHeatLotNo] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [poId, setPoId] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [partNo, setPartNo] = useState('');
  const [materialGrade, setMaterialGrade] = useState('');
  const [receivedQty, setReceivedQty] = useState(100);
  const [acceptedQty, setAcceptedQty] = useState(100);
  const [rejectedQty, setRejectedQty] = useState(0);
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mtcVerified, setMtcVerified] = useState(true);
  const [mtcRefNo, setMtcRefNo] = useState('');
  const [chemicalOk, setChemicalOk] = useState(true);
  const [hardnessSpec, setHardnessSpec] = useState('180–220 BHN');
  const [hardnessActual, setHardnessActual] = useState('');
  const [visualOk, setVisualOk] = useState(true);
  const [dimensionalOk, setDimensionalOk] = useState(true);
  const [dimChecks, setDimChecks] = useState<MfgRawDimCheck[]>([
    { param: 'Raw Forging OD', spec: 'Ø227 ±1.5', actual: '', status: 'PASS' },
  ]);
  const [status, setStatus] = useState<MfgRawMaterialInspection['status']>('approved');
  const [inspectorName, setInspectorName] = useState(currentUserName || '');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | MfgRawMaterialInspection['status']>('all');

  const kpis = useMemo(() => {
    const approved = lots.filter((l) => l.status === 'approved').length;
    const pending = lots.filter((l) => l.status === 'pending' || l.status === 'conditional').length;
    const rejected = lots.filter((l) => l.status === 'rejected').length;
    return { total: lots.length, approved, pending, rejected };
  }, [lots]);

  const filteredLots = useMemo(
    () => (filterStatus === 'all' ? lots : lots.filter((l) => l.status === filterStatus)),
    [lots, filterStatus]
  );

  function resetForm() {
    setEditingId(null);
    setGrnNumber(defaultGrn());
    setHeatLotNo('');
    setSupplierName('');
    setPoId('');
    setPoNumber('');
    setPartNo('');
    setMaterialGrade('');
    setReceivedQty(100);
    setAcceptedQty(100);
    setRejectedQty(0);
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setMtcVerified(true);
    setMtcRefNo('');
    setChemicalOk(true);
    setHardnessSpec('180–220 BHN');
    setHardnessActual('');
    setVisualOk(true);
    setDimensionalOk(true);
    setDimChecks([{ param: 'Raw Forging OD', spec: 'Ø227 ±1.5', actual: '', status: 'PASS' }]);
    setStatus('approved');
    setInspectorName(currentUserName || '');
    setRemarks('');
  }

  function loadLotIntoForm(lot: MfgRawMaterialInspection) {
    setEditingId(lot.id);
    setGrnNumber(lot.grn_number);
    setHeatLotNo(lot.heat_lot_no);
    setSupplierName(lot.supplier_name);
    setPoId(lot.po_id || '');
    setPoNumber(lot.po_number);
    setPartNo(lot.part_no);
    setMaterialGrade(lot.material_grade);
    setReceivedQty(lot.received_qty);
    setAcceptedQty(lot.accepted_qty);
    setRejectedQty(lot.rejected_qty);
    setReceivedDate(lot.received_date);
    setMtcVerified(lot.mtc_verified);
    setMtcRefNo(lot.mtc_ref_no);
    setChemicalOk(lot.chemical_ok);
    setHardnessSpec(lot.hardness_spec);
    setHardnessActual(lot.hardness_actual);
    setVisualOk(lot.visual_ok);
    setDimensionalOk(lot.dimensional_ok);
    setDimChecks(
      Array.isArray(lot.dimensional_checks) && lot.dimensional_checks.length > 0
        ? lot.dimensional_checks
        : [{ param: 'Raw Forging OD', spec: '', actual: '', status: 'PASS' }]
    );
    setStatus(lot.status);
    setInspectorName(lot.inspector_name);
    setRemarks(lot.remarks);
  }

  function handleSelectPo(selectedPoId: string) {
    setPoId(selectedPoId);
    const po = purchaseOrders.find((p) => p.id === selectedPoId);
    if (po) {
      setPoNumber(po.po_number);
      setPartNo(po.part_no);
      if (po.material_spec) setMaterialGrade(po.material_spec);
      setReceivedQty(po.quantity);
      setAcceptedQty(po.quantity);
      setRejectedQty(0);
    }
  }

  function handleLoadSample() {
    const firstPo = purchaseOrders[0];
    setEditingId(null);
    setGrnNumber(defaultGrn());
    setHeatLotNo('HT-1035-512B');
    setSupplierName('Bharat Forge Ltd.');
    setPoId(firstPo?.id || '');
    setPoNumber(firstPo?.po_number || 'PO-265511');
    setPartNo(firstPo?.part_no || '84101200');
    setMaterialGrade(firstPo?.material_spec || 'SAE 1035 Forging');
    setReceivedQty(firstPo?.quantity || 150);
    setAcceptedQty((firstPo?.quantity || 150) - 2);
    setRejectedQty(2);
    setMtcVerified(true);
    setMtcRefNo('MTC-BF-99240');
    setChemicalOk(true);
    setHardnessSpec('180–220 BHN');
    setHardnessActual('202 BHN');
    setVisualOk(true);
    setDimensionalOk(true);
    setDimChecks([
      { param: 'Raw Forging OD', spec: 'Ø227 ±1.5', actual: '227.3', status: 'PASS' },
      { param: 'Forging Body Height', spec: '163 ±1.0', actual: '163.1', status: 'PASS' },
    ]);
    setStatus('approved');
    setInspectorName(currentUserName || 'QA Inspector');
    setRemarks('2 forgings rejected for surface scale; balance cleared for CNC Op 20.');
    onToast('Loaded sample Raw Material IQC lot. Click Save Inspection Lot to sync across POs & Shop Floor.');
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!grnNumber.trim()) {
      onError('GRN Number is required.');
      return;
    }
    setSaving(true);
    try {
      await saveRawMaterialInspection({
        id: editingId || undefined,
        grn_number: grnNumber.trim(),
        heat_lot_no: heatLotNo.trim(),
        supplier_name: supplierName.trim(),
        po_id: poId || null,
        po_number: poNumber.trim(),
        part_no: partNo.trim(),
        material_grade: materialGrade.trim(),
        received_qty: receivedQty,
        accepted_qty: acceptedQty,
        rejected_qty: rejectedQty,
        received_date: receivedDate,
        mtc_verified: mtcVerified,
        mtc_ref_no: mtcRefNo.trim(),
        chemical_ok: chemicalOk,
        hardness_spec: hardnessSpec.trim(),
        hardness_actual: hardnessActual.trim(),
        visual_ok: visualOk,
        dimensional_ok: dimensionalOk,
        dimensional_checks: dimChecks.filter((d) => d.param.trim() || d.actual.trim()),
        status,
        inspector_name: inspectorName.trim(),
        remarks: remarks.trim(),
      });
      await onRefresh();
      onToast(`Saved ${grnNumber.trim()} (${status.toUpperCase()}) — synced to POs & Shop-Floor Timer.`);
      resetForm();
    } catch (err: any) {
      onError(err?.message || 'Failed to save Raw Material Inspection');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(lot: MfgRawMaterialInspection) {
    if (!window.confirm(`Delete GRN ${lot.grn_number} (${lot.heat_lot_no || lot.part_no})?`)) return;
    try {
      await deleteRawMaterialInspection(lot.id);
      if (editingId === lot.id) resetForm();
      await onRefresh();
      onToast(`Deleted ${lot.grn_number}.`);
    } catch (err: any) {
      onError(err?.message || 'Failed to delete inspection lot');
    }
  }

  function handleExportCsv() {
    if (lots.length === 0) {
      onError('No Raw Material Inspection lots to export.');
      return;
    }
    const headers = [
      'Company',
      'GRN No',
      'Received Date',
      'Heat / Lot No',
      'Supplier',
      'PO Number',
      'Part No',
      'Material Grade',
      'Received Qty',
      'Accepted Qty',
      'Rejected Qty',
      'MTC Verified',
      'MTC Ref',
      'Chemistry OK',
      'Hardness Spec',
      'Hardness Actual',
      'Visual OK',
      'Dim OK',
      'Status',
      'Inspector',
      'Remarks',
    ];
    const rows = lots.map((l) => [
      companyName,
      l.grn_number,
      l.received_date,
      l.heat_lot_no,
      l.supplier_name,
      l.po_number,
      l.part_no,
      l.material_grade,
      l.received_qty,
      l.accepted_qty,
      l.rejected_qty,
      l.mtc_verified ? 'YES' : 'NO',
      l.mtc_ref_no,
      l.chemical_ok ? 'PASS' : 'FAIL',
      l.hardness_spec,
      l.hardness_actual,
      l.visual_ok ? 'PASS' : 'FAIL',
      l.dimensional_ok ? 'PASS' : 'FAIL',
      l.status.toUpperCase(),
      l.inspector_name,
      l.remarks,
    ]);
    const csv = [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Raw_Material_IQC_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`Exported ${lots.length} Raw Material IQC records to CSV.`);
  }

  return (
    <div className="space-y-5">
      {/* Compact KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Total GRN Lots', value: kpis.total, tone: 'text-[#18181B]' },
          { label: 'Approved for CNC', value: kpis.approved, tone: 'text-emerald-700' },
          { label: 'Pending / Hold', value: kpis.pending, tone: 'text-amber-700' },
          { label: 'Rejected Lots', value: kpis.rejected, tone: 'text-rose-700' },
        ].map((k) => (
          <div key={k.label} className={`${CARD} px-4 py-3.5`}>
            <div className="text-[11px] font-medium text-[#71717A]">{k.label}</div>
            <div className={`mt-1 text-2xl font-bold tabular-nums ${k.tone}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* LEFT: Incoming Raw Material Inspection Form */}
        <form onSubmit={handleSave} className={`${CARD} space-y-4 p-5 xl:col-span-6`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0ECE4] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#18181B]">
                {editingId ? `Edit GRN · ${grnNumber}` : 'New Incoming Raw Material Inspection (Op 10)'}
              </h2>
              <p className="text-xs text-[#71717A]">
                Verifies Mill TC, Heat No., hardness &amp; forging dimensions — syncs directly to POs &amp; Shop Floor.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B]"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Sample
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#71717A]"
                >
                  New
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            <label className="block">
              <span className="font-medium text-[#71717A]">GRN Number *</span>
              <input
                value={grnNumber}
                onChange={(e) => setGrnNumber(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-2 font-mono font-semibold text-[#18181B] outline-none focus:border-[#18181B]"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Heat / Cast Lot No.</span>
              <input
                value={heatLotNo}
                onChange={(e) => setHeatLotNo(e.target.value)}
                placeholder="e.g. HT-1035-441A"
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 font-mono text-[#18181B] outline-none focus:border-[#18181B]"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Received Date</span>
              <input
                type="date"
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 text-[#18181B] outline-none"
              />
            </label>

            <label className="block sm:col-span-2">
              <span className="font-medium text-[#71717A]">Link Customer PO (Auto-Sync)</span>
              <select
                value={poId}
                onChange={(e) => handleSelectPo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 text-[#18181B] outline-none"
              >
                <option value="">— Select Purchase Order (optional) —</option>
                {purchaseOrders.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.po_number} · {po.part_no} ({po.quantity} pcs)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Part No.</span>
              <input
                value={partNo}
                onChange={(e) => setPartNo(e.target.value)}
                placeholder="84101200"
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 text-[#18181B] outline-none"
              />
            </label>

            <label className="block sm:col-span-2">
              <span className="font-medium text-[#71717A]">Raw Material Supplier / Forge</span>
              <input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="e.g. Kalyani Forge Ltd."
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 text-[#18181B] outline-none"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Material Grade</span>
              <input
                value={materialGrade}
                onChange={(e) => setMaterialGrade(e.target.value)}
                placeholder="SAE 1035 Forging"
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 text-[#18181B] outline-none"
              />
            </label>

            <label className="block">
              <span className="font-medium text-[#71717A]">Received Qty</span>
              <input
                type="number"
                min={0}
                value={receivedQty}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0);
                  setReceivedQty(v);
                  setAcceptedQty(Math.max(0, v - rejectedQty));
                }}
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 font-semibold tabular-nums outline-none"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Accepted Qty</span>
              <input
                type="number"
                min={0}
                value={acceptedQty}
                onChange={(e) => setAcceptedQty(Math.max(0, Number(e.target.value) || 0))}
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 font-semibold text-emerald-700 tabular-nums outline-none"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[#71717A]">Rejected Qty</span>
              <input
                type="number"
                min={0}
                value={rejectedQty}
                onChange={(e) => {
                  const r = Math.max(0, Number(e.target.value) || 0);
                  setRejectedQty(r);
                  setAcceptedQty(Math.max(0, receivedQty - r));
                }}
                className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 font-semibold text-rose-700 tabular-nums outline-none"
              />
            </label>
          </div>

          {/* MTC, Chemistry, Hardness & Visual Checks */}
          <div className="space-y-3 border-t border-[#F0ECE4] pt-3 text-xs">
            <div className="flex flex-wrap gap-2">
              {[
                { label: 'Mill TC Verified', checked: mtcVerified, set: setMtcVerified },
                { label: 'Chemistry OK', checked: chemicalOk, set: setChemicalOk },
                { label: 'Visual / Forging Integrity OK', checked: visualOk, set: setVisualOk },
                { label: 'As-Forged Dimensions OK', checked: dimensionalOk, set: setDimensionalOk },
              ].map((chk) => (
                <button
                  key={chk.label}
                  type="button"
                  onClick={() => chk.set(!chk.checked)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    chk.checked
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-[#E6E2D8] bg-white text-[#71717A]'
                  }`}
                >
                  {chk.checked ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-[#A1A1AA]" />
                  )}
                  {chk.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="font-medium text-[#71717A]">MTC / Lab Ref No.</span>
                <input
                  value={mtcRefNo}
                  onChange={(e) => setMtcRefNo(e.target.value)}
                  placeholder="MTC-KF-88421"
                  className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 outline-none"
                />
              </label>
              <label className="block">
                <span className="font-medium text-[#71717A]">Hardness Spec</span>
                <input
                  value={hardnessSpec}
                  onChange={(e) => setHardnessSpec(e.target.value)}
                  placeholder="180–220 BHN"
                  className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 outline-none"
                />
              </label>
              <label className="block">
                <span className="font-medium text-[#71717A]">Measured Hardness</span>
                <input
                  value={hardnessActual}
                  onChange={(e) => setHardnessActual(e.target.value)}
                  placeholder="198 BHN"
                  className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 outline-none"
                />
              </label>
            </div>
          </div>

          {/* Incoming Raw Dimension Checks */}
          <div className="space-y-2 border-t border-[#F0ECE4] pt-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#18181B]">Incoming Raw Dimension Checks</span>
              <button
                type="button"
                onClick={() =>
                  setDimChecks((prev) => [...prev, { param: '', spec: '', actual: '', status: 'PASS' }])
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52525B] hover:text-[#18181B]"
              >
                <Plus className="h-3 w-3" /> Add Check
              </button>
            </div>
            {dimChecks.map((d, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5">
                <input
                  value={d.param}
                  onChange={(e) =>
                    setDimChecks((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, param: e.target.value } : x))
                    )
                  }
                  placeholder="Feature (e.g. Forging OD)"
                  className="col-span-4 rounded-lg border border-[#E6E2D8] px-2 py-1.5 outline-none"
                />
                <input
                  value={d.spec}
                  onChange={(e) =>
                    setDimChecks((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, spec: e.target.value } : x))
                    )
                  }
                  placeholder="Spec"
                  className="col-span-3 rounded-lg border border-[#E6E2D8] px-2 py-1.5 outline-none"
                />
                <input
                  value={d.actual}
                  onChange={(e) =>
                    setDimChecks((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, actual: e.target.value } : x))
                    )
                  }
                  placeholder="Actual"
                  className="col-span-3 rounded-lg border border-[#E6E2D8] px-2 py-1.5 font-mono outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDimChecks((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, status: x.status === 'PASS' ? 'FAIL' : 'PASS' } : x
                      )
                    )
                  }
                  className={`col-span-2 rounded-lg font-semibold ${
                    d.status === 'PASS'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {d.status}
                </button>
              </div>
            ))}
          </div>

          {/* Disposition, Inspector & Save */}
          <div className="space-y-3 border-t border-[#F0ECE4] pt-3 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="font-medium text-[#71717A]">QA Disposition</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as MfgRawMaterialInspection['status'])}
                  className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 font-semibold outline-none"
                >
                  <option value="approved">Approved — Release to CNC</option>
                  <option value="pending">Pending Inspection</option>
                  <option value="conditional">Conditional / Deviation</option>
                  <option value="rejected">Rejected — Hold / Return to Vendor</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium text-[#71717A]">Inspector Name</span>
                <input
                  value={inspectorName}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="QA Engineer"
                  className="mt-1 w-full rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-2 outline-none"
                />
              </label>
            </div>

            <input
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Remarks (e.g. TC verified, 2 pcs surface scale rejected)…"
              className="w-full rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 outline-none focus:bg-white"
            />

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-xl bg-[#18181B] py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-40"
            >
              {saving ? 'Saving…' : editingId ? 'Update Inspection Lot' : 'Save Raw Material Inspection'}
            </button>
          </div>
        </form>

        {/* RIGHT: Incoming Material Lots Register */}
        <div className={`${CARD} flex flex-col p-5 xl:col-span-6`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0ECE4] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Incoming Raw Material Register ({filteredLots.length})
              </h3>
              <p className="text-xs text-[#71717A]">
                Click any GRN lot to inspect or update — status syncs live to POs &amp; Shop-Floor Timer.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as any)}
                className="rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] px-2 py-1.5 text-xs text-[#52525B] outline-none"
              >
                <option value="all">All Status</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="conditional">Conditional</option>
                <option value="rejected">Rejected</option>
              </select>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E6E2D8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#FAF9F6]"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {filteredLots.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#71717A]">
              No Raw Material Inspection lots recorded yet. Use &quot;Sample&quot; or log a GRN on the left.
            </div>
          ) : (
            <div className="mt-2 divide-y divide-[#F0ECE4] overflow-y-auto max-h-[68vh]">
              {filteredLots.map((lot) => (
                <div
                  key={lot.id}
                  onClick={() => loadLotIntoForm(lot)}
                  className={`flex cursor-pointer items-start justify-between gap-3 py-3.5 px-2 transition hover:bg-[#FAF9F6] ${
                    editingId === lot.id ? 'bg-[#FAF8F5]' : ''
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#18181B]">
                        {lot.grn_number}
                      </span>
                      {lot.heat_lot_no && (
                        <span className="rounded bg-[#F4F2ED] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#52525B]">
                          Heat {lot.heat_lot_no}
                        </span>
                      )}
                      {lot.po_number && (
                        <span className="text-xs font-medium text-[#18181B]">
                          · {lot.po_number}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#52525B]">
                      {lot.part_no || '—'} · {lot.material_grade || 'Material'} ·{' '}
                      {lot.supplier_name || 'Vendor'}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#71717A]">
                      <span>
                        Acc <strong className="text-emerald-700">{lot.accepted_qty}</strong> /{' '}
                        {lot.received_qty}
                        {lot.rejected_qty > 0 ? ` (Rej ${lot.rejected_qty})` : ''}
                      </span>
                      <span>· MTC {lot.mtc_verified ? '✓' : '—'}</span>
                      {lot.hardness_actual && <span>· {lot.hardness_actual}</span>}
                      <span>· {lot.received_date}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                        lot.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : lot.status === 'rejected'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {lot.status}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(lot);
                      }}
                      className="rounded-md p-1 text-[#A1A1AA] hover:bg-rose-50 hover:text-rose-600"
                      title="Delete GRN lot"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
