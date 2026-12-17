import React, { useEffect, useState } from 'react';
import { SignIn, SignUp } from '@clerk/react';
import {
  Crosshair,
  GitBranch,
  ShieldCheck,
  FileSpreadsheet,
  Database,
  GitCompare,
  Lock,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react';

type AuthMode = 'landing' | 'sign-in' | 'sign-up';

function detectInitialAuthMode(): AuthMode {
  if (typeof window === 'undefined') return 'landing';
  const h = window.location.hash || '';
  const q = window.location.search || '';
  if (h.includes('sign-up')) return 'sign-up';
  if (h.includes('sign-in') || h.includes('sso-callback') || q.includes('__clerk')) return 'sign-in';
  return 'landing';
}

const CAPABILITIES = [
  {
    icon: Crosshair,
    title: 'Hybrid Vision Auto-Ballooning',
    description:
      'Renders CAD PDFs at high DPI, extracts dimensions, GD&T frames, threads, surface finish, and CTQ markers, and places collision-free numbered balloons across blueprint whitespace.',
  },
  {
    icon: GitBranch,
    title: 'Process Flow & Drawing-Aware Routing',
    description:
      'Loads shop-floor machining routes for Base Eyes, Rod Eyes, and Trunnions and maps each ballooned feature directly to the CNC, HMC, VMC, or heat-treatment operation that produces it.',
  },
  {
    icon: ShieldCheck,
    title: 'Cascaded PFMEA & Control Plan',
    description:
      'Generates 1-to-1 AIAG 4M PFMEA and 15-column Control Plans populated with inserts, speeds, feeds, hourly CTQ sampling, reaction plans, and live Checking Aid gauge verification.',
  },
  {
    icon: FileSpreadsheet,
    title: '14-Sheet Level-3 PPAP Workbook',
    description:
      'Exports complete customer-ready .xlsx packages: INDEX, Design Record with embedded ballooned drawing, PFD, PFMEA, Control Plan, 50-piece SPC, Gage R&R MSA 1–3, HID-QA-F-02 Dimensional Result, Checking Aids, Packaging, and PSW.',
  },
  {
    icon: Database,
    title: 'Live Plant Knowledge Base',
    description:
      'Centralizes calibrated metrology instruments (WMI/CA/01) with automatic due-date checks, NABL laboratory credentials, FMEA failure libraries, and standard CNC/HMC tooling parameters.',
  },
  {
    icon: GitCompare,
    title: 'Manual PPAP Benchmark Compare',
    description:
      'Audits generated dimensional tables, CTQ classifications, and process routes side-by-side against reference quality workbooks before customer submission.',
  },
];

const WORKBOOK_SHEETS = [
  'INDEX',
  'Design Record',
  'Process Flow',
  'PFMEA',
  'Control Plan',
  'SPC (50-Pc)',
  'MSA 1 · 2 · 3',
  'Dimensional Result',
  'Qualified Lab',
  'Checking Aid',
  'Packaging Std',
  'PSW Warrant',
];

export const LandingPage: React.FC = () => {
  const [mode, setMode] = useState<AuthMode>(() => detectInitialAuthMode());

  useEffect(() => {
    function onHashChange() {
      const h = window.location.hash || '';
      if (h.includes('sign-up')) setMode('sign-up');
      else if (h.includes('sign-in') || h.includes('sso-callback')) setMode('sign-in');
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function openSignIn() {
    window.location.hash = '/sign-in';
    setMode('sign-in');
  }

  function openSignUp() {
    window.location.hash = '/sign-up';
    setMode('sign-up');
  }

  function backToLanding() {
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setMode('landing');
  }

  if (mode === 'sign-in' || mode === 'sign-up') {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
            <button
              type="button"
              onClick={backToLanding}
              className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to overview
            </button>
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-xs font-black text-white">
                PP
              </div>
              <span className="text-sm font-bold text-slate-900">WM Industries · AI PPAP Suite</span>
            </div>
          </div>
        </header>

        <main className="mx-auto grid w-full max-w-5xl flex-1 grid-cols-1 items-center gap-10 px-6 py-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              {mode === 'sign-in' ? 'Sign in to PPAP Workspace' : 'Create your workspace account'}
            </h1>
            <p className="text-sm leading-relaxed text-slate-600">
              Continue with your Google / Gmail account or email address. First-time accounts complete a one-time administrator OTP verification before entering the engineering dashboard.
            </p>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-2xs">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>Sign in with any Google or Gmail account via Clerk</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <span>
                  First-time login requires a one-time approval OTP sent to{' '}
                  <strong className="font-mono text-slate-900">razinshaikh3133@gmail.com</strong>
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>Once verified once, future sign-ins enter the PPAP workspace directly</span>
              </div>
            </div>

            <div className="text-xs text-slate-600">
              {mode === 'sign-in' ? (
                <>
                  New to the workspace?{' '}
                  <button
                    type="button"
                    onClick={openSignUp}
                    className="font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={openSignIn}
                    className="font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800"
                  >
                    Sign in instead
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex justify-center lg:col-span-7">
            {mode === 'sign-in' ? (
              <SignIn routing="hash" signUpUrl="#/sign-up" />
            ) : (
              <SignUp routing="hash" signInUrl="#/sign-in" />
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-700 text-sm font-black text-white">
              PP
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">WM Industries</div>
              <div className="text-xs text-slate-500">AI PPAP &amp; Auto-Ballooning Suite</div>
            </div>
          </div>

          <nav aria-label="Primary" className="hidden items-center gap-6 text-sm text-slate-600 md:flex">
            <a href="#capabilities" className="transition-colors hover:text-slate-900">
              Capabilities
            </a>
            <a href="#workflow" className="transition-colors hover:text-slate-900">
              Workflow
            </a>
            <a href="#security" className="transition-colors hover:text-slate-900">
              Access control
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={openSignIn}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={openSignUp}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800"
            >
              Get started
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section — fits cleanly inside 1280 x 800 without scrolling */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 px-6 py-12 lg:grid-cols-12 lg:py-16">
          <div className="space-y-6 lg:col-span-6">
            <h1
              className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-[2.6rem] lg:leading-[1.15]"
              style={{ overflowWrap: 'break-word', minWidth: 0 }}
            >
              Engineering drawings to Level-3 PPAP workbooks in minutes.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-slate-600">
              Auto-balloon CAD PDFs, route characteristics to CNC and HMC operations, and export complete 14-sheet AIAG PPAP packages for WM Industries.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={openSignIn}
                className="rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-800"
              >
                Sign in with Google or Gmail
              </button>
              <button
                type="button"
                onClick={openSignUp}
                className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100"
              >
                Create account
              </button>
            </div>
          </div>

          {/* Product Workbench Preview */}
          <div className="min-w-0 lg:col-span-6">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Part 84101200 — BASE EYE Ø197 × Ø265 × Ø65 (MC)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    End-to-end traceability from CAD callout to Control Plan &amp; HID-QA-F-02
                  </div>
                </div>
                <span className="rounded-md bg-emerald-100 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-800">
                  Level 3 Ready
                </span>
              </div>

              <div className="mt-4 space-y-2.5 text-xs">
                <div className="grid grid-cols-12 items-center rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <span className="col-span-2 font-mono font-bold text-blue-700">[#5] CTQ</span>
                  <span className="col-span-4 font-semibold text-slate-800">Cross Bore ID Ø65.1 +0.1/0</span>
                  <span className="col-span-3 text-slate-600">Op 30 · HMC Boring</span>
                  <span className="col-span-3 text-right font-mono text-slate-700">Bore Gauge (1/Hr)</span>
                </div>
                <div className="grid grid-cols-12 items-center rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <span className="col-span-2 font-mono font-bold text-blue-700">[#8] CTQ</span>
                  <span className="col-span-4 font-semibold text-slate-800">C-Bore ID Ø197 +0.1/0</span>
                  <span className="col-span-3 text-slate-600">Op 20 · CNC Turning</span>
                  <span className="col-span-3 text-right font-mono text-slate-700">TNMG 0.4 · 1/Hr</span>
                </div>
                <div className="grid grid-cols-12 items-center rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <span className="col-span-2 font-mono font-bold text-slate-700">[#18]</span>
                  <span className="col-span-4 font-semibold text-slate-800">Center Distance 105 ±0.25</span>
                  <span className="col-span-3 text-slate-600">Op 30 · HMC Milling</span>
                  <span className="col-span-3 text-right font-mono text-slate-700">NNMU 0.8 · Height</span>
                </div>
              </div>

              <div className="mt-4 border-t border-slate-200 pt-3">
                <div className="mb-2 text-[11px] font-semibold text-slate-600">
                  Generated Workbook Tabs (14 Sheets)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WORKBOOK_SHEETS.map((sheet) => (
                    <span
                      key={sheet}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                    >
                      {sheet}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Grid */}
      <section id="capabilities" className="mx-auto max-w-6xl px-6 py-14">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Built for precision machining quality teams
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Every stage connects deterministic engineering tolerance rules with your live plant metrology and tooling registry.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <article
                key={cap.title}
                className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-base font-bold text-slate-900">{cap.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{cap.description}</p>
              </article>
            );
          })}
        </div>
      </section>

      {/* 4-Step PPAP Pipeline & First-Time OTP Security */}
      <section id="workflow" className="border-t border-slate-200 bg-white">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-6 py-14 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Four-stage guided PPAP workflow
            </h2>
            <ol className="mt-4 space-y-3 text-sm">
              <li className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="font-bold text-slate-900">1. Drawing &amp; Auto-Ballooning</div>
                <p className="mt-1 text-slate-600">
                  Upload a customer drawing PDF or pick from DesignDrawing/, extract title-block metadata and tolerances, and adjust balloon positions interactively.
                </p>
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="font-bold text-slate-900">2. Process Flow &amp; Operation Mapping</div>
                <p className="mt-1 text-slate-600">
                  Select a standard WM Industries machining template or upload an existing PFD, then map every ballooned characteristic to its manufacturing operation.
                </p>
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="font-bold text-slate-900">3. PFMEA &amp; Control Plan Review</div>
                <p className="mt-1 text-slate-600">
                  Cascade tooling inserts, RPM, feeds, sampling frequencies, and 4M failure modes automatically, with live Checking Aid gauge cross-checks.
                </p>
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="font-bold text-slate-900">4. Complete Level-3 Package Export</div>
                <p className="mt-1 text-slate-600">
                  Paste optional 5-piece dimensional observations, SPC, or Gage R&amp;R trials and export the complete 14-sheet Excel submission package.
                </p>
              </li>
            </ol>
          </div>

          <div id="security" className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-slate-900 p-6 text-white">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-600 text-white">
                <Lock className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-xl font-bold">Verified workspace access</h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Sign in easily with Google or Gmail through Clerk. To protect confidential customer drawings and PPAP records, first-time account sign-ins require a one-time approval OTP sent directly to the plant administrator.
              </p>

              <ul className="mt-5 space-y-2.5 text-xs text-slate-200">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>Google &amp; Gmail OAuth authentication powered by Clerk</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>First-login approval OTP delivered to administrator inbox</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>One-time activation — instant dashboard entry on return visits</span>
                </li>
              </ul>

              <div className="mt-6">
                <button
                  type="button"
                  onClick={openSignIn}
                  className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
                >
                  Sign in to enter dashboard
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-xs text-slate-500">
          <div>WM Industries · Production Part Approval Process (AIAG 4th Edition)</div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={openSignIn}
              className="font-semibold text-slate-700 hover:text-slate-900"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={openSignUp}
              className="font-semibold text-slate-700 hover:text-slate-900"
            >
              Create account
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
