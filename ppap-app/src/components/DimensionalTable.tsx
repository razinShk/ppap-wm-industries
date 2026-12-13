import React from 'react';
import { Trash2, Plus } from 'lucide-react';
import type { BalloonItem } from '../types';

interface Props {
  balloons: BalloonItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<BalloonItem>) => void;
  onDelete: (id: string) => void;
  onAddRow: (isVisual: boolean) => void;
}

function isOutOfSpec(val: string, minVal: string, maxVal: string): boolean {
  const num = parseFloat(val);
  if (!Number.isFinite(num)) return false;
  const lo = parseFloat(minVal);
  const hi = parseFloat(maxVal);
  if (Number.isFinite(lo) && num < lo) return true;
  if (Number.isFinite(hi) && num > hi) return true;
  return false;
}

export const DimensionalTable: React.FC<Props> = ({
  balloons,
  selectedId,
  onSelect,
  onUpdate,
  onDelete,
  onAddRow,
}) => {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
        <div>
          <h2 className="text-sm font-bold text-slate-800">
            Dimensional Result <span className="font-normal text-slate-500">(HID-QA-F-02)</span>
          </h2>
          <p className="text-xs text-slate-500">
            {balloons.filter((b) => !b.isVisual).length} numbered balloons ·{' '}
            {balloons.filter((b) => b.isVisual).length} visual checks
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onAddRow(true)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Visual
          </button>
          <button
            type="button"
            onClick={() => onAddRow(false)}
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Dimension
          </button>
        </div>
      </div>

      {/* Accessible scrollable table region with sticky thead & sticky Balloon No column */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Dimensional Result Inspection Table"
        className="flex-1 overflow-auto"
      >
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead className="sticky top-0 z-20 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="sticky left-0 z-30 border-b border-r border-slate-200 bg-slate-100 px-2 py-2 text-center">
                No.
              </th>
              <th className="min-w-36 border-b border-r border-slate-200 px-2 py-2">Parameter</th>
              <th className="min-w-28 border-b border-r border-slate-200 px-2 py-2">Spec (mm)</th>
              <th className="min-w-16 border-b border-r border-slate-200 px-2 py-2">Min</th>
              <th className="min-w-16 border-b border-r border-slate-200 px-2 py-2">Max</th>
              <th className="min-w-36 border-b border-r border-slate-200 px-2 py-2">
                Measuring Method / LC
              </th>
              <th className="min-w-12 border-b border-r border-slate-200 px-2 py-2 text-center">CTQ</th>
              <th className="min-w-14 border-b border-r border-slate-200 px-1.5 py-2 text-center">Obs 1</th>
              <th className="min-w-14 border-b border-r border-slate-200 px-1.5 py-2 text-center">Obs 2</th>
              <th className="min-w-14 border-b border-r border-slate-200 px-1.5 py-2 text-center">Obs 3</th>
              <th className="min-w-14 border-b border-r border-slate-200 px-1.5 py-2 text-center">Obs 4</th>
              <th className="min-w-14 border-b border-r border-slate-200 px-1.5 py-2 text-center">Obs 5</th>
              <th className="border-b border-slate-200 px-2 py-2 text-center">Del</th>
            </tr>
          </thead>
          <tbody>
            {balloons.map((row) => {
              const isSel = row.id === selectedId;
              return (
                <tr
                  key={row.id}
                  onClick={() => onSelect(row.id)}
                  className={`transition ${
                    isSel
                      ? 'bg-blue-50/90'
                      : row.isVisual
                        ? 'bg-amber-50/30 hover:bg-amber-50/60'
                        : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 border-b border-r border-slate-200 px-2 py-1.5 text-center font-bold ${
                      isSel
                        ? 'bg-blue-600 text-white'
                        : row.isVisual
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-50 text-blue-700'
                    }`}
                  >
                    {row.balloonNo}
                  </th>
                  <td className="border-b border-r border-slate-200 p-1">
                    <div className="flex items-center gap-1">
                      <input
                        value={row.parameter}
                        onChange={(e) => onUpdate(row.id, { parameter: e.target.value })}
                        className="w-full rounded bg-transparent px-1.5 py-1 text-slate-800 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                      />
                      {row.needsVerification && (
                        <span
                          title={row.verificationNote || 'Uncertain symbol or tolerance — please verify manually'}
                          className="shrink-0 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-bold text-amber-800"
                        >
                          Verify
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="border-b border-r border-slate-200 p-1">
                    <input
                      value={row.specification}
                      onChange={(e) => onUpdate(row.id, { specification: e.target.value })}
                      className="w-full rounded bg-transparent px-1.5 py-1 font-mono text-slate-800 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </td>
                  <td className="border-b border-r border-slate-200 p-1">
                    <input
                      value={row.minVal}
                      onChange={(e) => onUpdate(row.id, { minVal: e.target.value })}
                      className="w-16 rounded bg-transparent px-1 py-1 text-center font-mono text-slate-700 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </td>
                  <td className="border-b border-r border-slate-200 p-1">
                    <input
                      value={row.maxVal}
                      onChange={(e) => onUpdate(row.id, { maxVal: e.target.value })}
                      className="w-16 rounded bg-transparent px-1 py-1 text-center font-mono text-slate-700 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </td>
                  <td className="border-b border-r border-slate-200 p-1">
                    <div className="flex flex-col gap-0.5">
                      <input
                        value={row.measuringMethod}
                        onChange={(e) => onUpdate(row.id, { measuringMethod: e.target.value })}
                        className="w-full rounded bg-transparent px-1 py-0.5 font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                      />
                      {!row.isVisual && (
                        <input
                          value={row.leastCount}
                          onChange={(e) => onUpdate(row.id, { leastCount: e.target.value })}
                          placeholder="LC: 0.01"
                          className="w-full rounded bg-slate-50 px-1 py-0.5 text-[10px] text-slate-500 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        />
                      )}
                    </div>
                  </td>
                  <td className="border-b border-r border-slate-200 p-1 text-center">
                    <input
                      value={row.ctq}
                      onChange={(e) => onUpdate(row.id, { ctq: e.target.value })}
                      placeholder="-"
                      className="w-10 rounded bg-transparent px-1 py-1 text-center font-bold text-rose-700 focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </td>
                  {[0, 1, 2, 3, 4].map((idx) => {
                    const val = row.obs[idx] || '';
                    const oos = !row.isVisual && isOutOfSpec(val, row.minVal, row.maxVal);
                    return (
                      <td
                        key={idx}
                        className={`border-b border-r border-slate-200 p-1 ${
                          oos ? 'bg-rose-100' : ''
                        }`}
                      >
                        <input
                          value={val}
                          onChange={(e) => {
                            const next: [string, string, string, string, string] = [...row.obs];
                            next[idx] = e.target.value;
                            onUpdate(row.id, { obs: next });
                          }}
                          className={`w-14 rounded bg-transparent px-1 py-1 text-center font-mono focus:bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none ${
                            oos ? 'font-bold text-rose-700' : 'text-slate-700'
                          }`}
                        />
                      </td>
                    );
                  })}
                  <td className="border-b border-slate-200 p-1 text-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(row.id);
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Delete row"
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
    </div>
  );
};
