import React, { useEffect, useRef, useState } from 'react';
import { useAuth, useUser } from '@clerk/react';
import { Loader2 } from 'lucide-react';
import App from '../App';
import { LandingPage } from './LandingPage';
import { FirstLoginOtpGate } from './FirstLoginOtpGate';
import { WorkerPortalView } from './WorkerPortalView';
import { callAdminOtpFunction } from '../lib/supabase';
import { fetchMfgWhoAmI, type MfgWorker } from '../lib/factoryOsApi';
import {
  configureTelemetryAuth,
  heartbeatLoginEvent,
  logLoginEvent,
} from '../lib/adminTelemetry';

const ADMIN_OTP_EMAIL = 'razinshaikh3133@gmail.com';

export const AuthShell: React.FC = () => {
  const { isLoaded: authLoaded, isSignedIn, userId, getToken } = useAuth();
  const { isLoaded: userLoaded, user } = useUser();

  const [checkingAccess, setCheckingAccess] = useState(false);
  const [approvedUserId, setApprovedUserId] = useState<string | null>(null);
  const [workerPortal, setWorkerPortal] = useState<{ companyKey: string; worker: MfgWorker } | null>(null);
  const [hasPendingOtp, setHasPendingOtp] = useState(false);
  const [adminEmail, setAdminEmail] = useState(ADMIN_OTP_EMAIL);
  const [checkedUserId, setCheckedUserId] = useState<string | null>(null);
  const loginEventIdRef = useRef<string | null>(null);
  const loggedUserIdRef = useRef<string | null>(null);
  const verifySeqRef = useRef(0);
  const getTokenRef = useRef(getToken);
  const userRef = useRef(user);
  getTokenRef.current = getToken;
  userRef.current = user;

  useEffect(() => {
    if (!authLoaded || !userLoaded || !isSignedIn || !userId) return;
    const email = user?.primaryEmailAddress?.emailAddress || '';
    configureTelemetryAuth(() => getTokenRef.current(), email);
  }, [authLoaded, userLoaded, isSignedIn, userId, user]);

  useEffect(() => {
    if (!authLoaded || !userLoaded || !isSignedIn || !userId) {
      loginEventIdRef.current = null;
      loggedUserIdRef.current = null;
      return;
    }
    const timer = window.setInterval(async () => {
      if (!loginEventIdRef.current) return;
      const token = await getTokenRef.current().catch(() => null);
      if (token) {
        await heartbeatLoginEvent(token, loginEventIdRef.current, approvedUserId === userId);
      }
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [authLoaded, userLoaded, isSignedIn, userId, approvedUserId]);

  useEffect(() => {
    if (!authLoaded || !userLoaded) return;
    if (!isSignedIn || !userId) {
      setApprovedUserId(null);
      setWorkerPortal(null);
      setCheckedUserId(null);
      setHasPendingOtp(false);
      setCheckingAccess(false);
      return;
    }

    if (approvedUserId === userId || checkedUserId === userId) return;

    const uid: string = userId;
    const seq = ++verifySeqRef.current;

    async function verifyFirstLoginStatus() {
      setCheckingAccess(true);
      try {
        let token: string | null = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          token = await getTokenRef.current().catch(() => null);
          if (token || verifySeqRef.current !== seq) break;
          await new Promise((r) => setTimeout(r, 300));
        }

        if (verifySeqRef.current !== seq) return;
        if (!token) {
          setCheckedUserId(uid);
          return;
        }

        const curUser = userRef.current;
        const email = curUser?.primaryEmailAddress?.emailAddress || '';
        const fullName = curUser?.fullName || curUser?.firstName || '';

        const [res, who] = await Promise.all([
          callAdminOtpFunction(token, {
            action: 'check_status',
            email,
            fullName,
          }).catch(() => ({ approved: false, hasPendingOtp: false, adminEmail: ADMIN_OTP_EMAIL })),
          fetchMfgWhoAmI({ token, email, fullName }).catch(() => ({
            approved: false,
            role: 'guest' as const,
            companyKey: '',
            worker: null,
          })),
        ]);
        if (verifySeqRef.current !== seq) return;

        if (res.adminEmail) setAdminEmail(res.adminEmail);
        setHasPendingOtp(Boolean(res.hasPendingOtp));

        // If company owner added this email as an Operator, auto-approve & route straight to Worker Portal
        const isOperatorWorker = Boolean(who.approved && who.worker && who.role === 'operator');
        if (isOperatorWorker && who.worker) {
          setWorkerPortal({ companyKey: who.companyKey, worker: who.worker });
        } else {
          setWorkerPortal(null);
        }

        const isApprovedNow = Boolean(res.approved || who.approved);
        if (isApprovedNow) {
          setApprovedUserId(uid);
          if (window.location.hash.includes('sign-')) {
            history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        }
        if (loggedUserIdRef.current !== uid) {
          loggedUserIdRef.current = uid;
          void logLoginEvent(token, {
            email,
            fullName,
            approved: isApprovedNow,
          }).then((evId) => {
            if (evId) loginEventIdRef.current = evId;
          });
        }
        setCheckedUserId(uid);
      } catch {
        if (verifySeqRef.current === seq) {
          setCheckedUserId(uid);
        }
      } finally {
        if (verifySeqRef.current === seq) {
          setCheckingAccess(false);
        }
      }
    }

    verifyFirstLoginStatus();
  }, [authLoaded, userLoaded, isSignedIn, userId, approvedUserId, checkedUserId]);

  // 1. Always wait for Clerk SDK hydration before trusting auth state
  if (!authLoaded || !userLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-700">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          <span>Loading workspace authentication…</span>
        </div>
      </div>
    );
  }

  // 2. Signed-out visitors see the Landing Page & Clerk Sign-In
  if (!isSignedIn || !userId) {
    return <LandingPage />;
  }

  // 3. Checking first-time approval status in Supabase
  if (checkingAccess || (checkedUserId !== userId && approvedUserId !== userId)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-700">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          <span>Verifying workspace access…</span>
        </div>
      </div>
    );
  }

  // 4. First-time account login must verify the OTP sent to razinshaikh3133@gmail.com
  if (approvedUserId !== userId) {
    return (
      <FirstLoginOtpGate
        initialPendingOtp={hasPendingOtp}
        adminEmail={adminEmail}
        onApproved={async () => {
          setApprovedUserId(userId);
          if (loginEventIdRef.current) {
            const token = await getToken().catch(() => null);
            if (token) await heartbeatLoginEvent(token, loginEventIdRef.current, true);
          }
          if (window.location.hash.includes('sign-')) {
            history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        }}
      />
    );
  }

  // 5a. Company-invited Shop-Floor Operator lands directly in the locked Worker Portal
  if (workerPortal) {
    return (
      <WorkerPortalView
        companyKey={workerPortal.companyKey}
        worker={workerPortal.worker}
      />
    );
  }

  // 5b. Verified Owner / Engineer account enters the full PPAP & Factory OS Dashboard
  return <App />;
};
