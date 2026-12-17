import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  PlayCircle,
  Sparkles,
  X,
} from 'lucide-react';

export interface DemoProgressState {
  hasDrawing: boolean;
  drawingName: string;
  isBusy: boolean;
  busyMsg: string | null;
  balloonCount: number;
  pfdStepCount: number;
  mappedBalloonCount: number;
  pfmeaCount: number;
  controlPlanCount: number;
  // Monotonic event counters so re-running the demo with existing data still auto-detects new actions
  drawingLoadCount: number;
  autoBalloonRunCount: number;
  pfdLoadCount: number;
  autoMapRunCount: number;
  pfmeaGenCount: number;
  exportCount: number;
}

export interface DemoStep {
  id: string;
  target: string; // matches [data-tour="<target>"]
  mobileTarget?: string;
  title: string;
  actionHint: string;
  description: string;
  tab?: 'drawing' | 'pfd' | 'pfmea_cp' | 'package' | 'kb' | 'compare';
  requireEditBar?: boolean;
  requireMetadata?: boolean;
  /** Returns true when the user completes this step's action relative to the snapshot taken when entering the step */
  detectCompleted?: (current: DemoProgressState, baseline: DemoProgressState) => boolean;
  completedBanner?: string;
  statusText?: (
    current: DemoProgressState,
    baseline: DemoProgressState
  ) => { done: boolean; busy?: boolean; label: string } | null;
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: 'upload-drawing',
    target: 'upload-drawing',
    title: 'Step 1: Upload Your Drawing',
    actionHint: 'Click "Upload PDF / PNG" (or pick from DesignDrawing/)',
    description:
      'Upload an engineering drawing (PDF, PNG, or JPG). As soon as your drawing finishes loading, this guide will automatically move to Step 2 (Auto-Balloon AI).',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
    detectCompleted: (cur, base) =>
      !cur.isBusy &&
      cur.hasDrawing &&
      (cur.drawingLoadCount > base.drawingLoadCount || (!base.hasDrawing && cur.hasDrawing)),
    completedBanner: 'Drawing uploaded! Moving to Auto-Balloon AI…',
    statusText: (cur, base) => {
      if (cur.isBusy) return { done: false, busy: true, label: cur.busyMsg || 'Loading drawing…' };
      const done =
        cur.hasDrawing &&
        (cur.drawingLoadCount > base.drawingLoadCount || (!base.hasDrawing && cur.hasDrawing));
      if (done) {
        return { done: true, label: `Uploaded: ${cur.drawingName || 'Drawing ready'} — advancing…` };
      }
      return { done: false, label: 'Waiting for you to upload or pick a drawing…' };
    },
  },
  {
    id: 'auto-balloon',
    target: 'auto-balloon',
    title: 'Step 2: Run Auto-Balloon AI',
    actionHint: 'Click "Auto-Balloon AI" in the top bar',
    description:
      'Click Auto-Balloon AI now. This guide stays with you while AI scans the drawing, detects all dimensions & tolerances, and automatically moves on once the balloons appear.',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
    detectCompleted: (cur, base) =>
      !cur.isBusy &&
      cur.balloonCount > 0 &&
      (cur.autoBalloonRunCount > base.autoBalloonRunCount || (base.balloonCount === 0 && cur.balloonCount > 0)),
    completedBanner: 'Auto-Balloon complete! Showing your results…',
    statusText: (cur, base) => {
      if (cur.isBusy) {
        return { done: false, busy: true, label: cur.busyMsg || 'Running Auto-Balloon AI…' };
      }
      const done =
        cur.balloonCount > 0 &&
        (cur.autoBalloonRunCount > base.autoBalloonRunCount || (base.balloonCount === 0 && cur.balloonCount > 0));
      if (done) {
        return { done: true, label: `Detected ${cur.balloonCount} dimensions — advancing…` };
      }
      return { done: false, label: 'Click Auto-Balloon AI above to detect dimensions' };
    },
  },
  {
    id: 'review-balloons',
    target: 'drawing-workspace',
    title: 'Step 3: Review & Edit Balloons / Dimensional Result',
    actionHint: 'Edit anything you want — drag, Delete key, Full Screen, or edit table',
    description:
      'Your ballooned drawing and Dimensional Result table are ready! Drag balloons to move them, click a balloon and press Delete on your keyboard to remove it, use Full Screen to inspect closely, or edit any spec/gauge. Click Next when you are ready for Process Flow.',
    tab: 'drawing',
    requireEditBar: false,
    requireMetadata: true,
    statusText: (cur) => ({
      done: cur.balloonCount > 0,
      label:
        cur.balloonCount > 0
          ? `${cur.balloonCount} balloons ready — make any edits, then click Next`
          : 'Review drawing & table, then click Next',
    }),
  },
  {
    id: 'upload-pfd',
    target: 'pfd-actions',
    mobileTarget: 'mobile-step-pfd',
    title: 'Step 4: Upload or Pick Process Flow (PFD)',
    actionHint: 'Upload a PFD file or choose a WM Industries Standard Template',
    description:
      'Load your manufacturing route by uploading a Process Flow file (PDF/PNG/XLSX) or picking a Standard Template. The demo automatically advances once operations are loaded.',
    tab: 'pfd',
    requireEditBar: false,
    requireMetadata: false,
    detectCompleted: (cur, base) =>
      !cur.isBusy &&
      cur.pfdStepCount > 0 &&
      (cur.pfdLoadCount > base.pfdLoadCount || (base.pfdStepCount === 0 && cur.pfdStepCount > 0)),
    completedBanner: 'Process Flow loaded! Moving to Balloon Mapping…',
    statusText: (cur, base) => {
      if (cur.isBusy) return { done: false, busy: true, label: cur.busyMsg || 'Loading PFD…' };
      const done =
        cur.pfdStepCount > 0 &&
        (cur.pfdLoadCount > base.pfdLoadCount || (base.pfdStepCount === 0 && cur.pfdStepCount > 0));
      if (done) {
        return { done: true, label: `${cur.pfdStepCount} operations loaded — advancing…` };
      }
      return { done: false, label: 'Waiting for PFD upload or template selection…' };
    },
  },
  {
    id: 'map-balloons',
    target: 'pfd-automap',
    mobileTarget: 'mobile-step-pfd',
    title: 'Step 5: Auto-Map Balloons to Operations',
    actionHint: 'Click "Auto-Map AI" to assign every balloon to its machining op',
    description:
      'Click Auto-Map AI (or assign operations manually) to link each dimension to its manufacturing step. The guide automatically advances once mapping finishes.',
    tab: 'pfd',
    requireEditBar: false,
    requireMetadata: false,
    detectCompleted: (cur, base) =>
      !cur.isBusy &&
      (cur.autoMapRunCount > base.autoMapRunCount ||
        (cur.balloonCount > 0 &&
          cur.mappedBalloonCount >= cur.balloonCount &&
          base.mappedBalloonCount < cur.balloonCount)),
    completedBanner: 'Balloons mapped! Moving to PFMEA & Control Plan…',
    statusText: (cur, base) => {
      if (cur.isBusy) return { done: false, busy: true, label: cur.busyMsg || 'Mapping balloons…' };
      const done =
        cur.autoMapRunCount > base.autoMapRunCount ||
        (cur.balloonCount > 0 &&
          cur.mappedBalloonCount >= cur.balloonCount &&
          base.mappedBalloonCount < cur.balloonCount);
      if (done) {
        return {
          done: true,
          label: `${cur.mappedBalloonCount}/${cur.balloonCount} balloons mapped — advancing…`,
        };
      }
      return {
        done: false,
        label: `${cur.mappedBalloonCount} / ${cur.balloonCount} balloons mapped — click Auto-Map AI`,
      };
    },
  },
  {
    id: 'pfmea-cp',
    target: 'pfmea-generate',
    mobileTarget: 'mobile-step-pfmea',
    title: 'Step 6: Generate PFMEA & Control Plan',
    actionHint: 'Click "Auto-Generate PFMEA & CP (Instant)" or "Tailor PFMEA with AI"',
    description:
      'Generate your PFMEA and Control Plan from the mapped operations. The guide automatically moves forward once your PFMEA & Control Plan rows are created.',
    tab: 'pfmea_cp',
    requireEditBar: false,
    requireMetadata: false,
    detectCompleted: (cur, base) =>
      !cur.isBusy &&
      cur.pfmeaGenCount > base.pfmeaGenCount &&
      (cur.pfmeaCount > 0 || cur.controlPlanCount > 0),
    completedBanner: 'PFMEA & Control Plan generated! Moving to Complete PPAP…',
    statusText: (cur, base) => {
      if (cur.isBusy) return { done: false, busy: true, label: cur.busyMsg || 'Generating PFMEA…' };
      const done =
        cur.pfmeaGenCount > base.pfmeaGenCount && (cur.pfmeaCount > 0 || cur.controlPlanCount > 0);
      if (done) {
        return {
          done: true,
          label: `${cur.pfmeaCount} PFMEA & ${cur.controlPlanCount} Control Plan rows — advancing…`,
        };
      }
      return {
        done: false,
        label: 'Click Auto-Generate PFMEA & CP (Instant) or Tailor with AI',
      };
    },
  },
  {
    id: 'complete-ppap',
    target: 'step-package',
    mobileTarget: 'mobile-step-package',
    title: 'Step 7: Review Complete PPAP (PSW / SPC / MSA)',
    actionHint: 'Verify PSW, SPC, MSA, Packaging & PPAP Index, then click Next',
    description:
      'Review your Part Submission Warrant (PSW), SPC Cp/Cpk capability, MSA Gage R&R, and Packaging sheet. Edit any fields if needed, then click Next to export.',
    tab: 'package',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'export-excel',
    target: 'export-excel',
    title: 'Step 8: Export Complete PPAP Excel (.xlsx)',
    actionHint: 'Click "Export Excel (.xlsx)" to download your full PPAP workbook',
    description:
      'Click Export Excel (.xlsx) in the top bar to download your complete multi-sheet Level-3 PPAP workbook. The demo finishes automatically once exported!',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
    detectCompleted: (cur, base) => cur.exportCount > base.exportCount,
    completedBanner: 'PPAP Excel exported! Demo complete!',
    statusText: (cur, base) =>
      cur.exportCount > base.exportCount
        ? { done: true, label: 'PPAP Excel exported! Finishing demo…' }
        : { done: false, label: 'Click Export Excel (.xlsx) above to complete' },
  },
];

interface Props {
  open: boolean;
  stepIndex: number;
  progress: DemoProgressState;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
  onPrepareStep: (step: DemoStep) => void;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const GuidedDemoTour: React.FC<Props> = ({
  open,
  stepIndex,
  progress,
  onStepChange,
  onClose,
  onPrepareStep,
}) => {
  const [rect, setRect] = useState<Rect | null>(null);
  const [minimized, setMinimized] = useState(false);
  const baselineRef = useRef<DemoProgressState>(progress);
  const autoAdvancedStepRef = useRef<number | null>(null);

  const step = DEMO_STEPS[stepIndex];

  // Snapshot progress baseline & prepare UI state when entering a new step
  useEffect(() => {
    if (!open || !step) return;
    baselineRef.current = { ...progress };
    autoAdvancedStepRef.current = null;
    onPrepareStep(step);
  }, [open, stepIndex]);

  // Auto-detect step completion and smoothly advance
  useEffect(() => {
    if (!open || !step || !step.detectCompleted) return;
    if (autoAdvancedStepRef.current === stepIndex) return;

    if (step.detectCompleted(progress, baselineRef.current)) {
      autoAdvancedStepRef.current = stepIndex;
      const timer = window.setTimeout(() => {
        if (stepIndex < DEMO_STEPS.length - 1) {
          onStepChange(stepIndex + 1);
        } else {
          onClose();
        }
      }, 1000);
      return () => window.clearTimeout(timer);
    }
  }, [open, stepIndex, step, progress, onStepChange, onClose]);

  // Measure target element for non-blocking highlight ring
  useLayoutEffect(() => {
    if (!open || !step) return;

    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isMobile = vw < 768;
      const selector =
        isMobile && step.mobileTarget
          ? `[data-tour="${step.mobileTarget}"]`
          : `[data-tour="${step.target}"]`;

      let el = document.querySelector(selector) as HTMLElement | null;
      if (!el && step.mobileTarget) {
        el = document.querySelector(`[data-tour="${step.target}"]`) as HTMLElement | null;
      }

      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const pad = 4;
          setRect({
            top: Math.max(2, r.top - pad),
            left: Math.max(2, r.left - pad),
            width: Math.min(vw - 4, r.width + pad * 2),
            height: Math.min(vh - 4, r.height + pad * 2),
          });
          return;
        }
      }
      setRect(null);
    };

    const t1 = window.setTimeout(measure, 80);
    const t2 = window.setTimeout(measure, 300);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [
    open,
    stepIndex,
    step,
    progress.hasDrawing,
    progress.balloonCount,
    progress.pfdStepCount,
    progress.drawingLoadCount,
    progress.autoBalloonRunCount,
  ]);

  if (!open || !step) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === DEMO_STEPS.length - 1;
  const status = step.statusText ? step.statusText(progress, baselineRef.current) : null;

  return (
    <>
      {/* Non-blocking glowing spotlight ring around the active target */}
      {rect && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            borderRadius: 10,
            transition: 'all 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="pointer-events-none fixed z-[60] ring-3 ring-blue-500 ring-offset-2 ring-offset-blue-200/70"
        />
      )}

      {/* Non-blocking Floating Interactive Demo Coach Card */}
      <aside
        role="region"
        aria-label="Interactive PPAP Guided Demo"
        className="fixed right-3 bottom-[72px] left-3 z-[65] sm:left-auto sm:w-[375px] md:right-5 md:bottom-5"
      >
        <div className="overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-2xl">
          {/* Compact Top Header */}
          <div className="flex items-center justify-between gap-2 bg-[#0F172A] px-3.5 py-2 text-white">
            <div className="flex min-w-0 items-center gap-2">
              <PlayCircle className="h-4 w-4 shrink-0 text-blue-400" />
              <span className="truncate text-xs font-bold">
                Live Demo · {stepIndex + 1} / {DEMO_STEPS.length}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setMinimized((m) => !m)}
                aria-label={minimized ? 'Expand demo guide' : 'Minimize demo guide'}
                className="rounded-md p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                {minimized ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close guided demo"
                className="rounded-md p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-1 w-full bg-slate-100">
            <div
              className="h-full bg-blue-600 transition-[width] duration-200"
              style={{ width: `${((stepIndex + 1) / DEMO_STEPS.length) * 100}%` }}
            />
          </div>

          {!minimized && (
            <div className="p-3.5">
              <h3 className="text-sm font-bold text-slate-900">{step.title}</h3>

              <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-blue-100 bg-blue-50/80 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800">
                <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-blue-600" />
                <span>{step.actionHint}</span>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-slate-600">{step.description}</p>

              {/* Live Step Status Pill */}
              {status && (
                <div
                  className={`mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                    status.done
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : status.busy
                        ? 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
                        : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                  }`}
                >
                  {status.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : status.busy ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
                  ) : (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                  )}
                  <span className="truncate">{status.label}</span>
                </div>
              )}

              {/* Navigation Footer */}
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-800"
                >
                  End demo
                </button>

                <div className="flex items-center gap-1.5">
                  {!isFirst && (
                    <button
                      type="button"
                      onClick={() => onStepChange(stepIndex - 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isLast) onClose();
                      else onStepChange(stepIndex + 1);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
                  >
                    {isLast ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Finish
                      </>
                    ) : (
                      <>
                        Next
                        <ArrowRight className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
