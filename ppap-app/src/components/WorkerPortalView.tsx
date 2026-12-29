import React, { useEffect, useState } from 'react';
import { UserButton } from '@clerk/react';
import { AlertCircle, CheckCircle2, Factory, Loader2, RefreshCw } from 'lucide-react';
import {
  fetchFactoryOsState,
  type FactoryOsState,
  type MfgWorker,
} from '../lib/factoryOsApi';
import { ShopFloorStation } from './ShopFloorStation';

interface WorkerPortalViewProps {
  companyKey: string;
  worker: MfgWorker;
}

const EMPTY_HEADER = {
  partNo: '',
  partName: '',
  modelNo: '',
  drawingRev: '',
  revDate: '',
  customerName: '',
  supplierName: '',
  supplierCode: '',
  material: '',
  weightKg: '',
  generalTolDistance: 0.25,
  generalTolAngle: 0.5,
  qty: '',
  inspectionDate: '',
  notes: [],
};

export const WorkerPortalView: React.FC<WorkerPortalViewProps> = ({ companyKey, worker }) => {
  const [state, setState] = useState<FactoryOsState>({
    machines: [],
    purchaseOrders: [],
    workOrders: [],
    scheduleSlots: [],
    workerLogs: [],
    benchmarks: [],
    workers: [],
  });
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const companyDisplay =
    companyKey === 'wm_industries' ? 'WM Industries' : companyKey.replace(/^user:/, '');

  function showToast(msg: string) {
    setError(null);
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  }

  async function refresh() {
    setLoading(true);
    try {
      const data = await fetchFactoryOsState(companyKey);
      setState(data);
      if (!selectedSlotId && data.scheduleSlots.length > 0) {
        const me = worker.worker_name.trim().toLowerCase();
        const myFirst = data.scheduleSlots.find(
          (s) =>
            s.status !== 'completed' &&
            (s.assigned_worker || '').trim().toLowerCase().includes(me)
        );
        const anyFirst = data.scheduleSlots.find((s) => s.status !== 'completed') || data.scheduleSlots[0];
        if (myFirst || anyFirst) setSelectedSlotId((myFirst || anyFirst).id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load assigned shop-floor jobs');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyKey]);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-gradient-to-br from-[#FAF7F2] via-[#F6F0E7] to-[#EFE7DA] text-[#1C1917]">
      {/* Minimal Worker Portal Header */}
      <header className="shrink-0 border-b border-white/80 bg-white/75 px-4 py-2.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#C26D3A] to-[#D9824E] text-white shadow-sm">
              <Factory className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-bold text-[#1C1917]">
                  {companyDisplay} · Shop-Floor Operator Portal
                </h1>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  {worker.worker_name}
                  {worker.primary_machine_code ? ` · ${worker.primary_machine_code}` : ''}
                </span>
              </div>
              <p className="text-[11px] text-[#78716C]">
                Direct Operator View — Assigned Jobs, Machine Timer &amp; Hourly CTQ Checks
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#57534E] hover:bg-stone-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <UserButton />
          </div>
        </div>
      </header>

      {/* Live Toast / Error Strip */}
      {(toast || error) && (
        <div className="mx-auto mt-2 w-full max-w-7xl px-4">
          {error ? (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : toast ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{toast}</span>
            </div>
          ) : null}
        </div>
      )}

      {/* Main Shop-Floor Station */}
      <main className="min-h-0 flex-1 overflow-y-auto p-3 md:p-5">
        <div className="mx-auto max-w-7xl">
          {loading && state.scheduleSlots.length === 0 ? (
            <div className="flex h-64 items-center justify-center gap-2 text-sm font-semibold text-[#78716C]">
              <Loader2 className="h-5 w-5 animate-spin text-[#C26D3A]" />
              Loading your assigned shop-floor jobs…
            </div>
          ) : (
            <ShopFloorStation
              companyKey={companyKey}
              companyName={companyDisplay}
              currentUserName={worker.worker_name}
              lockedWorkerMode={true}
              state={state}
              selectedSlotId={selectedSlotId}
              onSelectSlotId={setSelectedSlotId}
              activeHeader={EMPTY_HEADER}
              activeControlPlanRows={[]}
              onRefresh={refresh}
              onSlotStatusSynced={(slotId, status) => {
                setState((prev) => ({
                  ...prev,
                  scheduleSlots: prev.scheduleSlots.map((s) =>
                    s.id === slotId ? { ...s, status } : s
                  ),
                }));
              }}
              onToast={showToast}
              onError={(m) => setError(m)}
            />
          )}
        </div>
      </main>
    </div>
  );
};
