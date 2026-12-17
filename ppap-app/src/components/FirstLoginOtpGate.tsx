import React, { useEffect, useId, useRef, useState } from 'react';
import { UserButton, useAuth, useClerk, useUser } from '@clerk/react';
import { KeyRound, Loader2, MailCheck, Send, ShieldCheck, LogOut, AlertCircle } from 'lucide-react';
import { callAdminOtpFunction } from '../lib/supabase';

interface Props {
  initialPendingOtp?: boolean;
  adminEmail: string;
  onApproved: () => void;
}

export const FirstLoginOtpGate: React.FC<Props> = ({
  initialPendingOtp = false,
  adminEmail,
  onApproved,
}) => {
  const { getToken } = useAuth();
  const { user } = useUser();
  const { signOut } = useClerk();

  const otpInputId = useId();
  const hintId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [otpSent, setOtpSent] = useState(initialPendingOtp);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(
    initialPendingOtp ? `Enter the 6-digit approval code sent to ${adminEmail}.` : null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const userEmail = user?.primaryEmailAddress?.emailAddress || '';
  const userName = user?.fullName || user?.firstName || userEmail || 'Workspace User';

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function handleSendOtp() {
    setErrorMsg(null);
    setStatusMsg(null);
    setSending(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const res = await callAdminOtpFunction(token, {
        action: 'send_otp',
        email: userEmail,
        fullName: userName,
      });
      if (res.approved) {
        onApproved();
        return;
      }
      setOtpSent(true);
      setCooldown(res.cooldownSeconds ?? 25);
      setStatusMsg(res.message || `6-digit approval OTP sent to ${res.adminEmail || adminEmail}.`);
      window.setTimeout(() => inputRef.current?.focus(), 50);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not send OTP. Please try again.');
    } finally {
      setSending(false);
    }
  }

  function handleBlurValidate() {
    const trimmed = code.trim();
    if (trimmed.length > 0 && !/^\d{6}$/.test(trimmed)) {
      setErrorMsg('Enter all 6 numeric digits from the administrator approval email.');
    }
  }

  function handleCodeInput(val: string) {
    const digitsOnly = val.replace(/[^\d]/g, '').slice(0, 6);
    setCode(digitsOnly);
    if (errorMsg && (/^\d{6}$/.test(digitsOnly) || digitsOnly.length === 0)) {
      setErrorMsg(null);
    }
  }

  async function handleVerifySubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleaned = code.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setErrorMsg('Please enter a valid 6-digit numeric OTP code.');
      inputRef.current?.focus();
      return;
    }

    setErrorMsg(null);
    setVerifying(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const res = await callAdminOtpFunction(token, {
        action: 'verify_otp',
        code: cleaned,
        email: userEmail,
        fullName: userName,
      });
      if (res.approved) {
        onApproved();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'OTP verification failed. Please check the code and try again.');
      inputRef.current?.focus();
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-xs font-black text-white">
              PP
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">WM Industries · AI PPAP Suite</div>
              <div className="text-[11px] text-slate-500">First-Time Account Activation</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <UserButton />
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Main Verification Card */}
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-6 py-10">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <KeyRound className="h-5 w-5" />
          </div>

          <h1 className="mt-4 text-xl font-bold text-slate-900">
            First-time login approval required
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Signed in as <strong className="text-slate-900">{userName}</strong>
            {userEmail ? ` (${userEmail})` : ''}. To enter the PPAP dashboard for the first time, generate a one-time approval code sent to{' '}
            <strong className="font-mono text-slate-900">{adminEmail}</strong>.
          </p>

          {/* Step 1: Generate / Send OTP */}
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                <div className="font-semibold text-slate-800">Administrator OTP recipient</div>
                <div className="mt-0.5 font-mono text-slate-700">{adminEmail}</div>
              </div>
              <button
                type="button"
                disabled={sending || cooldown > 0}
                onClick={handleSendOtp}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {sending
                  ? 'Sending OTP…'
                  : cooldown > 0
                    ? `Resend in ${cooldown}s`
                    : otpSent
                      ? 'Resend OTP'
                      : 'Generate & Send OTP'}
              </button>
            </div>
          </div>

          {/* Live Status / Error Feedback */}
          {statusMsg && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
            >
              <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div
              id={errorId}
              role="alert"
              aria-live="assertive"
              className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 2: Single-Field Accessible OTP Form (Modern Web Guidance compliant) */}
          <form
            action="/verify-otp"
            method="POST"
            onSubmit={handleVerifySubmit}
            className="mt-5 space-y-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={otpInputId} className="text-sm font-semibold text-slate-900">
                6-digit approval code <span aria-hidden="true" className="text-rose-600">*</span>
              </label>
              <p id={hintId} className="text-xs text-slate-500">
                Enter the 6-digit numeric OTP delivered to {adminEmail}. Required only once for new accounts.
              </p>
              <input
                ref={inputRef}
                type="text"
                id={otpInputId}
                name="otp"
                value={code}
                onChange={(e) => handleCodeInput(e.target.value)}
                onBlur={handleBlurValidate}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                pattern="\d{6}"
                maxLength={6}
                aria-invalid={errorMsg ? 'true' : undefined}
                aria-describedby={errorMsg ? `${hintId} ${errorId}` : hintId}
                required
                className="mt-1 min-h-12 w-full rounded-lg border border-slate-400 bg-white px-3.5 py-2.5 text-center font-mono text-xl font-bold tracking-[0.35em] text-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={verifying}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {verifying ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {verifying ? 'Verifying code…' : 'Verify OTP & Enter PPAP Dashboard'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
};
