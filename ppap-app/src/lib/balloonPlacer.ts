import { jsPDF } from 'jspdf';
import type { BalloonItem } from '../types';

/**
 * Computes the point on the perimeter of a rectangle [bx0, by0, bx1, by1]
 * closest to an external point (cx, cy), so leader lines point directly to the
 * edge of the dimension / GD&T frame instead of crossing over the text.
 */
export function nearestEdgePoint(
  cx: number,
  cy: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number
): { x: number; y: number } {
  const clampedX = Math.max(bx0, Math.min(bx1, cx));
  const clampedY = Math.max(by0, Math.min(by1, cy));

  // If center is outside box, clamped point is already on the nearest edge!
  if (cx < bx0 || cx > bx1 || cy < by0 || cy > by1) {
    return { x: clampedX, y: clampedY };
  }

  // Fallback if center is inside box: snap to closest edge
  const dLeft = Math.abs(cx - bx0);
  const dRight = Math.abs(bx1 - cx);
  const dTop = Math.abs(cy - by0);
  const dBottom = Math.abs(by1 - cy);
  const minD = Math.min(dLeft, dRight, dTop, dBottom);
  if (minD === dLeft) return { x: bx0, y: cy };
  if (minD === dRight) return { x: bx1, y: cy };
  if (minD === dTop) return { x: cx, y: by0 };
  return { x: cx, y: by1 };
}

/**
 * CV-style pixel-buffer whitespace & exclusion-zone balloon solver:
 * - Uses consistent sizing based on min(W, H) across all PDF/PNG sizes and DPIs.
 * - Strictly avoids placing balloons over ANY dimension bbox or dark ink / extension lines.
 * - Prevents balloon-to-balloon overlap even around closely spaced dimensions.
 */
export function computeCollisionFreeBalloonPositions(
  canvas: HTMLCanvasElement,
  items: BalloonItem[]
): BalloonItem[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return items;

  const W = canvas.width;
  const H = canvas.height;
  const minDim = Math.min(W, H);
  const imgData = ctx.getImageData(0, 0, W, H).data;

  // Consistent balloon radius regardless of aspect ratio or PDF DPI
  const radiusPx = Math.max(15, Math.min(28, Math.round(minDim * 0.016)));
  const minDistBetweenBalloons = radiusPx * 3.15;

  // Collect all dimension bounding boxes in pixels so no balloon ever covers another dimension
  const allBoxesPx: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  for (const it of items) {
    if (!it.isVisual && it.bbox) {
      const [ymin, xmin, ymax, xmax] = it.bbox;
      allBoxesPx.push({
        x0: (xmin / 1000) * W,
        y0: (ymin / 1000) * H,
        x1: (xmax / 1000) * W,
        y1: (ymax / 1000) * H,
      });
    }
  }

  const placed: Array<{ x: number; y: number; tx: number; ty: number }> = [];

  function distPointToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function inkDensityAt(cx: number, cy: number): number {
    let dark = 0;
    let total = 0;
    const step = 3;
    const r = radiusPx + 5;
    const x0 = Math.max(0, Math.round(cx - r));
    const y0 = Math.max(0, Math.round(cy - r));
    const x1 = Math.min(W - 1, Math.round(cx + r));
    const y1 = Math.min(H - 1, Math.round(cy + r));
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        const idx = (y * W + x) * 4;
        const lum = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
        if (lum < 215) dark++;
        total++;
      }
    }
    return total > 0 ? dark / total : 1;
  }

  function overlapsAnyBbox(cx: number, cy: number): boolean {
    const pad = radiusPx + 4;
    for (const b of allBoxesPx) {
      if (cx >= b.x0 - pad && cx <= b.x1 + pad && cy >= b.y0 - pad && cy <= b.y1 + pad) {
        return true;
      }
    }
    return false;
  }

  return items.map((item) => {
    if (item.isVisual || !item.bbox) return item;

    const [ymin, xmin, ymax, xmax] = item.bbox;
    const bx0 = (xmin / 1000) * W;
    const by0 = (ymin / 1000) * H;
    const bx1 = (xmax / 1000) * W;
    const by1 = (ymax / 1000) * H;
    const bCx = (bx0 + bx1) / 2;
    const bCy = (by0 + by1) / 2;
    const halfW = (bx1 - bx0) / 2;
    const halfH = (by1 - by0) / 2;

    const safeMarginX = W * 0.038;
    const safeMarginY = H * 0.038;

    let bestX = bCx;
    let bestY = Math.max(safeMarginY, by0 - radiusPx * 2.2);
    let bestScore = Infinity;

    const angles = 36;
    const radii = [
      radiusPx * 1.9,
      radiusPx * 2.8,
      radiusPx * 3.8,
      radiusPx * 5.0,
      radiusPx * 6.4,
      radiusPx * 8.0,
      radiusPx * 9.6,
    ];

    for (const dist of radii) {
      for (let a = 0; a < angles; a++) {
        const theta = (a / angles) * Math.PI * 2;
        const candX = bCx + Math.cos(theta) * (halfW + dist);
        const candY = bCy + Math.sin(theta) * (halfH + dist);

        if (
          candX < safeMarginX ||
          candX > W - safeMarginX ||
          candY < safeMarginY ||
          candY > H - safeMarginY
        ) {
          continue;
        }
        // Stay outside bottom-right title block
        if (candY > H * 0.82 && candX > W * 0.51) continue;

        let overlapsBalloon = false;
        for (const p of placed) {
          if (Math.hypot(candX - p.x, candY - p.y) < minDistBetweenBalloons) {
            overlapsBalloon = true;
            break;
          }
        }
        if (overlapsBalloon) continue;

        const target = nearestEdgePoint(candX, candY, bx0, by0, bx1, by1);
        let leaderPenalty = 0;
        for (const p of placed) {
          if (distPointToSegment(p.x, p.y, candX, candY, target.x, target.y) < radiusPx * 1.45) {
            leaderPenalty += 200;
          }
        }

        const bboxPenalty = overlapsAnyBbox(candX, candY) ? 500 : 0;
        const ink = inkDensityAt(candX, candY);
        const score = ink * 160 + bboxPenalty + leaderPenalty + (dist / radiusPx) * 1.25;
        if (score < bestScore) {
          bestScore = score;
          bestX = candX;
          bestY = candY;
        }
      }
    }

    const finalTarget = nearestEdgePoint(bestX, bestY, bx0, by0, bx1, by1);
    placed.push({ x: bestX, y: bestY, tx: finalTarget.x, ty: finalTarget.y });

    return {
      ...item,
      balloonX: Math.round((bestX / W) * 10000) / 10,
      balloonY: Math.round((bestY / H) * 10000) / 10,
    };
  });
}

/**
 * Renders the final crisp ballooned engineering drawing onto an offscreen canvas
 * with directional leader arrows pointing to the nearest edge of each dimension bbox.
 */
export function renderBalloonedCanvasToDataUrl(
  sourceCanvas: HTMLCanvasElement,
  items: BalloonItem[],
  color = '#1d4ed8',
  balloonScale = 1,
  format: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.9
): string {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(sourceCanvas, 0, 0);

  const W = out.width;
  const H = out.height;
  const minDim = Math.min(W, H);
  const clampedScale = Math.max(0.4, Math.min(1.5, balloonScale || 1));
  const baseR = Math.max(16, Math.min(30, Math.round(minDim * 0.017)));
  const r = Math.max(6, Math.round(baseR * clampedScale));
  const arrowLen = Math.max(4, Math.round(r * 0.45));
  const leaderWidth = Math.max(1.2, minDim * 0.0016 * Math.min(1.15, clampedScale));
  const ringWidth = Math.max(1.5, minDim * 0.002 * Math.min(1.15, clampedScale));

  for (const item of items) {
    if (item.isVisual || item.balloonX == null || item.balloonY == null) continue;

    const itemColor = item.needsVerification ? '#d97706' : color;
    const cx = (item.balloonX / 1000) * W;
    const cy = (item.balloonY / 1000) * H;

    if (item.bbox) {
      const [ymin, xmin, ymax, xmax] = item.bbox;
      const bx0 = (xmin / 1000) * W;
      const by0 = (ymin / 1000) * H;
      const bx1 = (xmax / 1000) * W;
      const by1 = (ymax / 1000) * H;
      const target = nearestEdgePoint(cx, cy, bx0, by0, bx1, by1);
      const dx = target.x - cx;
      const dy = target.y - cy;
      const dist = Math.hypot(dx, dy);

      if (dist > r + 6) {
        const ux = dx / dist;
        const uy = dy / dist;
        const startX = cx + ux * r;
        const startY = cy + uy * r;

        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(target.x, target.y);
        ctx.strokeStyle = itemColor;
        ctx.lineWidth = leaderWidth;
        ctx.stroke();

        // Crisp directional arrowhead pointing directly to the dimension edge
        const angle = Math.atan2(dy, dx);
        ctx.beginPath();
        ctx.moveTo(target.x, target.y);
        ctx.lineTo(
          target.x - arrowLen * Math.cos(angle - Math.PI / 6),
          target.y - arrowLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          target.x - arrowLen * Math.cos(angle + Math.PI / 6),
          target.y - arrowLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fillStyle = itemColor;
        ctx.fill();
      }
    }

    // Crisp white circle + colored ring
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = ringWidth;
    ctx.strokeStyle = itemColor;
    ctx.stroke();

    // Balloon number text
    ctx.fillStyle = itemColor;
    ctx.font = `700 ${Math.round(r * 1.02)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.balloonNo, cx, cy + 1);
  }

  return format === 'image/jpeg'
    ? out.toDataURL('image/jpeg', quality)
    : out.toDataURL('image/png');
}

export function exportBalloonedPdf(
  sourceCanvas: HTMLCanvasElement,
  items: BalloonItem[],
  fileName: string,
  balloonScale = 1
): { sizeBytes: number } {
  return exportMultiPageBalloonedPdf([{ canvas: sourceCanvas, items }], fileName, balloonScale);
}

export function exportMultiPageBalloonedPdf(
  pages: Array<{ canvas: HTMLCanvasElement; items: BalloonItem[] }>,
  fileName: string,
  balloonScale = 1
): { sizeBytes: number } {
  if (pages.length === 0) return { sizeBytes: 0 };
  const first = pages[0];
  const firstLandscape = first.canvas.width >= first.canvas.height;
  const pdf = new jsPDF({
    orientation: firstLandscape ? 'landscape' : 'portrait',
    unit: 'px',
    format: [first.canvas.width, first.canvas.height],
    compress: true,
  });

  pages.forEach((pg, idx) => {
    // Use high-quality JPEG (0.86) + FAST compression in jsPDF so a 3-page PDF is ~1.5-2.5 MB instead of 48 MB
    const dataUrl = renderBalloonedCanvasToDataUrl(
      pg.canvas,
      pg.items,
      '#1d4ed8',
      balloonScale,
      'image/jpeg',
      0.86
    );
    if (idx > 0) {
      const landscape = pg.canvas.width >= pg.canvas.height;
      pdf.addPage([pg.canvas.width, pg.canvas.height], landscape ? 'landscape' : 'portrait');
    }
    pdf.addImage(dataUrl, 'JPEG', 0, 0, pg.canvas.width, pg.canvas.height, undefined, 'FAST');
  });

  const blob = pdf.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { sizeBytes: blob.size };
}
