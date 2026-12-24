import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ImageTile, PdfTextItem, RenderedDrawing } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

async function extractPdfPageTextItems(
  page: any,
  viewport: any
): Promise<PdfTextItem[]> {
  try {
    const content = await page.getTextContent();
    const out: PdfTextItem[] = [];
    const vw = viewport.width || 1;
    const vh = viewport.height || 1;
    for (const raw of content.items || []) {
      const str = String(raw?.str || '').trim();
      if (!str) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, raw.transform);
      const fontH = Math.hypot(tx[2], tx[3]) || Math.abs(raw.height * viewport.scale) || 12;
      const fontW = Math.max(fontH * 0.5, (raw.width || 0) * viewport.scale);
      const x0 = tx[4];
      const yBase = tx[5];
      // Vertical text (rotated 90/-90 deg) swaps width/height orientation
      const isVertical = Math.abs(tx[1]) > Math.abs(tx[0]);
      const xmin = Math.max(0, Math.min(1000, ((isVertical ? x0 - fontH : x0) / vw) * 1000));
      const xmax = Math.max(0, Math.min(1000, ((isVertical ? x0 + fontH * 0.25 : x0 + fontW) / vw) * 1000));
      const ymin = Math.max(0, Math.min(1000, ((isVertical ? yBase - fontW : yBase - fontH) / vh) * 1000));
      const ymax = Math.max(0, Math.min(1000, ((isVertical ? yBase + fontW * 0.15 : yBase + fontH * 0.2) / vh) * 1000));
      out.push({
        str,
        bbox: [
          Math.round(Math.min(ymin, ymax)),
          Math.round(Math.min(xmin, xmax)),
          Math.round(Math.max(ymin, ymax)),
          Math.round(Math.max(xmin, xmax)),
        ],
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Renders either a PDF (page 1 at high DPI) or PNG/JPEG image into a normalized Canvas + PNG dataUrl.
 */
export async function renderDrawingFile(file: File | Blob, fileName: string): Promise<RenderedDrawing> {
  const isPdf = fileName.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';

  if (isPdf) {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const page = await pdf.getPage(1);

    // Target ~2400px wide for crisp 300-DPI-equivalent engineering text while keeping memory fast
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 2400;
    const scale = Math.min(3.5, Math.max(1.8, targetWidth / baseViewport.width));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const textItems = await extractPdfPageTextItems(page, viewport);

    return {
      fileName,
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
      canvas,
      textItems,
    };
  }

  // PNG / JPG path
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);

  return {
    fileName,
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    canvas,
  };
}

/**
 * Renders one or more uploaded PDF / PNG / JPG files into up to `maxPages` (default 5) RenderedDrawing pages.
 */
export async function renderDrawingFiles(
  files: File[],
  maxPages = 5
): Promise<{ pages: RenderedDrawing[]; truncated: boolean }> {
  const pages: RenderedDrawing[] = [];
  let truncated = false;

  for (const file of files) {
    if (pages.length >= maxPages) {
      truncated = true;
      break;
    }
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    if (isPdf) {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const remaining = maxPages - pages.length;
      if (pdf.numPages > remaining) truncated = true;
      const count = Math.min(pdf.numPages, remaining);

      for (let p = 1; p <= count; p++) {
        const page = await pdf.getPage(p);
        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = 2400;
        const scale = Math.min(3.5, Math.max(1.8, targetWidth / baseViewport.width));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        const textItems = await extractPdfPageTextItems(page, viewport);
        pages.push({
          fileName: pdf.numPages > 1 ? `${file.name} (Page ${p})` : file.name,
          dataUrl: canvas.toDataURL('image/png'),
          width: canvas.width,
          height: canvas.height,
          canvas,
          textItems,
        });
      }
    } else {
      const rendered = await renderDrawingFile(file, file.name);
      pages.push(rendered);
    }
  }

  return { pages, truncated };
}

function cropCanvas(
  source: HTMLCanvasElement,
  x0Norm: number,
  y0Norm: number,
  x1Norm: number,
  y1Norm: number,
  maxEdge = 1600
): string {
  const sx = Math.round((x0Norm / 1000) * source.width);
  const sy = Math.round((y0Norm / 1000) * source.height);
  const sw = Math.round(((x1Norm - x0Norm) / 1000) * source.width);
  const sh = Math.round(((y1Norm - y0Norm) / 1000) * source.height);

  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const out = document.createElement('canvas');
  out.width = dw;
  out.height = dh;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
  return out.toDataURL('image/jpeg', 0.92);
}

/**
 * Generates:
 * 1. Bottom-right + bottom-left Title Block & Notes crop (for 100% crisp metadata + general tolerance reading)
 * 2. Scaled full-sheet overview image (max 1800px)
 * 3. Optional 2x2 overlapping high-res tiles of the inner drawing region (excluding outer 2.5% zone border)
 */
export function buildHybridCrops(source: HTMLCanvasElement): {
  titleBlockDataUrl: string;
  fullOverviewDataUrl: string;
  tiles: ImageTile[];
} {
  // Bottom strip (y: 740..990, x: 20..985) captures both Notes (bottom-left) and Title Block (bottom-right)
  const titleBlockDataUrl = cropCanvas(source, 20, 740, 985, 990, 1800);
  const fullOverviewDataUrl = cropCanvas(source, 0, 0, 1000, 1000, 1800);

  // 2x2 overlapping tiles inside the drawing border (x: 28..972, y: 28..940)
  const tileCoords: Array<{ id: string; label: string; x0: number; y0: number; x1: number; y1: number }> = [
    { id: 'TL', label: 'Top-Left Quadrant (includes Detail views & upper left section)', x0: 25, y0: 25, x1: 560, y1: 540 },
    { id: 'TR', label: 'Top-Right Quadrant (upper right views & cross sections)', x0: 450, y0: 25, x1: 975, y1: 540 },
    { id: 'BL', label: 'Bottom-Left Quadrant (lower views; ignore notes text)', x0: 25, y0: 440, x1: 580, y1: 860 },
    { id: 'BR', label: 'Bottom-Right Quadrant (lower right views; ignore title block)', x0: 450, y0: 440, x1: 975, y1: 840 },
  ];

  const tiles: ImageTile[] = tileCoords.map((t) => ({
    ...t,
    dataUrl: cropCanvas(source, t.x0, t.y0, t.x1, t.y1, 1500),
  }));

  return { titleBlockDataUrl, fullOverviewDataUrl, tiles };
}

/**
 * Rotates a RenderedDrawing's canvas by 90, -90, or 180 degrees so the rotated
 * image is both displayed in the UI and sent to AI on Auto-Balloon.
 */
export function rotateRenderedDrawing(
  drawing: RenderedDrawing,
  angleDeg: 90 | -90 | 180
): RenderedDrawing {
  const src = drawing.canvas;
  const swap = angleDeg === 90 || angleDeg === -90;
  const out = document.createElement('canvas');
  out.width = swap ? src.height : src.width;
  out.height = swap ? src.width : src.height;

  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);

  return {
    fileName: drawing.fileName,
    dataUrl: out.toDataURL('image/png'),
    width: out.width,
    height: out.height,
    canvas: out,
  };
}
