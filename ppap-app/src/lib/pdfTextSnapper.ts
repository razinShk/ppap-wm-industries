import type { PdfTextItem, RawVisionDimension } from '../types';

export interface SnapDiagnostics {
  pageIndex: number;
  pdfTextCount: number;
  rawAiCount: number;
  snappedCount: number;
  keptUnsnappedCount: number;
  droppedEcnOrNotesCount: number;
  droppedHallucinationCount: number;
  avgDriftNorm: number;
  events: Array<{
    rawText: string;
    action: 'snapped' | 'kept_unsnapped' | 'dropped_ecn_notes' | 'dropped_hallucination';
    driftNorm?: number;
    matchedPdfText?: string;
    oldBbox: [number, number, number, number];
    newBbox?: [number, number, number, number];
  }>;
}

function bboxCenter(b: [number, number, number, number]): [number, number] {
  return [(b[1] + b[3]) / 2, (b[0] + b[2]) / 2];
}

function extractNumericTokens(text: string): string[] {
  const cleaned = text.replace(/,/g, '.');
  const matches = cleaned.match(/\d+(?:\.\d+)?/g) || [];
  return Array.from(new Set(matches.map((m) => String(parseFloat(m)))));
}

function isInsideZone(
  bbox: [number, number, number, number],
  zone: [number, number, number, number]
): boolean {
  const [cx, cy] = bboxCenter(bbox);
  return cy >= zone[0] && cx >= zone[1] && cy <= zone[2] && cx <= zone[3];
}

/**
 * Detects ECN revision table, Title Block, and (for pages > 0) bottom-left General Notes exclusion zones
 * directly from PDF vector text landmarks.
 */
function detectExclusionZones(
  textItems: PdfTextItem[],
  pageIndex: number
): Array<[number, number, number, number]> {
  const zones: Array<[number, number, number, number]> = [];

  // 1. ECN / Revision History Table (typically bottom-center/right)
  const ecnMarker = textItems.find((t) =>
    /\b(ECN DETAILS|ECN APPRV|PROFILE GROOVE|REV\s+DATE)\b/i.test(t.str)
  );
  if (ecnMarker) {
    zones.push([
      Math.max(700, ecnMarker.bbox[0] - 110),
      Math.max(300, ecnMarker.bbox[1] - 180),
      995,
      740,
    ]);
  }

  // 2. Title Block (bottom-right)
  const titleMarker = textItems.find((t) =>
    /\b(GENERAL TOLERANCING|MATERIAL OPTIONS|W\.M\.INDUSTRIES|SHEET:\s*\d)\b/i.test(t.str)
  );
  if (titleMarker) {
    zones.push([
      Math.max(700, titleMarker.bbox[0] - 40),
      Math.max(660, titleMarker.bbox[1] - 30),
      995,
      995,
    ]);
  }

  // 3. Repeated General Notes block ("UNLESS OTHERWISE SPECIFIED") on Sheets 2..5
  if (pageIndex > 0) {
    const notesMarker = textItems.find((t) =>
      /UNLESS OTHERWISE SPECIFIED/i.test(t.str)
    );
    if (notesMarker) {
      zones.push([
        Math.max(700, notesMarker.bbox[0] - 30),
        0,
        995,
        Math.min(350, notesMarker.bbox[3] + 180),
      ]);
    }
  }

  return zones;
}

/**
 * Snaps AI-predicted dimension bounding boxes to exact PDF vector text coordinates (`pdf.js`),
 * eliminates ECN / repeated general-note leakage, and drops hallucinations pointing at empty space.
 */
export function snapDimensionsToPdfText(
  dims: RawVisionDimension[],
  textItems: PdfTextItem[] | undefined,
  pageIndex: number
): { dimensions: RawVisionDimension[]; diagnostics: SnapDiagnostics } {
  const diag: SnapDiagnostics = {
    pageIndex,
    pdfTextCount: textItems?.length || 0,
    rawAiCount: dims.length,
    snappedCount: 0,
    keptUnsnappedCount: 0,
    droppedEcnOrNotesCount: 0,
    droppedHallucinationCount: 0,
    avgDriftNorm: 0,
    events: [],
  };

  if (!textItems || textItems.length < 5) {
    diag.keptUnsnappedCount = dims.length;
    return { dimensions: dims, diagnostics: diag };
  }

  const exclusionZones = detectExclusionZones(textItems, pageIndex);
  // Filter PDF text items to interior drawing area (excluding outer border grid & exclusion zones)
  const validPdfItems = textItems.filter((t) => {
    const [cx, cy] = bboxCenter(t.bbox);
    if (cx < 22 || cx > 978 || cy < 22 || cy > 972) return false;
    if (exclusionZones.some((z) => isInsideZone(t.bbox, z))) return false;
    return true;
  });

  // Check if this sheet has ANY numeric dimension text outside ECN/Title/Notes (e.g. Sheet 3 SECTION H-H has 0!)
  const hasAnyNumericDimensionText = validPdfItems.some((t) => {
    const s = t.str.trim();
    if (/^(R\d|SECTION|DETAIL|SCALE|SHEET|REF|A\d)$/i.test(s)) return false;
    return /\d+(?:[.,]\d+)?/.test(s) && s.length <= 40;
  });

  const result: RawVisionDimension[] = [];
  let totalDrift = 0;
  const usedPdfIdx = new Set<number>();

  for (const dim of dims) {
    const raw = (dim.rawText || dim.nominal || '').trim();

    // Drop if AI bbox is inside ECN table, Title Block, or repeated General Notes on pages 2..5
    if (exclusionZones.some((z) => isInsideZone(dim.bbox, z))) {
      diag.droppedEcnOrNotesCount += 1;
      diag.events.push({
        rawText: raw,
        action: 'dropped_ecn_notes',
        oldBbox: dim.bbox,
      });
      continue;
    }

    // If this is a visual-only sheet (like Sheet 3 SECTION H-H) with zero numeric dimension text, drop hallucinations!
    if (pageIndex > 0 && !hasAnyNumericDimensionText) {
      diag.droppedHallucinationCount += 1;
      diag.events.push({
        rawText: raw,
        action: 'dropped_hallucination',
        oldBbox: dim.bbox,
      });
      continue;
    }

    const tokens = extractNumericTokens(`${dim.rawText || ''} ${dim.nominal || ''}`);
    const [aiX, aiY] = bboxCenter(dim.bbox);

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < validPdfItems.length; i++) {
      const item = validPdfItems[i];
      const itemTokens = extractNumericTokens(item.str);
      if (tokens.length > 0 && itemTokens.length === 0) continue;

      const matchedToken =
        tokens.length === 0
          ? item.str.toLowerCase().includes(raw.toLowerCase().slice(0, 4))
          : tokens.some((tk) => itemTokens.includes(tk));
      if (!matchedToken) continue;

      const [px, py] = bboxCenter(item.bbox);
      const dist = Math.hypot(px - aiX, py - aiY);
      if (dist > 260) continue;

      // Slight penalty if this PDF item was already claimed by another balloon
      const reusePenalty = usedPdfIdx.has(i) ? 45 : 0;
      const score = dist + reusePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      usedPdfIdx.add(bestIdx);
      const anchor = validPdfItems[bestIdx];
      let [ymin, xmin, ymax, xmax] = anchor.bbox;

      // Merge tightly adjacent stacked/prefix PDF text items (e.g., "Ø" + "215.88" + "215.80" stacked within 26 norm units)
      for (let j = 0; j < validPdfItems.length; j++) {
        if (j === bestIdx) continue;
        const nb = validPdfItems[j];
        const [ax, ay] = bboxCenter(anchor.bbox);
        const [nx, ny] = bboxCenter(nb.bbox);
        if (Math.abs(nx - ax) <= 32 && Math.abs(ny - ay) <= 24) {
          const nbTokens = extractNumericTokens(nb.str);
          const isRelated =
            /^[ØøΦφR±+\-/()°]+$/.test(nb.str.trim()) ||
            tokens.some((tk) => nbTokens.includes(tk));
          if (isRelated) {
            ymin = Math.min(ymin, nb.bbox[0]);
            xmin = Math.min(xmin, nb.bbox[1]);
            ymax = Math.max(ymax, nb.bbox[2]);
            xmax = Math.max(xmax, nb.bbox[3]);
          }
        }
      }

      const snappedBbox: [number, number, number, number] = [
        Math.max(0, ymin - 2),
        Math.max(0, xmin - 2),
        Math.min(1000, ymax + 2),
        Math.min(1000, xmax + 2),
      ];
      const [sx, sy] = bboxCenter(snappedBbox);
      const drift = Math.round(Math.hypot(sx - aiX, sy - aiY));
      totalDrift += drift;
      diag.snappedCount += 1;
      diag.events.push({
        rawText: raw,
        action: 'snapped',
        driftNorm: drift,
        matchedPdfText: anchor.str,
        oldBbox: dim.bbox,
        newBbox: snappedBbox,
      });
      result.push({ ...dim, bbox: snappedBbox });
    } else {
      // Check if there is ANY text near the AI bbox (within 65 norm units); if completely empty white space on a vector PDF, drop hallucination!
      const hasNearbyAnyText = validPdfItems.some((item) => {
        const [px, py] = bboxCenter(item.bbox);
        return Math.hypot(px - aiX, py - aiY) <= 65;
      });
      if (!hasNearbyAnyText && dim.featureType !== 'surface_finish' && dim.featureType !== 'gdt') {
        diag.droppedHallucinationCount += 1;
        diag.events.push({
          rawText: raw,
          action: 'dropped_hallucination',
          oldBbox: dim.bbox,
        });
        continue;
      }
      diag.keptUnsnappedCount += 1;
      diag.events.push({
        rawText: raw,
        action: 'kept_unsnapped',
        oldBbox: dim.bbox,
      });
      result.push(dim);
    }
  }

  diag.avgDriftNorm = diag.snappedCount > 0 ? Math.round(totalDrift / diag.snappedCount) : 0;
  return { dimensions: result, diagnostics: diag };
}
