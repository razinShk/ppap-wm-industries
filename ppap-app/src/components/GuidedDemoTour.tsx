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
  autoAdvanceWhen?: (p: DemoProgressState) => boolean;
  statusText?: (p: DemoProgressState) => { done: boolean; busy?: boolean; label: string } | null;
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: 'upload-drawing',
    target: 'upload-drawing',
    title: 'Step 1: Upload Your Drawing',
    actionHint: 'Click "Upload PDF / PNG" (or pick from DesignDrawing/)',
    description:
      'Start by uploading an engineering drawing (PDF, PNG, or JPG). The demo stays right here with you and moves to the next step automatically once your drawing loads.',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
    autoAdvanceWhen: (p) => p.hasDrawing && !p.isBusy,
    statusText: (p) =>
      p.hasDrawing
        ? { done: true, label: `Loaded: ${p.drawingName || 'Drawing ready'}` }
        : { done: false, label: 'Waiting for drawing upload…' },
  },
  {
    id: 'auto-balloon',
    target: 'auto-balloon',
    title: 'Step 2: Run Auto-Balloon AI',
    actionHint: 'Click "Auto-Balloon AI" to detect dimensions & place balloons',
    description:
      'Click Auto-Balloon AI in the top bar. Stay right here while AI reads the drawing, detects every dimension & tolerance, and populates the Dimensional Result table.',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
    autoAdvanceWhen: (p) => p.balloonCount > 0 && !p.isBusy,
    statusText: (p) => {
      if (p.isBusy) {
        return { done: false, busy: true, label: p.busyMsg || 'Running Auto-Balloon AI…' };
      }
      if (p.balloonCount > 0) {
        return { done: true, label: `Detected ${p.balloonCount} numbered dimensions!` };
      }
      return { done: false, label: 'Click Auto-Balloon AI above to run' };
    },
  },
  {
    id: 'review-balloons',
    target: 'drawing-workspace',
    title: 'Step 3: Review & Edit Balloons / Dimensional Result',
    actionHint: 'Drag balloons, press Delete on keyboard to remove, or edit table rows',
    description:
      'Your ballooned drawing and Dimensional Result table are ready! Check every callout — you can drag balloons to reposition, click any balloon and press Delete on your keyboard to remove it, open Full Screen, or edit any spec/gauge in the table. Click Next when you are happy with it.',
    tab: 'drawing',
    requireEditBar: false,
    requireMetadata: true,
    statusText: (p) => ({
      done: p.balloonCount > 0,
      label:
        p.balloonCount > 0
          ? `${p.balloonCount} balloons ready — edit anything or click Next`
          : 'Review drawing & dimensional table, then click Next',
    }),
  },
  {
    id: 'upload-pfd',
    target: 'pfd-actions',
    mobileTarget: 'mobile-step-pfd',
    title: 'Step 4: Upload or Pick Process Flow (PFD)',
    actionHint: 'Upload your PFD file or pick a WM Industries template',
    description:
      'Now load your manufacturing route: upload a Process Flow file (PDF/PNG/XLSX) or pick a Standard Template from the top bar. This automatically feeds PFMEA and Control Plan.',
    tab: 'pfd',
    requireEditBar: false,
    requireMetadata: false,
    autoAdvanceWhen: (p) => p.pfdStepCount > 0 && !p.isBusy,
    statusText: (p) =>
      p.pfdStepCount > 0
        ? { done: true, label: `${p.pfdStepCount} process operations loaded!` }
        : { done: false, label: 'Waiting for PFD template or upload…' },
  },
  {
    id: 'map-balloons',
    target: 'pfd-automap',
    mobileTarget: 'mobile-step-pfd',
    title: 'Step 5: Map Balloons to Operations',
    actionHint: 'Click "Auto-Map AI" to link every balloon to its operation',
    description:
      'Click Auto-Map AI (or select operations manually on the right) so every ballooned dimension is assigned to the exact machining operation that produces it.',
    tab: 'pfd',
    requireEditBar: false,
    requireMetadata: false,
    autoAdvanceWhen: (p) => p.balloonCount > 0 && p.mappedBalloonCount >= p.balloonCount && !p.isBusy,
    statusText: (p) => {
      if (p.isBusy) return { done: false, busy: true, label: p.busyMsg || 'Mapping balloons…' };
      const allMapped = p.balloonCount > 0 && p.mappedBalloonCount >= p.balloonCount;
      return {
        done: allMapped,
        label: `${p.mappedBalloonCount} / ${p.balloonCount} balloons mapped to operations`,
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
      'Generate your PFMEA and Control Plan from the mapped operations and WM Industries Knowledge Base. Switch between PFMEA and Control Plan tabs to edit any row.',
    tab: 'pfmea_cp',
    requireEditBar: false,
    requireMetadata: false,
    statusText: (p) => {
      if (p.isBusy) return { done: false, busy: true, label: p.busyMsg || 'Generating PFMEA…' };
      const ready = p.pfmeaCount > 0 && p.controlPlanCount > 0;
      return {
        done: ready,
        label: ready
          ? `${p.pfmeaCount} PFMEA & ${p.controlPlanCount} Control Plan rows ready`
          : 'Click Auto-Generate or Tailor with AI above',
      };
    },
  },
  {
    id: 'complete-ppap',
    target: 'step-package',
    mobileTarget: 'mobile-step-package',
    title: 'Step 7: Review Complete PPAP (PSW / SPC / MSA)',
    actionHint: 'Verify PSW, SPC, MSA, Packaging & PPAP Index',
    description:
      'Review your Part Submission Warrant (PSW), SPC Cp/Cpk capability, MSA Gage R&R, and Packaging details. Update any fields if needed, then click Next to export.',
    tab: 'package',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'export-excel',
    target: 'export-excel',
    title: 'Step 8: Save & Export Complete PPAP (.xlsx)',
    actionHint: 'Click "Export Excel (.xlsx)" to download your full PPAP workbook',
    description:
      'You are done! Click Export Excel (.xlsx) to download the complete multi-sheet Level-3 PPAP workbook, or export Ballooned PDF / PNG and Save to History.',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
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
  const autoAdvancedStepRef = useRef<number | null>(null);
  const enteredWithDoneRef = useRef<boolean>(false);

  const step = DEMO_STEPS[stepIndex];

  // Prepare UI state when entering a new step
  useEffect(() => {
    if (!open || !step) return;
    autoAdvancedStepRef.current = null;
    enteredWithDoneRef.current = Boolean(step.autoAdvanceWhen?.(progress));
    onPrepareStep(step);
  }, [open, stepIndex]);

  // Auto-advance when the user completes an action during the step
  useEffect(() => {
    if (!open || !step || !step.autoAdvanceWhen) return;
    if (enteredWithDoneRef.current) return; // Don't auto-skip if already satisfied before entering
    if (autoAdvancedStepRef.current === stepIndex) return;

    if (step.autoAdvanceWhen(progress)) {
      autoAdvancedStepRef.current = stepIndex;
      const timer = window.setTimeout(() => {
        if (stepIndex < DEMO_STEPS.length - 1) {
          onStepChange(stepIndex + 1);
        }
      }, 900);
      return () => window.clearTimeout(timer);
    }
  }, [open, stepIndex, step, progress, onStepChange]);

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
  }, [open, stepIndex, step, progress.hasDrawing, progress.balloonCount, progress.pfdStepCount]);

  if (!open || !step) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === DEMO_STEPS.length - 1;
  const status = step.statusText ? step.statusText(progress) : null;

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
        className="fixed right-3 bottom-[72px] left-3 z-[65] sm:left-auto sm:w-[370px] md:right-5 md:bottom-5"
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
