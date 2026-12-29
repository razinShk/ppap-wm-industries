const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const ADMIN_EMAILS = new Set([
  'razinshk3133@gmail.com',
  'razinshaikh3133@gmail.com',
]);

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.has(email.trim().toLowerCase());
}

type TokenGetter = () => Promise<string | null>;

let currentTokenGetter: TokenGetter | null = null;
let currentEmail = '';

export function configureTelemetryAuth(getToken: TokenGetter, email: string) {
  currentTokenGetter = getToken;
  currentEmail = (email || '').trim().toLowerCase();
}

export async function getClerkSessionToken(): Promise<string | null> {
  if (!currentTokenGetter) return null;
  try {
    return await currentTokenGetter();
  } catch {
    return null;
  }
}

async function callDashboardEdge(
  payload: Record<string, any>,
  explicitToken?: string
): Promise<any> {
  const token = explicitToken || (currentTokenGetter ? await currentTokenGetter() : null);
  if (!token) return null;

  const res = await fetch(`${supabaseUrl}/functions/v1/ppap-admin-dashboard`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Dashboard service error (${res.status})`);
  }
  return json;
}

export async function logLoginEvent(
  token: string,
  opts: { email: string; fullName: string; approved: boolean }
): Promise<string | null> {
  try {
    const res = await callDashboardEdge(
      {
        action: 'log_login',
        email: opts.email,
        fullName: opts.fullName,
        approved: opts.approved,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      },
      token
    );
    return res?.loginEventId || null;
  } catch {
    return null;
  }
}

export async function heartbeatLoginEvent(
  token: string,
  loginEventId: string,
  approved?: boolean
): Promise<void> {
  try {
    await callDashboardEdge(
      {
        action: 'heartbeat_login',
        loginEventId,
        approved,
      },
      token
    );
  } catch {
    // non-fatal
  }
}

export function logFeatureUsage(opts: {
  featureName: string;
  actionDetail?: string;
  durationSeconds?: number;
  partNo?: string;
  metadata?: Record<string, any>;
}) {
  if (!currentTokenGetter) return;
  void callDashboardEdge({
    action: 'log_feature',
    email: currentEmail,
    featureName: opts.featureName,
    actionDetail: opts.actionDetail,
    durationSeconds: opts.durationSeconds ?? 0,
    partNo: opts.partNo,
    metadata: opts.metadata,
  }).catch(() => {});
}

export function logAiCall(opts: {
  featureName: string;
  aiModel: string;
  endpoint: string;
  partNo?: string;
  partName?: string;
  requestSummary?: Record<string, any>;
  responseSummary?: Record<string, any>;
  status: 'succeeded' | 'failed';
  errorMessage?: string;
  durationMs?: number;
}) {
  if (!currentTokenGetter) return;
  void callDashboardEdge({
    action: 'log_ai',
    email: currentEmail,
    ...opts,
  }).catch(() => {});
}

export function logGeneratedReport(opts: {
  partNo?: string;
  partName?: string;
  fileName: string;
  sheetCount: number;
  balloonCount: number;
  processStepCount: number;
  pfmeaCount: number;
  controlPlanCount: number;
  summary?: Record<string, any>;
}) {
  if (!currentTokenGetter) return;
  void callDashboardEdge({
    action: 'log_report',
    email: currentEmail,
    ...opts,
  }).catch(() => {});
}

export interface AdminDashboardPayload {
  users: Array<{
    clerk_user_id: string;
    email: string;
    full_name: string | null;
    approved: boolean;
    approved_at: string | null;
    created_at: string;
  }>;
  logins: Array<{
    id: string;
    clerk_user_id: string;
    email: string;
    full_name: string | null;
    approved: boolean;
    user_agent: string | null;
    login_at: string;
    last_active_at: string;
  }>;
  featureUsage: Array<{
    id: string;
    clerk_user_id: string;
    email: string;
    feature_name: string;
    action_detail: string | null;
    duration_seconds: number;
    part_no: string | null;
    metadata: Record<string, any> | null;
    created_at: string;
  }>;
  aiLogs: Array<{
    id: string;
    clerk_user_id: string;
    email: string;
    feature_name: string;
    ai_model: string;
    endpoint: string;
    part_no: string | null;
    part_name: string | null;
    request_summary: Record<string, any> | null;
    response_summary: Record<string, any> | null;
    status: string;
    error_message: string | null;
    duration_ms: number | null;
    created_at: string;
  }>;
  generatedReports: Array<{
    id: string;
    clerk_user_id: string;
    email: string;
    part_no: string | null;
    part_name: string | null;
    file_name: string;
    sheet_count: number;
    balloon_count: number;
    process_step_count: number;
    pfmea_count: number;
    control_plan_count: number;
    summary: Record<string, any> | null;
    created_at: string;
  }>;
  savedDrawings: Array<{
    id: string;
    file_name: string;
    part_no: string;
    part_name: string;
    model_no: string;
    drawing_rev: string;
    customer_name: string;
    supplier_name: string;
    material: string;
    weight_kg: string;
    status: string;
    created_at: string;
    updated_at: string;
  }>;
  savedBalloons: Array<{
    id: string;
    drawing_id: string;
    balloon_no: string;
    parameter: string;
    specification: string;
    min_val: string;
    max_val: string;
    measuring_method: string;
    ctq: string;
    operation_no: string;
    operation_name: string;
    is_visual: boolean;
  }>;
}

export async function fetchAdminDashboardData(token: string): Promise<AdminDashboardPayload> {
  return await callDashboardEdge({ action: 'get_dashboard' }, token);
}
