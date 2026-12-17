import React, { useEffect, useLayoutEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  PlayCircle,
  Sparkles,
  X,
} from 'lucide-react';

export interface DemoStep {
  id: string;
  target: string; // matches [data-tour="<target>"]
  mobileTarget?: string; // optional fallback target on < 768px
  title: string;
  actionHint: string; // short "Click this..." instruction
  description: string;
  tab?: 'drawing' | 'pfd' | 'pfmea_cp' | 'package' | 'kb' | 'compare';
  requireEditBar?: boolean;
  requireMetadata?: boolean;
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: 'edit-bar',
    target: 'edit-bar-area',
    title: '1. Collapsible Edit Bar',
    actionHint: 'Click anywhere on the top bar to open or close tools',
    description:
      'All drawing upload, AI auto-ballooning, save, history, and export controls live in this collapsible top bar. Click anywhere along the top handle or the center arrow whenever you need more workspace.',
    tab: 'drawing',
    requireEditBar: false,
  },
  {
    id: 'upload',
    target: 'upload-drawing',
    title: '2. Upload or Pick a Drawing',
    actionHint: 'Click "Upload PDF / PNG" or choose a sample drawing',
    description:
      'Start every PPAP by uploading an engineering drawing (PDF, PNG, or JPG) or picking a file from your DesignDrawing folder.',
    tab: 'drawing',
    requireEditBar: true,
  },
  {
    id: 'auto-balloon',
    target: 'auto-balloon',
    title: '3. Run Auto-Balloon AI',
    actionHint: 'Choose Single Pass / Deep Scan, then click "Auto-Balloon AI"',
    description:
      'The AI detects every dimension, GD&T tolerance, and title-block field, then places collision-free numbered balloons on your drawing and fills the Dimensional Result table automatically.',
    tab: 'drawing',
    requireEditBar: true,
  },
  {
    id: 'metadata',
    target: 'metadata-bar',
    title: '4. Verify Part Info & General Tolerance',
    actionHint: 'Check Part No., Part Name, Rev., and toggle General Tol',
    description:
      'Review the auto-extracted header details here. Toggle the green General Tol pill to automatically apply standard ± tolerances to untoleranced dimensions.',
    tab: 'drawing',
    requireEditBar: false,
    requireMetadata: true,
  },
  {
    id: 'drawing-workspace',
    target: 'step-drawing',
    mobileTarget: 'mobile-step-drawing',
    title: '5. Step 1 — Drawing & Dimensional Table',
    actionHint: 'Drag balloons on the drawing & edit rows in the table',
    description:
      'Click any balloon to highlight its row, drag balloons to reposition them, or tap "Add Balloon" to place a manual callout. All edits sync live across the entire PPAP.',
    tab: 'drawing',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'pfd',
    target: 'step-pfd',
    mobileTarget: 'mobile-step-pfd',
    title: '6. Step 2 — Process Flow & Op Mapping',
    actionHint: 'Load a PFD template, then click "Auto-Map AI"',
    description:
      'Choose a WM Industries Process Flow template (or upload your own PFD), then run Auto-Map AI to link every ballooned dimension to the exact CNC/machining operation that produces it.',
    tab: 'pfd',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'pfmea',
    target: 'step-pfmea',
    mobileTarget: 'mobile-step-pfmea',
    title: '7. Step 3 — PFMEA & Control Plan',
    actionHint: 'Click "Auto-Generate PFMEA & CP" or "Tailor PFMEA with AI"',
    description:
      'Instantly cascade your Process Flow and mapped balloons into a complete PFMEA and Control Plan with gauges, sample sizes, and reaction plans—then fine-tune any row directly.',
    tab: 'pfmea_cp',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'package',
    target: 'step-package',
    mobileTarget: 'mobile-step-package',
    title: '8. Step 4 — Complete PPAP Package',
    actionHint: 'Review PSW, SPC, MSA, Packaging & PPAP Index',
    description:
      'Verify your Part Submission Warrant (PSW), SPC Cp/Cpk studies, MSA Gage R&R, and Packaging sheet before final sign-off.',
    tab: 'package',
    requireEditBar: false,
    requireMetadata: false,
  },
  {
    id: 'export',
    target: 'export-excel',
    title: '9. Save & Export Complete Excel (.xlsx)',
    actionHint: 'Click "Export Excel (.xlsx)" to download your PPAP',
    description:
      'Download the formatted multi-sheet Excel PPAP workbook, ballooned PDF, or PNG anytime. Use "Save" and "History" to keep and restore previous parts.',
    tab: 'drawing',
    requireEditBar: true,
    requireMetadata: false,
  },
];

interface Props {
  open: boolean;
  stepIndex: number;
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
  onStepChange,
  onClose,
  onPrepareStep,
}) => {
  const [rect, setRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ w: 1200, h: 800 });

  const step = DEMO_STEPS[stepIndex];

  // Prepare UI state (switch tab / open edit bar / open metadata) whenever step changes
  useEffect(() => {
    if (!open || !step) return;
    onPrepareStep(step);
  }, [open, stepIndex]);

  // Measure target element after UI settles + on resize/scroll
  useLayoutEffect(() => {
    if (!open || !step) return;

    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ w: vw, h: vh });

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
          const pad = 6;
          setRect({
            top: Math.max(4, r.top - pad),
            left: Math.max(4, r.left - pad),
            width: Math.min(vw - 8, r.width + pad * 2),
            height: Math.min(vh - 8, r.height + pad * 2),
          });
          return;
        }
      }
      setRect(null);
    };

    const t1 = window.setTimeout(measure, 60);
    const t2 = window.setTimeout(measure, 240);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, stepIndex, step]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        if (stepIndex < DEMO_STEPS.length - 1) onStepChange(stepIndex + 1);
        else onClose();
      } else if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) onStepChange(stepIndex - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stepIndex, onStepChange, onClose]);

  if (!open || !step) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === DEMO_STEPS.length - 1;
  const isMobile = viewport.w < 768;

  // Compute smart card placement on desktop so it never covers the spotlighted target
  let cardStyle: React.CSSProperties = {};
  if (isMobile) {
    // On mobile, dock cleanly above the bottom nav (or near top if target is in the bottom nav)
    const targetNearBottom = rect && rect.top > viewport.h * 0.6;
    cardStyle = targetNearBottom
      ? { top: 16, left: 12, right: 12 }
      : { bottom: 76, left: 12, right: 12 };
  } else if (rect) {
    const cardW = 360;
    const cardH = 235;
    const spaceBelow = viewport.h - (rect.top + rect.height);
    const spaceRight = viewport.w - (rect.left + rect.width);

    if (spaceBelow >= cardH + 20) {
      cardStyle = {
        top: rect.top + rect.height + 14,
        left: Math.max(16, Math.min(viewport.w - cardW - 16, rect.left)),
        width: cardW,
      };
    } else if (spaceRight >= cardW + 24) {
      cardStyle = {
        top: Math.max(16, Math.min(viewport.h - cardH - 16, rect.top)),
        left: rect.left + rect.width + 16,
        width: cardW,
      };
    } else {
      cardStyle = {
        top: Math.max(16, rect.top - cardH - 14),
        left: Math.max(16, Math.min(viewport.w - cardW - 16, rect.left)),
        width: cardW,
      };
    }
  } else {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: Math.min(360, viewport.w - 24),
    };
  }

  return (
    <div
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive App Guided Demo"
    >
      {/* Dimmed Backdrop (clicks outside do not accidentally trigger background buttons) */}
      {rect ? (
        <div
          className="pointer-events-auto fixed inset-0"
          onClick={onClose}
        >
          {/* Spotlight Cutout Box */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              borderRadius: 12,
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.62)',
              transition: 'all 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="pointer-events-none ring-2 ring-blue-400 ring-offset-2 ring-offset-white/90"
          />
        </div>
      ) : (
        <div className="fixed inset-0 bg-slate-900/60" onClick={onClose} />
      )}

      {/* Floating Guide Card */}
      <div
        style={cardStyle}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-[75] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700">
            <PlayCircle className="h-3.5 w-3.5" />
            <span>
              Interactive Demo · {stepIndex + 1} / {DEMO_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guided demo"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-blue-600 transition-[width] duration-200"
            style={{ width: `${((stepIndex + 1) / DEMO_STEPS.length) * 100}%` }}
          />
        </div>

        <h3 className="mt-3 text-sm font-bold text-slate-900">{step.title}</h3>

        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-blue-100 bg-blue-50/70 px-2.5 py-1 text-[11px] font-semibold text-blue-800">
          <Sparkles className="h-3 w-3 shrink-0 text-blue-600" />
          <span>{step.actionHint}</span>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-slate-600">{step.description}</p>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-800"
          >
            Skip tour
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
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
            >
              {isLast ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Finish Demo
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
    </div>
  );
};
