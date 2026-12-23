import React, { useEffect, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  PlusCircle,
  Eye,
  EyeOff,
  RotateCcw,
  RotateCw,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Undo2,
  Redo2,
  Keyboard,
  X,
  Trash2,
} from 'lucide-react';
import type { BalloonItem, RenderedDrawing } from '../types';
import { nearestEdgePoint } from '../lib/balloonPlacer';

interface Props {
  drawing: RenderedDrawing | null;
  balloons: BalloonItem[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMoveBalloon: (id: string, xNorm: number, yNorm: number) => void;
  onMoveStart?: () => void;
  onMoveEnd?: () => void;
  onAddBalloonAt: (xNorm: number, yNorm: number) => void;
  onRotateDrawing: (angleDeg: 90 | -90 | 180) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onDeleteSelected?: () => void;
  pageCount?: number;
  activePageIndex?: number;
  onSelectPage?: (idx: number) => void;
  balloonScale?: number;
  onChangeBalloonScale?: (scale: number) => void;
}

export const BalloonCanvas: React.FC<Props> = ({
  drawing,
  balloons,
  selectedId,
  onSelect,
  onMoveBalloon,
  onMoveStart,
  onMoveEnd,
  onAddBalloonAt,
  onRotateDrawing,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onDeleteSelected,
  pageCount = 1,
  activePageIndex = 0,
  onSelectPage,
  balloonScale = 1,
  onChangeBalloonScale,
}) => {
  const [zoom, setZoom] = useState(1);
  const [addMode, setAddMode] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );
  const [showBoxes, setShowBoxes] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!drawing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (showShortcuts) {
          setShowShortcuts(false);
        } else if (addMode) {
          setAddMode(false);
        } else if (isFullScreen) {
          setIsFullScreen(false);
        } else if (selectedId) {
          onSelect(null);
        }
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'a') {
        e.preventDefault();
        setAddMode((v) => !v);
      } else if (lower === 'f') {
        e.preventDefault();
        setIsFullScreen((fs) => !fs);
      } else if (lower === 'b') {
        e.preventDefault();
        setShowBoxes((v) => !v);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoom((z) => Math.max(0.6, +(z - 0.25).toFixed(2)));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawing, isFullScreen, addMode, showShortcuts, selectedId, onSelect]);

  const numbered = balloons.filter(
    (b) => !b.isVisual && b.balloonX != null && b.balloonY != null && (b.pageIndex ?? 0) === activePageIndex
  );

  function clientToNorm(clientX: number, clientY: number): { x: number; y: number } | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = Math.max(10, Math.min(990, ((clientX - rect.left) / rect.width) * 1000));
    const y = Math.max(10, Math.min(990, ((clientY - rect.top) / rect.height) * 1000));
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!draggingId) return;
    const pt = clientToNorm(e.clientX, e.clientY);
    if (pt) onMoveBalloon(draggingId, pt.x, pt.y);
  }

  function handlePointerUp() {
    if (draggingId) {
      setDraggingId(null);
      onMoveEnd?.();
    }
  }

  function handleSvgClick(e: React.MouseEvent<SVGSVGElement>) {
    if (!addMode) return;
    const pt = clientToNorm(e.clientX, e.clientY);
    if (pt) {
      onAddBalloonAt(pt.x, pt.y);
      setAddMode(false);
    }
  }

  if (!drawing) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="text-base font-semibold text-slate-700">No Engineering Drawing Loaded</p>
        <p className="mt-1 max-w-md text-sm text-slate-500">
          Upload a <strong>PDF</strong> or <strong>PNG</strong> drawing above, or select one directly from your local{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">DesignDrawing/</code> folder.
        </p>
      </div>
    );
  }

  const aspect = drawing.height / drawing.width;
  const viewH = Math.round(1000 * aspect);
  const toSvgY = (normY: number) => (normY / 1000) * viewH;
  const clampedScale = Math.max(0.4, Math.min(1.5, balloonScale));
  const baseRadius = Math.max(12, Math.min(18, viewH * 0.019));
  const radius = Math.max(5, +(baseRadius * clampedScale).toFixed(2));

  return (
    <div
      className={
        isFullScreen
          ? 'fixed inset-0 z-50 flex flex-col overflow-hidden bg-slate-100'
          : 'flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-xs'
      }
    >
      {/* Collapsible Canvas Toolbar */}
      <div className="border-b border-slate-200 bg-white">
        {toolsOpen ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.25).toFixed(2)))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="min-w-11 rounded px-1 py-0.5 text-center text-xs font-semibold text-slate-600 hover:bg-slate-100"
                title="Click to reset zoom to 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsFullScreen((fs) => !fs)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                  isFullScreen
                    ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={isFullScreen ? 'Exit full screen (Esc)' : 'Open drawing in full screen'}
              >
                {isFullScreen ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5" />
                    Exit Full Screen
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5" />
                    Full Screen
                  </>
                )}
              </button>

              <div className="mx-1 hidden h-4 w-px bg-slate-200 sm:block" />

              <button
                type="button"
                onClick={() => onRotateDrawing(-90)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Rotate 90° counter-clockwise before running AI"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                -90°
              </button>
              <button
                type="button"
                onClick={() => onRotateDrawing(90)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Rotate 90° clockwise before running AI"
              >
                <RotateCw className="h-3.5 w-3.5" />
                +90°
              </button>
              <button
                type="button"
                onClick={() => onRotateDrawing(180)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Rotate 180° before running AI"
              >
                180°
              </button>

              {onChangeBalloonScale && (
                <>
                  <div className="mx-1 hidden h-4 w-px bg-slate-200 sm:block" />
                  <div
                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50"
                    title="Adjust balloon circle & number size (40%–150%)"
                  >
                    <span className="px-1.5 text-[11px] font-semibold text-slate-500">Size</span>
                    <button
                      type="button"
                      disabled={clampedScale <= 0.4}
                      onClick={() => onChangeBalloonScale(Math.max(0.4, +(clampedScale - 0.1).toFixed(2)))}
                      className="border-l border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      title="Decrease balloon size"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeBalloonScale(1)}
                      className="min-w-10 border-l border-slate-200 bg-white px-1.5 py-1 text-center text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      title="Click to reset balloon size to 100%"
                    >
                      {Math.round(clampedScale * 100)}%
                    </button>
                    <button
                      type="button"
                      disabled={clampedScale >= 1.5}
                      onClick={() => onChangeBalloonScale(Math.min(1.5, +(clampedScale + 0.1).toFixed(2)))}
                      className="rounded-r-md border-l border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      title="Increase balloon size"
                    >
                      +
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onUndo && (
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Undo (Ctrl+Z / ⌘Z)"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Undo
                </button>
              )}
              {onRedo && (
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Redo (Ctrl+Y / Ctrl+Shift+Z / ⌘⇧Z)"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                  Redo
                </button>
              )}
              {onDeleteSelected && (
                <button
                  type="button"
                  disabled={!selectedId}
                  onClick={onDeleteSelected}
                  className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Delete selected balloon & shift numbers up (Del / Backspace)"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  showBoxes
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title="Toggle detection boxes (B)"
              >
                {showBoxes ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                Boxes
              </button>
              <button
                type="button"
                onClick={() => setAddMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  addMode
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                }`}
                title="Toggle Add Balloon mode (A)"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {addMode ? 'Tap Drawing to Place…' : 'Add Balloon'}
              </button>
              <button
                type="button"
                onClick={() => setShowShortcuts((v) => !v)}
                className={`inline-flex items-center justify-center rounded-md border p-1 transition-colors ${
                  showShortcuts
                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                }`}
                title="Keyboard shortcuts (?)"
              >
                <Keyboard className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setToolsOpen(false)}
                aria-expanded={true}
                title="Collapse canvas controls"
                className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5">
            <button
              type="button"
              onClick={() => setToolsOpen(true)}
              aria-expanded={false}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600" />
              <span>Canvas Controls</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            </button>
            <div className="flex items-center gap-1.5">
              {onUndo && (
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1 text-slate-700 disabled:opacity-40"
                  title="Undo (Ctrl+Z / ⌘Z)"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
              )}
              {onRedo && (
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1 text-slate-700 disabled:opacity-40"
                  title="Redo (Ctrl+Y / ⌘⇧Z)"
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </button>
              )}
              {onDeleteSelected && selectedId && (
                <button
                  type="button"
                  onClick={onDeleteSelected}
                  className="inline-flex items-center justify-center rounded-md border border-red-200 bg-red-50 p-1 text-red-700"
                  title="Delete selected balloon (Del / Backspace)"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsFullScreen((fs) => !fs)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold ${
                  isFullScreen
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
                title={isFullScreen ? 'Exit full screen' : 'Full screen'}
              >
                {isFullScreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setAddMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${
                  addMode
                    ? 'bg-blue-600 text-white'
                    : 'border border-blue-200 bg-blue-50 text-blue-700'
                }`}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {addMode ? 'Placing…' : 'Add'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Page Drawing Switcher (shown when 2–5 pages are loaded) */}
      {pageCount > 1 && onSelectPage && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {Array.from({ length: pageCount }, (_, idx) => {
              const count = balloons.filter(
                (b) => !b.isVisual && (b.pageIndex ?? 0) === idx
              ).length;
              const isAct = idx === activePageIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectPage(idx)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    isAct
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>Page {idx + 1}</span>
                  {count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-px text-[10px] font-bold ${
                        isAct ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-medium text-slate-500">
            Page {activePageIndex + 1} of {pageCount} · Export PDF includes all {pageCount} ballooned pages
          </span>
        </div>
      )}

      {/* Scrollable Drawing Viewport */}
      <div className="relative flex-1 overflow-auto p-3">
        <div
          className="relative mx-auto bg-white shadow-md"
          style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? '100%' : 'none' }}
        >
          <img
            src={drawing.dataUrl}
            alt={drawing.fileName}
            className="block h-auto w-full select-none"
            draggable={false}
          />
          <svg
            ref={svgRef}
            viewBox={`0 0 1000 ${viewH}`}
            className={`absolute inset-0 h-full w-full ${
              addMode ? 'cursor-crosshair' : draggingId ? 'cursor-grabbing' : 'cursor-default'
            }`}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onClick={handleSvgClick}
          >
            {numbered.map((item) => {
              const cx = item.balloonX!;
              const cy = toSvgY(item.balloonY!);
              const isSel = item.id === selectedId;
              const strokeColor = isSel
                ? '#dc2626'
                : item.needsVerification
                  ? '#d97706'
                  : '#1d4ed8';

              let tx = cx;
              let ty = cy;
              let hasTarget = false;
              let bx = 0;
              let by = 0;
              let bw = 0;
              let bh = 0;

              if (item.bbox) {
                const [ymin, xmin, ymax, xmax] = item.bbox;
                bx = xmin;
                by = toSvgY(ymin);
                bw = xmax - xmin;
                bh = toSvgY(ymax) - by;
                const edgePt = nearestEdgePoint(cx, cy, bx, by, bx + bw, by + bh);
                tx = edgePt.x;
                ty = edgePt.y;
                hasTarget = Math.hypot(tx - cx, ty - cy) > radius + 3;
              }

              const angle = Math.atan2(ty - cy, tx - cx);
              const arrowLen = Math.max(3.5, radius * 0.45);
              const ax1 = tx - arrowLen * Math.cos(angle - Math.PI / 6);
              const ay1 = ty - arrowLen * Math.sin(angle - Math.PI / 6);
              const ax2 = tx - arrowLen * Math.cos(angle + Math.PI / 6);
              const ay2 = ty - arrowLen * Math.sin(angle + Math.PI / 6);
              const lineStrokeW = Math.max(0.8, (isSel ? 2.4 : 1.7) * Math.min(1.15, clampedScale));
              const ringStrokeW = Math.max(1, (isSel ? 3 : 2.2) * Math.min(1.15, clampedScale));

              return (
                <g key={item.id}>
                  {showBoxes && item.bbox && (
                    <rect
                      x={bx}
                      y={by}
                      width={bw}
                      height={bh}
                      fill={isSel ? 'rgba(220,38,38,0.12)' : 'rgba(245,158,11,0.12)'}
                      stroke={isSel ? '#dc2626' : '#d97706'}
                      strokeWidth={1.5}
                      strokeDasharray="4 2"
                    />
                  )}
                  {hasTarget && (
                    <>
                      <line
                        x1={cx}
                        y1={cy}
                        x2={tx}
                        y2={ty}
                        stroke={strokeColor}
                        strokeWidth={lineStrokeW}
                      />
                      <polygon
                        points={`${tx},${ty} ${ax1},${ay1} ${ax2},${ay2}`}
                        fill={strokeColor}
                      />
                    </>
                  )}
                  <g
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                      if (addMode) return;
                      e.stopPropagation();
                      (e.target as Element).setPointerCapture?.(e.pointerId);
                      onSelect(item.id);
                      onMoveStart?.();
                      setDraggingId(item.id);
                    }}
                    onClick={(e) => {
                      if (addMode) return;
                      e.stopPropagation();
                      onSelect(item.id);
                    }}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSel ? radius * 1.15 : radius}
                      fill="#ffffff"
                      stroke={strokeColor}
                      strokeWidth={ringStrokeW}
                    />
                    <text
                      x={cx}
                      y={cy + 0.5}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={strokeColor}
                      fontSize={radius * 1.05}
                      fontWeight={700}
                      className="select-none"
                    >
                      {item.balloonNo}
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Keyboard Shortcuts Reference Overlay */}
        {showShortcuts && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setShowShortcuts(false)}>
            <div
              className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Keyboard className="h-4 w-4 text-blue-600" />
                  <h3 className="text-sm font-bold text-slate-900">Drawing &amp; Balloon Shortcuts</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShortcuts(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {[
                  ['Undo balloon change', 'Ctrl + Z / ⌘ + Z'],
                  ['Redo balloon change', 'Ctrl + Y / Ctrl+⇧+Z / ⌘+⇧+Z'],
                  ['Delete selected balloon', 'Delete / Backspace'],
                  ['Nudge selected balloon', 'Arrow Keys (Shift = faster)'],
                  ['Previous / Next balloon', '[  /  ]'],
                  ['Toggle Add Balloon mode', 'A'],
                  ['Zoom In / Out / Reset', '+  /  -  /  0'],
                  ['Toggle Full Screen', 'F'],
                  ['Toggle Detection Boxes', 'B'],
                  ['Save work', 'Ctrl + S / ⌘ + S'],
                  ['Cancel / Deselect / Exit Full Screen', 'Esc'],
                  ['Toggle this shortcuts list', '?'],
                ].map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between border-b border-slate-100 pb-1.5 last:border-none last:pb-0">
                    <span className="text-slate-700">{label}</span>
                    <kbd className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
