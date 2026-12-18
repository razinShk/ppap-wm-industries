import type { BalloonItem, FeatureType, RawVisionDimension } from '../types';

function roundClean(n: number): string {
  const rounded = Math.round(n * 10000) / 10000;
  return String(rounded);
}

/**
 * Ensures supplier stamp ("W.M.INDUSTRIES") is never mistakenly stored as customerName.
 */
export function sanitizeCustomerName(name?: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned || /w\.?\s*m\.?\s*industries/i.test(cleaned)) {
    return 'Galipoglu Hidromas India Mfg Pvt Ltd.';
  }
  return cleaned;
}

const GDT_SYMBOL_MAP: Record<string, { name: string; symbol: string }> = {
  '○': { name: 'Circularity', symbol: '○' },
  '⌭': { name: 'Cylindricity', symbol: '⌭' },
  '▱': { name: 'Flatness', symbol: '▱' },
  '◎': { name: 'Concentricity', symbol: '◎' },
  '//': { name: 'Parallelism', symbol: '//' },
  '∥': { name: 'Parallelism', symbol: '//' },
  '⊥': { name: 'Perpendicularity', symbol: '⊥' },
  '⌢': { name: 'Profile of a Line', symbol: '⌢' },
  '⌓': { name: 'Profile of a Surface', symbol: '⌓' },
  '↗': { name: 'Circular Runout', symbol: '↗' },
  '⌰': { name: 'Total Runout', symbol: '⌰' },
  '⌖': { name: 'Position', symbol: '⌖' },
};

export function normalizeGdtLabel(dim: RawVisionDimension): { parameter: string; specPrefix: string } {
  const sym = (dim.gdtSymbol || '').trim();
  if (sym && GDT_SYMBOL_MAP[sym]) {
    const entry = GDT_SYMBOL_MAP[sym];
    return { parameter: entry.name, specPrefix: entry.symbol };
  }
  const raw = (dim.rawText || '').trim();
  for (const [k, entry] of Object.entries(GDT_SYMBOL_MAP)) {
    if (raw.includes(k)) {
      return { parameter: entry.name, specPrefix: entry.symbol };
    }
  }
  return { parameter: dim.parameter || 'GD&T', specPrefix: '' };
}

export function normalizeCtq(rawCtq?: string): string {
  const c = (rawCtq || '').trim().toUpperCase();
  if (!c || c === 'NA' || c === '-' || c === 'NONE') return '';
  // WM Industries & Hidromas PPAP standard uses 'C' consistently across Dimensional Result, Control Plan, and PFMEA
  if (['C', 'CRITICAL', 'S', 'SAFETY', 'F', 'FFF', 'FORM FIT FUNCTION', 'SC', 'SIGNIFICANT'].includes(c)) {
    return 'C';
  }
  if (['P', 'PROCESS'].includes(c)) return 'C';
  return 'C';
}

/**
 * Deterministic tolerance parser & Min/Max calculator (no LLM math).
 * Never infers unprinted tolerances unless applyGeneralTol is explicitly true.
 * Preserves full engineering callout notation (R5 TYP, 7 X 45° TYP, D10 +0.36/+0.17, HRC, Ra 1.6).
 */
export function parseToleranceAndLimits(
  dim: RawVisionDimension,
  generalTolDistance: number | null,
  generalTolAngle: number | null,
  applyGeneralTol: boolean
): {
  parameter: string;
  specification: string;
  minVal: string;
  maxVal: string;
  tolSpan: number | null;
  nomNum: number | null;
  flagGeneralTolMissing?: boolean;
  gdtType?: string;
  gdtSymbol?: string;
  gdtTolerance?: string;
  gdtDatum?: string;
  gdtModifier?: string;
  acceptanceCriteria?: string;
} {
  const cleanNom = (dim.nominal || '').replace(/,/g, '.').trim();
  const cleanTol = (dim.tolerance || '').replace(/,/g, '.').trim();
  const cleanRaw = (dim.rawText || '').replace(/,/g, '.').trim();
  const unit = (dim.unit || '').trim();
  const typSuffix = dim.isTyp && !/\bTYP\b/i.test(cleanRaw) ? ' TYP' : '';
  let parameter = (dim.parameter || 'Dimension').trim();

  // 1. GD&T feature control frames — structured GD&T representation (NOT ordinary 0..Max min/max)
  if (dim.featureType === 'gdt') {
    const { parameter: gdtName, specPrefix } = normalizeGdtLabel(dim);
    const val = parseFloat(cleanNom.replace(/[^\d.]/g, ''));
    const tolStr = Number.isFinite(val) ? roundClean(val) : cleanNom;
    const datumStr = (dim.datum || '').trim();
    const modStr = (dim.gdtModifier || '').trim();
    const specParts = [specPrefix, tolStr, modStr, datumStr].filter(Boolean);
    const spec = cleanRaw || specParts.join(' ');
    const accept = Number.isFinite(val)
      ? `<= ${tolStr}${datumStr ? ` wrt ${datumStr}` : ''}`
      : spec;
    return {
      parameter: gdtName,
      specification: spec,
      minVal: '-',
      maxVal: Number.isFinite(val) ? `<= ${tolStr}` : '-',
      tolSpan: Number.isFinite(val) ? val : null,
      nomNum: Number.isFinite(val) ? val : null,
      gdtType: gdtName,
      gdtSymbol: specPrefix,
      gdtTolerance: tolStr,
      gdtDatum: datumStr,
      gdtModifier: modStr,
      acceptanceCriteria: accept,
    };
  }

  // 2. Surface Roughness (Ra 1.6, Ra 0.8) — surface finish characteristic, NOT conventional min/max limits
  if (dim.featureType === 'surface_finish') {
    const val = parseFloat(cleanNom.replace(/[^\d.]/g, ''));
    return {
      parameter: parameter || 'Surface Finish',
      specification: Number.isFinite(val) ? `Ra ${roundClean(val)}${dim.isTyp ? ' TYP' : ''}` : cleanRaw,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: Number.isFinite(val) ? val : null,
    };
  }

  // 3. Process / Metallurgical requirements (Induction hardening length, HRC hardness, layer thickness)
  if (dim.featureType === 'process') {
    const nomNum = parseFloat(cleanNom.replace(/[^\d.-]/g, ''));
    const biMatch = cleanTol.match(/(?:±|\+\/-)\s*([\d.]+)/);
    const rangeMatch = cleanRaw.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
    const unitTag = unit ? ` ${unit}` : '';
    const typTag = dim.isTyp ? ' TYP' : '';

    if (Number.isFinite(nomNum) && biMatch) {
      const t = parseFloat(biMatch[1]);
      return {
        parameter,
        specification: `${roundClean(nomNum)} +/- ${roundClean(t)}${unitTag}${typTag}`.trim(),
        minVal: roundClean(nomNum - t),
        maxVal: roundClean(nomNum + t),
        tolSpan: t * 2,
        nomNum,
      };
    }
    if (rangeMatch && /bhn|hrc/i.test(cleanRaw + unit + parameter)) {
      return {
        parameter,
        specification: `${rangeMatch[1]} - ${rangeMatch[2]}${unitTag}`.trim(),
        minVal: rangeMatch[1],
        maxVal: rangeMatch[2],
        tolSpan: parseFloat(rangeMatch[2]) - parseFloat(rangeMatch[1]),
        nomNum: Number.isFinite(nomNum) ? nomNum : null,
      };
    }
    return {
      parameter,
      specification: cleanRaw || `${cleanNom} ${cleanTol}${unitTag}${typTag}`.trim(),
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: Number.isFinite(nomNum) ? nomNum : null,
    };
  }

  // 4. Threads (M22x1.5, M10x1.5, M106x2, M8x1, G1/2) — never strip "M" or pitch to bare "106" / "8"!
  if (
    dim.featureType === 'thread' ||
    /^M\d+/i.test(cleanNom) ||
    /^M\d+/i.test(cleanRaw) ||
    /^G\d+\s*[/]\s*\d+/i.test(cleanNom) ||
    /^G\d+\s*[/]\s*\d+/i.test(cleanRaw)
  ) {
    const combinedThreadSrc = `${cleanRaw} ${cleanNom}`.trim();
    const metricFull = combinedThreadSrc.match(/\b(M\s*\d+(?:\.\d+)?(?:\s*[xX×]\s*\d+(?:\.\d+)?)?)/i);
    const bspFull = combinedThreadSrc.match(/\b(G\s*\d+\s*[/]\s*\d+"?(?:\s*BSP)?)/i);
    let threadSpec = '';
    if (metricFull) {
      threadSpec = metricFull[1]
        .replace(/\s+/g, '')
        .replace(/^m/i, 'M')
        .replace(/[xX×]/, ' x ');
    } else if (bspFull) {
      threadSpec = bspFull[1].toUpperCase().replace(/\s+/g, ' ').trim();
    } else if (/^\d+(?:\.\d+)?$/.test(cleanNom)) {
      threadSpec = `M${cleanNom}`;
    } else {
      threadSpec = cleanRaw || cleanNom;
    }
    return {
      parameter: parameter || 'Thread',
      specification: threadSpec,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 4b. Center Drill / DIN 332 A4 form callouts — never apply general tolerance ±0.25!
  if (
    /\b(din\s*332|a4\s*size|cent(?:er|re)\s*(?:hole|drill))\b/i.test(`${parameter} ${cleanRaw} ${cleanNom}`)
  ) {
    const isA4 = /a4|din\s*332/i.test(`${parameter} ${cleanRaw} ${cleanNom}`);
    return {
      parameter: isA4 ? 'Centre Drill' : parameter,
      specification: isA4 ? 'A4 Size' : cleanRaw || cleanNom,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 5. Standalone ISO Fit Grade like "D10" with "+0.36/+0.17" (kept separate from Ø199)
  if (/^[A-Za-z]{1,2}\d{1,2}$/.test(cleanNom)) {
    const asym = cleanTol.match(/([+-]?[\d.]+)\s*\/\s*([+-]?[\d.]+)/);
    if (asym) {
      const a = parseFloat(asym[1]);
      const b = parseFloat(asym[2]);
      const hi = Math.max(a, b);
      const lo = Math.min(a, b);
      return {
        parameter: parameter || `ISO Fit ${cleanNom}`,
        specification: `${cleanNom} (${hi >= 0 ? '+' : ''}${roundClean(hi)}/${lo >= 0 ? '+' : ''}${roundClean(lo)})`,
        minVal: `${lo >= 0 ? '+' : ''}${roundClean(lo)}`,
        maxVal: `${hi >= 0 ? '+' : ''}${roundClean(hi)}`,
        tolSpan: hi - lo,
        nomNum: null,
      };
    }
    return {
      parameter: parameter || `ISO Fit ${cleanNom}`,
      specification: cleanRaw || `${cleanNom} ${cleanTol}`.trim(),
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 6. Chamfers (preserve "7 X 45° TYP", "1 X 45° TYP")
  if (dim.featureType === 'chamfer' || /x\s*45/i.test(cleanRaw)) {
    return {
      parameter: parameter || 'Chamfer',
      specification: `${cleanRaw || cleanNom}${typSuffix}`.trim(),
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 7. Radii (preserve "R5 TYP", "R3 TYP")
  if (dim.featureType === 'radius' || /^R\s*\d/i.test(cleanNom)) {
    const rText = /^R/i.test(cleanNom) ? cleanNom : `R${cleanNom}`;
    return {
      parameter: parameter || 'Radius',
      specification: `${rText}${dim.isTyp ? ' TYP' : ''}`.trim(),
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 7b. Standard / Auxiliary notes like "DIN 332"
  if (dim.featureType === 'other' && /[a-zA-Z]{2,}/.test(cleanNom)) {
    return {
      parameter: parameter || 'Standard Note',
      specification: cleanRaw || cleanNom,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  // 8. Angles (preserve ° symbol and apply generalTolAngle when untoleranced)
  if (dim.featureType === 'angle' || cleanRaw.includes('°') || cleanNom.includes('°')) {
    const angNum = parseFloat(cleanNom.replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(angNum)) {
      return {
        parameter: parameter || 'Angle',
        specification: cleanRaw || cleanNom,
        minVal: '-',
        maxVal: '-',
        tolSpan: null,
        nomNum: null,
      };
    }
    const biAng = cleanTol.match(/(?:±|\+\/-)\s*([\d.]+)/);
    if (biAng) {
      const t = parseFloat(biAng[1]);
      return {
        parameter: parameter || 'Angle',
        specification: `${roundClean(angNum)}° +/- ${roundClean(t)}°`,
        minVal: `${roundClean(angNum - t)}°`,
        maxVal: `${roundClean(angNum + t)}°`,
        tolSpan: t * 2,
        nomNum: angNum,
      };
    }
    if (!dim.isReference && applyGeneralTol && generalTolAngle != null) {
      return {
        parameter: parameter || 'Angle',
        specification: `${roundClean(angNum)}° +/- ${roundClean(generalTolAngle)}°`,
        minVal: `${roundClean(angNum - generalTolAngle)}°`,
        maxVal: `${roundClean(angNum + generalTolAngle)}°`,
        tolSpan: generalTolAngle * 2,
        nomNum: angNum,
      };
    }
    return {
      parameter: parameter || 'Angle',
      specification: `${roundClean(angNum)}°`,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: angNum,
      flagGeneralTolMissing: !dim.isReference && applyGeneralTol && generalTolAngle == null,
    };
  }

  // 9. Standard Numeric Dimensions
  const nomNum = parseFloat(cleanNom.replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(nomNum)) {
    return {
      parameter,
      specification: cleanRaw || cleanNom,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum: null,
    };
  }

  const typTag = dim.isTyp ? ' TYP' : '';
  const diaPrefix =
    (dim.featureType === 'inner_diameter' || dim.featureType === 'outer_diameter' || dim.featureType === 'bore') &&
    cleanRaw.includes('Ø')
      ? 'Ø'
      : '';

  const tolSource = cleanTol || cleanRaw.replace(/^[ØøΦφ]?\s*\d+(?:\.\d+)?\s*/, '');
  const fitMatch = `${cleanTol} ${cleanRaw}`.match(/\b([A-HJ-Za-hj-z]{1,2}\d{1,2})\b/);
  const fitBadge = fitMatch && !/^(M\d|G\d|R\d|A4)/i.test(fitMatch[1]) ? ` ${fitMatch[1]}` : '';

  // Case A: ± or +/- bilateral tolerance (explicit — never overridden by general tolerance)
  const biMatch = tolSource.match(/(?:±|\+\/-)\s*([\d.]+)/);
  if (biMatch) {
    const t = parseFloat(biMatch[1]);
    return {
      parameter,
      specification: `${diaPrefix}${roundClean(nomNum)} +/- ${roundClean(t)}${typTag}`,
      minVal: roundClean(nomNum - t),
      maxVal: roundClean(nomNum + t),
      tolSpan: t * 2,
      nomNum,
    };
  }

  // Case B: Asymmetric or unilateral with slash: "+0.1/0", "+0.36/+0.17", "0/-0.2"
  const asymMatch = tolSource.match(/([+-]?[\d.]+)\s*\/\s*([+-]?[\d.]+)/);
  if (asymMatch) {
    const a = parseFloat(asymMatch[1]);
    const b = parseFloat(asymMatch[2]);
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    const tolLabel =
      lo === 0 && hi > 0
        ? `+${roundClean(hi)}/0`
        : hi === 0 && lo < 0
          ? `0/${roundClean(lo)}`
          : `${hi >= 0 ? '+' : ''}${roundClean(hi)}/${lo >= 0 ? '+' : ''}${roundClean(lo)}`;
    return {
      parameter,
      specification: `${diaPrefix}${roundClean(nomNum)}${fitBadge} ${tolLabel}${typTag}`,
      minVal: roundClean(nomNum + lo),
      maxVal: roundClean(nomNum + hi),
      tolSpan: hi - lo,
      nomNum,
    };
  }

  // Case C: Single signed tolerance like "+0.1" or "-0.20"
  const singleSigned = cleanTol.match(/^([+-])([\d.]+)$/);
  if (singleSigned) {
    const sign = singleSigned[1];
    const val = parseFloat(singleSigned[2]);
    const lo = sign === '-' ? -val : 0;
    const hi = sign === '+' ? val : 0;
    return {
      parameter,
      specification: `${diaPrefix}${roundClean(nomNum)} ${sign}${roundClean(val)}${typTag}`,
      minVal: roundClean(nomNum + lo),
      maxVal: roundClean(nomNum + hi),
      tolSpan: val,
      nomNum,
    };
  }

  // Case D: Un-toleranced or Reference dimension
  if (dim.isReference || !applyGeneralTol) {
    return {
      parameter,
      specification: `${diaPrefix}${roundClean(nomNum)}${typTag}`,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum,
    };
  }

  // If general tolerance was unreadable in title block, flag for manual verification instead of guessing
  if (generalTolDistance == null) {
    return {
      parameter,
      specification: `${diaPrefix}${roundClean(nomNum)}${typTag}`,
      minVal: '-',
      maxVal: '-',
      tolSpan: null,
      nomNum,
      flagGeneralTolMissing: true,
    };
  }

  return {
    parameter,
    specification: `${diaPrefix}${roundClean(nomNum)} +/- ${roundClean(generalTolDistance)}${typTag}`,
    minVal: roundClean(nomNum - generalTolDistance),
    maxVal: roundClean(nomNum + generalTolDistance),
    tolSpan: generalTolDistance * 2,
    nomNum,
  };
}

/**
 * Rule-based Measuring Method & Least Count (priority-ordered so "Bore Depth" -> Depth Vernier,
 * and process specs -> Hardness Tester / Metallurgical Lab, never ordinary dimensional gages).
 */
export function recommendGageAndLC(
  featureType: FeatureType,
  tolSpan: number | null,
  parameter: string,
  rawText: string,
  nomNum: number | null = null,
  threadType: 'internal' | 'external' | '' = '',
  isReference = false
): { measuringMethod: string; leastCount: string } {
  const p = `${parameter} ${rawText}`.toLowerCase();

  // 0. Unmachined raw forging / casting reference dimensions at Incoming Inspection -> Vernier Caliper
  if (isReference && (featureType === 'length' || featureType === 'center_distance' || featureType === 'outer_diameter')) {
    return { measuringMethod: 'Vernier Caliper', leastCount: 'LC: 0.01' };
  }

  // 1. Process / Metallurgical specs (never ordinary Vernier/Depth gages)
  if (featureType === 'process') {
    if (p.includes('hrc') || p.includes('rockwell')) {
      return { measuringMethod: 'Rockwell Hardness Tester (HRC)', leastCount: 'LC: 1 HRC' };
    }
    if (p.includes('bhn') || p.includes('brinell') || p.includes('hardness')) {
      return { measuringMethod: 'Hardness Tester / Lab Report', leastCount: 'As per Std' };
    }
    if (p.includes('layer') || p.includes('case') || p.includes('thickness')) {
      return { measuringMethod: 'Metallurgical Lab (Cut & Etch)', leastCount: 'LC: 0.01' };
    }
    if (p.includes('induction') || p.includes('hardening length')) {
      return { measuringMethod: 'Etch Test + Vernier Caliper', leastCount: 'LC: 0.01' };
    }
    return { measuringMethod: 'Process / Lab Test Report', leastCount: 'As per Std' };
  }

  // 2. Surface Roughness
  if (featureType === 'surface_finish' || p.includes('roughness') || /\bra\b/.test(p)) {
    return { measuringMethod: 'Surface Roughness Tester', leastCount: 'LC: 0.001' };
  }

  // 3. Threads — distinguish external (Thread Ring Gauge) vs internal (Thread Plug Gauge)
  if (featureType === 'thread' || p.includes('tap') || /\bm\d+\s*[x×]/i.test(p) || /\bm\d+\b/i.test(rawText)) {
    if (threadType === 'external' || /\b(stem\s*thread|od\s*thread|external)\b/i.test(p)) {
      return { measuringMethod: 'Thread Ring Gauge', leastCount: 'GO / NO-GO' };
    }
    if (
      threadType === 'internal' ||
      /\b(tap|tapping|port\s*thread|furo|bleeder|internal|id\s*thread)\b/i.test(p)
    ) {
      return { measuringMethod: 'Thread Plug Gauge', leastCount: 'GO / NO-GO' };
    }
    // Heuristic fallback by thread major diameter: M45+ stem threads are external -> Thread Ring Gauge
    const mMatch = `${rawText} ${parameter}`.match(/\bM\s*(\d+)/i);
    if (mMatch && Number(mMatch[1]) >= 45) {
      return { measuringMethod: 'Thread Ring Gauge', leastCount: 'GO / NO-GO' };
    }
    return { measuringMethod: 'Thread Plug Gauge', leastCount: 'GO / NO-GO' };
  }

  // 3b. Center Drill / A4 Size
  if (/\b(din\s*332|a4\s*size|cent(?:er|re)\s*(?:hole|drill))\b/i.test(p)) {
    return { measuringMethod: 'Centering Plug Gauge / Visual', leastCount: 'As per Std' };
  }

  // 4. Angles (60°, etc.) -> Optical Comparator / Profile Projector (never Vernier Caliper)
  if (featureType === 'angle' || p.includes('°') || p.includes('angle')) {
    return { measuringMethod: 'Optical Comparator / Profile Projector', leastCount: 'LC: 0.1°' };
  }

  // 5. GD&T
  if (
    featureType === 'gdt' ||
    p.includes('perp') ||
    p.includes('concen') ||
    p.includes('runout') ||
    p.includes('cylindr') ||
    p.includes('circularity') ||
    p.includes('parallel') ||
    p.includes('flatness')
  ) {
    return { measuringMethod: 'CMM / Dial Indicator', leastCount: 'LC: 0.001' };
  }

  // 6. Depth (checked BEFORE bore/inner_diameter so "Bore Depth" -> Depth Vernier)
  if (featureType === 'depth' || p.includes('depth')) {
    return { measuringMethod: 'Depth Vernier', leastCount: 'LC: 0.01' };
  }

  // 7. Grooves & Bores (checked BEFORE "center" keyword so "Center Hole ID" never gets Height Gauge!)
  if (p.includes('groove') && (p.includes('dia') || p.includes('id'))) {
    return { measuringMethod: 'Inner Groove Vernier', leastCount: 'LC: 0.01' };
  }
  if (featureType === 'inner_diameter' || featureType === 'bore' || p.includes('bore') || p.includes('inner dia')) {
    if (nomNum !== null && nomNum <= 6) {
      return { measuringMethod: 'Pin Gauge / Optical Measurement', leastCount: 'LC: 0.001' };
    }
    if (tolSpan !== null && tolSpan <= 0.4) {
      return { measuringMethod: 'Bore Gauge', leastCount: 'LC: 0.001' };
    }
    // Standard non-precision drilled holes (6 < Ø <= 18 mm, loose/general tol like Ø17 ±0.5) use Vernier Caliper
    if (nomNum !== null && nomNum <= 18) {
      return { measuringMethod: 'Vernier Caliper', leastCount: 'LC: 0.01' };
    }
    return { measuringMethod: 'Bore Gauge', leastCount: 'LC: 0.01' };
  }

  // 8. Center distance / Height
  if (
    featureType === 'center_distance' ||
    p.includes('c.d.') ||
    p.includes('center distance') ||
    p.includes('centre distance') ||
    p.includes('height')
  ) {
    return { measuringMethod: 'Height Gauge', leastCount: 'LC: 0.01' };
  }

  // 9. Radius / Chamfer (WM Industries uses Radius Gauge for radii and Vernier Caliper / Chamfer Gauge for chamfers)
  if (featureType === 'radius' || p.includes('radius')) {
    return { measuringMethod: 'Radius / Profile Gauge', leastCount: 'LC: 0.01' };
  }
  if (featureType === 'chamfer' || p.includes('chamfer')) {
    return { measuringMethod: 'Vernier Caliper', leastCount: 'LC: 0.01' };
  }

  // 10. Outer Diameters / Pins
  if (featureType === 'outer_diameter' || p.includes('pin dia')) {
    if (tolSpan !== null && tolSpan <= 0.25) {
      return { measuringMethod: 'Micrometer', leastCount: 'LC: 0.001' };
    }
    return { measuringMethod: 'Vernier caliper', leastCount: 'LC: 0.01' };
  }

  return { measuringMethod: 'Vernier caliper', leastCount: 'LC: 0.01' };
}

/**
 * Standard Hidromas visual inspection rows (A1, A2, A3) matching HID-QA-F-02.
 * Observations are kept BLANK so no fabricated inspection results are ever exported.
 */
export function createDefaultVisualRows(): BalloonItem[] {
  return [
    {
      id: crypto.randomUUID(),
      balloonNo: 'A1',
      sortOrder: -3,
      isVisual: true,
      parameter: 'Packing:\n(Application of rust preventive oil, machined surface protection)',
      specification: '',
      nominal: '',
      tolerance: '',
      minVal: '-',
      maxVal: '-',
      measuringMethod: 'Visual',
      leastCount: '',
      ctq: '',
      featureType: 'visual',
      isReference: false,
      obs: ['', '', '', '', ''],
      remarks: '',
    },
    {
      id: crypto.randomUUID(),
      balloonNo: 'A2',
      sortOrder: -2,
      isVisual: true,
      parameter: 'No rust, handling damages,',
      specification: '',
      nominal: '',
      tolerance: '',
      minVal: 'Not Allowed',
      maxVal: 'Not Allowed',
      measuringMethod: 'Visual',
      leastCount: '',
      ctq: '',
      featureType: 'visual',
      isReference: false,
      obs: ['', '', '', '', ''],
      remarks: '',
    },
    {
      id: crypto.randomUUID(),
      balloonNo: 'A3',
      sortOrder: -1,
      isVisual: true,
      parameter: 'No sharp edges and burrs',
      specification: '',
      nominal: '',
      tolerance: '',
      minVal: 'Not Allowed',
      maxVal: 'Not Allowed',
      measuringMethod: 'Visual',
      leastCount: '',
      ctq: '',
      featureType: 'visual',
      isReference: false,
      obs: ['', '', '', '', ''],
      remarks: '',
    },
  ];
}

/**
 * Filters out border zone numbers & title block artifacts, consolidates repeated identical
 * surface roughness triangles (e.g. multiple 1.6 callouts -> 1 representative characteristic),
 * and deduplicates overlapping detections without dropping genuinely separate features.
 */
export function filterAndDeduplicateDimensions(
  detections: RawVisionDimension[]
): RawVisionDimension[] {
  const valid = detections.filter((d) => {
    const [ymin, xmin, ymax, xmax] = d.bbox;
    const cy = (ymin + ymax) / 2;
    const cx = (xmin + xmax) / 2;
    if (cx < 28 || cx > 972 || cy < 28 || cy > 965) return false;
    // Bottom-right title block zone
    if (cy > 835 && cx > 515) return false;
    return true;
  });

  // Pass 0a: Merge split ISO Fit Grade detections (e.g. "D10 +0.36/+0.17") onto their adjacent bore/shaft diameter (e.g. "Ø199")
  const consumedIndices = new Set<number>();
  const preMerged: RawVisionDimension[] = valid.map((d) => ({ ...d }));

  for (let i = 0; i < preMerged.length; i++) {
    const fitItem = preMerged[i];
    const fitNom = (fitItem.nominal || '').trim();
    const fitRaw = (fitItem.rawText || '').trim();
    const isStandaloneFit =
      /^[A-HJ-Za-hj-z]{1,2}\d{1,2}$/.test(fitNom) &&
      !/^(M\d|G\d|R\d|A4)$/i.test(fitNom);
    if (!isStandaloneFit) continue;

    const fcx = (fitItem.bbox[1] + fitItem.bbox[3]) / 2;
    const fcy = (fitItem.bbox[0] + fitItem.bbox[2]) / 2;
    let bestIdx = -1;
    let bestDist = 140;

    for (let j = 0; j < preMerged.length; j++) {
      if (i === j || consumedIndices.has(j)) continue;
      const target = preMerged[j];
      if (
        !['inner_diameter', 'outer_diameter', 'bore', 'length', 'depth'].includes(target.featureType)
      ) {
        continue;
      }
      if ((target.tolerance || '').trim() !== '') continue;
      const tcx = (target.bbox[1] + target.bbox[3]) / 2;
      const tcy = (target.bbox[0] + target.bbox[2]) / 2;
      const dist = Math.hypot(fcx - tcx, fcy - tcy);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = j;
      }
    }

    if (bestIdx !== -1) {
      const target = preMerged[bestIdx];
      const extractedTol =
        (fitItem.tolerance || '').trim() ||
        (fitRaw.match(/([+-]?[\d.]+\s*\/\s*[+-]?[\d.]+|[±]\s*[\d.]+)/)?.[1] ?? '');
      preMerged[bestIdx] = {
        ...target,
        tolerance: `${fitNom} ${extractedTol}`.trim(),
        rawText: `${target.rawText || target.nominal} ${fitNom} ${extractedTol}`.trim(),
        ctq: target.ctq || fitItem.ctq,
      };
      consumedIndices.add(i);
    }
  }

  // Pass 0b: Consolidate split DIN 332 / A4 Center-Hole sub-callouts (pilot Ø1.6..Ø4, depth 2..5, angle 60°) into ONE "Centre Drill (A4 Size)"
  const centerSubIndices: number[] = [];
  for (let i = 0; i < preMerged.length; i++) {
    if (consumedIndices.has(i)) continue;
    const d = preMerged[i];
    const txt = `${d.parameter || ''} ${d.rawText || ''} ${d.nominal || ''}`.toLowerCase();
    const nomVal = parseFloat((d.nominal || '').replace(/[^\d.]/g, ''));
    const hasExplicitTol = Boolean((d.tolerance || '').trim());
    const isExplicitCenterLabel = /\b(cent(?:er|re)\s*(?:hole|drill)|din\s*332|a4\s*size)\b/i.test(txt);
    const isPilotDia =
      !hasExplicitTol &&
      (d.featureType === 'inner_diameter' || d.featureType === 'bore') &&
      Number.isFinite(nomVal) &&
      nomVal >= 1.5 &&
      nomVal <= 4.2;
    const isPilotDepth =
      !hasExplicitTol && d.featureType === 'depth' && Number.isFinite(nomVal) && nomVal >= 2 && nomVal <= 5;
    const isCenterAngle = !hasExplicitTol && d.featureType === 'angle' && Math.abs(nomVal - 60) < 0.5;

    if (isExplicitCenterLabel || isPilotDia || isPilotDepth || isCenterAngle) {
      centerSubIndices.push(i);
    }
  }
  if (centerSubIndices.length >= 2) {
    // Verify they form a tight detail cluster (< 180 normalized distance from the cluster anchor)
    const anchor = preMerged[centerSubIndices[0]];
    const acx = (anchor.bbox[1] + anchor.bbox[3]) / 2;
    const acy = (anchor.bbox[0] + anchor.bbox[2]) / 2;
    const cluster = centerSubIndices.filter((idx) => {
      const b = preMerged[idx].bbox;
      return Math.hypot((b[1] + b[3]) / 2 - acx, (b[0] + b[2]) / 2 - acy) < 185;
    });
    if (cluster.length >= 2) {
      const keepIdx = cluster[0];
      preMerged[keepIdx] = {
        ...preMerged[keepIdx],
        parameter: 'Centre Drill',
        rawText: 'Centre A4 Size (DIN 332)',
        nominal: 'A4 Size',
        tolerance: '',
        featureType: 'other',
        isReference: false,
      };
      for (let k = 1; k < cluster.length; k++) {
        consumedIndices.add(cluster[k]);
      }
    }
  }

  const activeValid = preMerged.filter((_, idx) => !consumedIndices.has(idx));

  const merged: RawVisionDimension[] = [];
  const seenSurfaceFinish = new Set<string>();

  for (const rawCand of activeValid) {
    // Dynamic No-Ø Diameter Guard: if AI labeled a dimension without Ø/DIA/HOLE/BORE as Diameter (e.g. "(260)"),
    // reclassify it to Length so linear dimensions never appear as Outer/Inner Diameter on any drawing.
    const rawCheck = `${rawCand.rawText || ''} ${rawCand.nominal || ''}`;
    const isMarkedDia =
      rawCand.featureType === 'outer_diameter' ||
      rawCand.featureType === 'inner_diameter' ||
      /diameter/i.test(rawCand.parameter || '');
    const hasDiaSymbol = /[ØøΦφ]|\b(dia|hole|bore)\b/i.test(rawCheck);
    const cand: RawVisionDimension =
      isMarkedDia && !hasDiaSymbol
        ? { ...rawCand, featureType: 'length', parameter: 'Length' }
        : rawCand;

    const [cy1, cx1, cy2, cx2] = cand.bbox;
    const ccx = (cx1 + cx2) / 2;
    const ccy = (cy1 + cy2) / 2;
    const cNom = (cand.nominal || '').replace(/[^\d.a-zA-Z]/g, '').toLowerCase();
    const cKey = `${cand.featureType}|${cNom}|${(cand.tolerance || '').trim()}|${(cand.datum || '').trim()}`;

    // Consolidate identical repeated surface roughness values (e.g. five "1.6" triangles -> 1 clean balloon)
    if (cand.featureType === 'surface_finish') {
      const sfKey = cNom || (cand.rawText || '').trim();
      if (seenSurfaceFinish.has(sfKey)) continue;
      seenSurfaceFinish.add(sfKey);
      merged.push({ ...cand, isTyp: true });
      continue;
    }

    const dupIdx = merged.findIndex((existing) => {
      const [ey1, ex1, ey2, ex2] = existing.bbox;
      const ecx = (ex1 + ex2) / 2;
      const ecy = (ey1 + ey2) / 2;
      const dist = Math.hypot(ccx - ecx, ccy - ecy);
      const eNom = (existing.nominal || '').replace(/[^\d.a-zA-Z]/g, '').toLowerCase();
      const eKey = `${existing.featureType}|${eNom}|${(existing.tolerance || '').trim()}|${(existing.datum || '').trim()}`;

      // Do NOT merge two distinct process items stacked in the same callout block (e.g., 50±2, 45±3 HRC, 1±0.5)
      if (cand.featureType === 'process' && existing.featureType === 'process' && cNom !== eNom) {
        return false;
      }

      if (cKey === eKey && dist < 85) return true;
      if (cNom && eNom && cNom === eNom && cand.featureType === existing.featureType && dist < 45) {
        return true;
      }
      return false;
    });

    if (dupIdx === -1) {
      merged.push(cand);
    } else {
      const prev = merged[dupIdx];
      const prevScore = (prev.tolerance ? 3 : 0) + (prev.datum ? 2 : 0) + (prev.rawText?.length || 0);
      const candScore = (cand.tolerance ? 3 : 0) + (cand.datum ? 2 : 0) + (cand.rawText?.length || 0);
      if (candScore > prevScore) {
        merged[dupIdx] = cand;
      }
    }
  }

  // Sort cleanly in reading order (top-to-bottom bands, left-to-right)
  merged.sort((a, b) => {
    const ay = (a.bbox[0] + a.bbox[2]) / 2;
    const by = (b.bbox[0] + b.bbox[2]) / 2;
    const ax = (a.bbox[1] + a.bbox[3]) / 2;
    const bx = (b.bbox[1] + b.bbox[3]) / 2;
    const bandA = Math.floor(ay / 170);
    const bandB = Math.floor(by / 170);
    if (bandA !== bandB) return bandA - bandB;
    return ax - bx;
  });

  return merged;
}
