import React, { useEffect, useMemo, useState } from 'react';
import { useAuth, useUser } from '@clerk/react';
import {
  Activity,
  Bot,
  Clock,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
  CheckCircle2,
  AlertCircle,
  Eye,
  X,
} from 'lucide-react';
import {
  fetchAdminDashboardData,
  isAdminEmail,
  type AdminDashboardPayload,
} from '../lib/adminTelemetry';

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export const AdminDashboardPanel: React.FC = () => {
  const { getToken } = useAuth();
  const { user } = useUser();
  const userEmail = user?.primaryEmailAddress?.emailAddress || '';

  const [subTab, setSubTab] = useState<'logins' | 'features' | 'ai' | 'ppaps'>('logins');
  const [data, setData] = useState<AdminDashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedAiLogId, setSelectedAiLogId] = useState<string | null>(null);
  const [inspectedDrawingId, setInspectedDrawingId] = useState<string | null>(null);
  const [inspectedReportId, setInspectedReportId] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Missing Clerk session token');
      const payload = await fetchAdminDashboardData(token);
      setData(payload);
    } catch (err: any) {
      setError(err?.message || 'Failed to load admin dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isAdminEmail(userEmail)) {
      loadDashboard();
    }
  }, [userEmail]);

  const featureTotals = useMemo(() => {
    const map = new Map<string, { featureName: string; seconds: number; events: number }>();
    for (const row of data?.featureUsage || []) {
      const cur = map.get(row.feature_name) || {
        featureName: row.feature_name,
        seconds: 0,
        events: 0,
      };
      cur.seconds += row.duration_seconds || 0;
      cur.events += 1;
      map.set(row.feature_name, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.seconds - a.seconds || b.events - a.events);
  }, [data]);

  const totalTrackedSeconds = useMemo(
    () => featureTotals.reduce((sum, f) => sum + f.seconds, 0),
    [featureTotals]
  );

  const selectedAiLog = useMemo(
    () => data?.aiLogs.find((l) => l.id === selectedAiLogId) || data?.aiLogs[0] || null,
    [data, selectedAiLogId]
  );

  const inspectedDrawing = useMemo(
    () => data?.savedDrawings.find((d) => d.id === inspectedDrawingId) || null,
    [data, inspectedDrawingId]
  );

  const inspectedDrawingBalloons = useMemo(
    () =>
      inspectedDrawingId
        ? (data?.savedBalloons || []).filter((b) => b.drawing_id === inspectedDrawingId)
        : [],
    [data, inspectedDrawingId]
  );

  const inspectedReport = useMemo(
    () => data?.generatedReports.find((r) => r.id === inspectedReportId) || null,
    [data, inspectedReportId]
  );

  if (!isAdminEmail(userEmail)) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-xs">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <h2 className="mt-3 text-base font-bold text-slate-900">Admin Access Restricted</h2>
          <p className="mt-1 text-xs text-slate-600">
            This dashboard is restricted to administrator account <strong>razinshk3133@gmail.com</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Top KPI & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Admin Operations &amp; Telemetry Dashboard
            </h2>
            <p className="text-xs text-slate-500">
              Signed in as <span className="font-mono font-semibold text-slate-700">{userEmail}</span> · Logins, feature time, AI payloads &amp; PPAP archive
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={loadDashboard}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Refresh Live Data
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase text-slate-400">Approved / Users</div>
          <div className="mt-0.5 text-lg font-bold text-slate-900">
            {loading && !data ? '…' : `${(data?.users || []).filter((u) => u.approved).length} / ${data?.users.length ?? 0}`}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase text-slate-400">Total Logins</div>
          <div className="mt-0.5 text-lg font-bold text-blue-700">
            {loading && !data ? '…' : data?.logins.length ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase text-slate-400">Tracked App Time</div>
          <div className="mt-0.5 text-lg font-bold text-emerald-700">
            {loading && !data ? '…' : formatDuration(totalTrackedSeconds)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase text-slate-400">AI Calls Logged</div>
          <div className="mt-0.5 text-lg font-bold text-slate-900">
            {loading && !data ? '…' : data?.aiLogs.length ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs">
          <div className="text-[10px] font-semibold uppercase text-slate-400">PPAPs &amp; Reports</div>
          <div className="mt-0.5 text-lg font-bold text-slate-900">
            {loading && !data ? '…' : (data?.savedDrawings.length ?? 0) + (data?.generatedReports.length ?? 0)}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-2xs">
        <button
          type="button"
          onClick={() => setSubTab('logins')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'logins' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Users className="h-3.5 w-3.5" />
          Logins &amp; Users ({data?.logins.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('features')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'features' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          Feature Usage &amp; Time ({data?.featureUsage.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('ai')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'ai' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          AI Requests &amp; Responses ({data?.aiLogs.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('ppaps')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            subTab === 'ppaps' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          PPAPs &amp; Reports ({(data?.savedDrawings.length ?? 0) + (data?.generatedReports.length ?? 0)})
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      {/* Main Content Area */}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        {subTab === 'logins' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Registered Users */}
            <div className="space-y-2 lg:col-span-5">
              <h3 className="text-sm font-bold text-slate-800">
                Registered Accounts &amp; OTP Approval
              </h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">User</th>
                      <th className="px-3 py-2">OTP Status</th>
                      <th className="px-3 py-2">Approved At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.users || []).map((u) => (
                      <tr key={u.clerk_user_id} className="border-t border-slate-100">
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{u.full_name || '—'}</div>
                          <div className="font-mono text-[11px] text-slate-500">{u.email}</div>
                        </td>
                        <td className="px-3 py-2">
                          {u.approved ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" /> Approved
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Pending OTP
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500">
                          {formatDateTime(u.approved_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Login Events */}
            <div className="space-y-2 lg:col-span-7">
              <h3 className="text-sm font-bold text-slate-800">All Login Sessions</h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">User</th>
                      <th className="px-3 py-2">Login Time</th>
                      <th className="px-3 py-2">Last Active</th>
                      <th className="px-3 py-2">Session</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.logins || []).map((ev) => {
                      const rawDurSec = Math.max(
                        0,
                        Math.round(
                          (new Date(ev.last_active_at).getTime() - new Date(ev.login_at).getTime()) / 1000
                        )
                      );
                      // Cap runaway background-tab sessions at 8h so overnight open tabs don't skew telemetry
                      const MAX_SESSION_SEC = 8 * 3600;
                      const isCapped = rawDurSec > MAX_SESSION_SEC;
                      const durSec = Math.min(rawDurSec, MAX_SESSION_SEC);
                      return (
                        <tr key={ev.id} className="border-t border-slate-100 hover:bg-slate-50">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{ev.full_name || '—'}</div>
                            <div className="font-mono text-[11px] text-slate-500">{ev.email}</div>
                          </td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">
                            {formatDateTime(ev.login_at)}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">
                            {formatDateTime(ev.last_active_at)}
                          </td>
                          <td
                            className="px-3 py-2 font-mono text-[11px] font-semibold text-blue-700"
                            title={isCapped ? `Raw tab open time: ${formatDuration(rawDurSec)} (capped at 8h idle)` : undefined}
                          >
                            {formatDuration(durSec)}{isCapped ? '+' : ''}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                ev.approved
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {ev.approved ? 'Verified' : 'OTP Gate'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {subTab === 'features' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Aggregated Time per Feature */}
            <div className="space-y-3 lg:col-span-5">
              <h3 className="text-sm font-bold text-slate-800">Time Spent by Feature</h3>
              <div className="space-y-2.5">
                {featureTotals.length === 0 ? (
                  <p className="text-xs text-slate-500">No feature telemetry recorded yet.</p>
                ) : (
                  featureTotals.map((f) => {
                    const pct =
                      totalTrackedSeconds > 0
                        ? Math.round((f.seconds / totalTrackedSeconds) * 100)
                        : 0;
                    return (
                      <div key={f.featureName} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-900">{f.featureName}</span>
                          <span className="font-mono font-bold text-blue-700">
                            {formatDuration(f.seconds)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="h-full rounded-full bg-blue-600"
                            style={{ width: `${Math.max(pct, 3)}%` }}
                          />
                        </div>
                        <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                          <span>{f.events} logged events</span>
                          <span>{pct}% of tracked time</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Raw Feature Usage Feed */}
            <div className="space-y-2 lg:col-span-7">
              <h3 className="text-sm font-bold text-slate-800">Feature Activity Stream</h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Time</th>
                      <th className="px-3 py-2">User</th>
                      <th className="px-3 py-2">Feature</th>
                      <th className="px-3 py-2">Action / Part</th>
                      <th className="px-3 py-2 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.featureUsage || []).map((u) => (
                      <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-3 py-2 text-[11px] text-slate-500">
                          {formatDateTime(u.created_at)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-700">{u.email}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{u.feature_name}</td>
                        <td className="px-3 py-2 text-[11px] text-slate-600">
                          {u.action_detail || '—'}
                          {u.part_no ? ` · Part ${u.part_no}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] font-semibold text-emerald-700">
                          {u.duration_seconds > 0 ? formatDuration(u.duration_seconds) : 'Action'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {subTab === 'ai' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* AI Call List */}
            <div className="space-y-2 lg:col-span-6">
              <h3 className="text-sm font-bold text-slate-800">AI Calls Sent for Reports</h3>
              <div className="max-h-[540px] overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2">Timestamp</th>
                      <th className="px-2.5 py-2">Feature &amp; Model</th>
                      <th className="px-2.5 py-2">Part</th>
                      <th className="px-2.5 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.aiLogs || []).map((log) => {
                      const active = selectedAiLog?.id === log.id;
                      return (
                        <tr
                          key={log.id}
                          onClick={() => setSelectedAiLogId(log.id)}
                          className={`cursor-pointer border-t border-slate-100 ${
                            active ? 'bg-blue-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-2.5 py-2 text-[11px] text-slate-500">
                            <div>{formatDateTime(log.created_at)}</div>
                            <div className="font-mono text-[10px]">{log.email}</div>
                          </td>
                          <td className="px-2.5 py-2">
                            <div className="font-semibold text-slate-900">{log.feature_name}</div>
                            <div className="font-mono text-[10px] text-blue-700">
                              {log.ai_model} · {log.endpoint}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-[11px] text-slate-700">
                            {log.part_no || log.part_name || '—'}
                          </td>
                          <td className="px-2.5 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                log.status === 'succeeded'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {log.status}
                              {log.duration_ms ? ` · ${(log.duration_ms / 1000).toFixed(1)}s` : ''}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Selected AI Request & Response Inspector */}
            <div className="space-y-3 lg:col-span-6">
              <h3 className="text-sm font-bold text-slate-800">AI Request &amp; Response Inspector</h3>
              {!selectedAiLog ? (
                <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                  Select an AI log row on the left to inspect its request payload and full AI response.
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div>
                      <div className="font-bold text-slate-900">{selectedAiLog.feature_name}</div>
                      <div className="font-mono text-[11px] text-blue-700">
                        Model: {selectedAiLog.ai_model} · Function: {selectedAiLog.endpoint}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-600">
                      {selectedAiLog.duration_ms ? `${selectedAiLog.duration_ms} ms` : ''}
                    </span>
                  </div>

                  {selectedAiLog.error_message && (
                    <div className="rounded border border-rose-200 bg-rose-50 p-2 font-mono text-[11px] text-rose-800">
                      Error: {selectedAiLog.error_message}
                    </div>
                  )}

                  <div>
                    <div className="mb-1 text-[10px] font-bold uppercase text-slate-500">
                      Request Sent
                    </div>
                    <pre className="max-h-36 overflow-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-800">
                      {JSON.stringify(selectedAiLog.request_summary, null, 2)}
                    </pre>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-bold uppercase text-slate-500">
                      AI Response Received
                    </div>
                    <pre className="max-h-72 overflow-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-800">
                      {JSON.stringify(selectedAiLog.response_summary, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {subTab === 'ppaps' && (
          <div className="space-y-6">
            {/* Exported PPAP Packages */}
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-800">
                Exported PPAP Packages ({data?.generatedReports.length ?? 0})
              </h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Exported At</th>
                      <th className="px-3 py-2">User</th>
                      <th className="px-3 py-2">File &amp; Part</th>
                      <th className="px-3 py-2 text-center">Sheets</th>
                      <th className="px-3 py-2 text-center">Balloons</th>
                      <th className="px-3 py-2 text-center">Ops / FMEA / CP</th>
                      <th className="px-3 py-2 text-center">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.generatedReports || []).map((rep) => (
                      <tr key={rep.id} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-3 py-2 text-[11px] text-slate-500">
                          {formatDateTime(rep.created_at)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-700">{rep.email}</td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{rep.file_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {rep.part_no || '—'} · {rep.part_name || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-blue-700">
                          {rep.sheet_count}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">{rep.balloon_count}</td>
                        <td className="px-3 py-2 text-center font-mono">
                          {rep.process_step_count} / {rep.pfmea_count} / {rep.control_plan_count}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setInspectedReportId(rep.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="h-3 w-3" /> View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Saved PPAP Drawings in Supabase */}
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-800">
                Saved PPAP Drawings ({data?.savedDrawings.length ?? 0})
              </h3>
              <div className="overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Part No &amp; Name</th>
                      <th className="px-3 py-2">Drawing File</th>
                      <th className="px-3 py-2">Customer / Material</th>
                      <th className="px-3 py-2">Updated</th>
                      <th className="px-3 py-2 text-center">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.savedDrawings || []).map((d) => (
                      <tr key={d.id} className="border-t border-slate-100 hover:bg-slate-50">
                        <td className="px-3 py-2">
                          <div className="font-bold text-slate-900">
                            {d.part_no || '—'} (Rev {d.drawing_rev || '00'})
                          </div>
                          <div className="text-[11px] text-slate-600">{d.part_name || '—'}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-700">{d.file_name}</td>
                        <td className="px-3 py-2 text-[11px] text-slate-600">
                          <div>{d.customer_name}</div>
                          <div>{d.material}</div>
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500">
                          {formatDateTime(d.updated_at)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setInspectedDrawingId(d.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="h-3 w-3" /> View Balloons
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Saved Drawing Balloons Inspector Modal */}
      {inspectedDrawing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setInspectedDrawingId(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  PPAP Drawing: {inspectedDrawing.part_no} — {inspectedDrawing.part_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {inspectedDrawing.file_name} · {inspectedDrawingBalloons.length} characteristics
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedDrawingId(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-[10px] font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">Bal#</th>
                    <th className="px-2 py-1.5">Parameter</th>
                    <th className="px-2 py-1.5">Specification</th>
                    <th className="px-2 py-1.5">Min / Max</th>
                    <th className="px-2 py-1.5">Method</th>
                    <th className="px-2 py-1.5">CTQ</th>
                    <th className="px-2 py-1.5">Operation</th>
                  </tr>
                </thead>
                <tbody>
                  {inspectedDrawingBalloons.map((b) => (
                    <tr key={b.id} className="border-t border-slate-100">
                      <td className="px-2 py-1.5 font-mono font-bold text-blue-700">{b.balloon_no}</td>
                      <td className="px-2 py-1.5 font-medium text-slate-800">{b.parameter}</td>
                      <td className="px-2 py-1.5 font-mono">{b.specification}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-600">
                        {b.min_val} / {b.max_val}
                      </td>
                      <td className="px-2 py-1.5">{b.measuring_method}</td>
                      <td className="px-2 py-1.5 font-bold text-rose-700">{b.ctq}</td>
                      <td className="px-2 py-1.5 text-slate-600">
                        {b.operation_no ? `Op ${b.operation_no} — ${b.operation_name}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Exported PPAP Report Inspector Modal */}
      {inspectedReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setInspectedReportId(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{inspectedReport.file_name}</h3>
                <p className="text-xs text-slate-500">
                  {inspectedReport.part_no} · {inspectedReport.part_name} · Exported by {inspectedReport.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedReportId(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <pre className="overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                {JSON.stringify(inspectedReport.summary, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
