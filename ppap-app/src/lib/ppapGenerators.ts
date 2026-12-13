import type {
  BalloonItem,
  ControlPlanRow,
  DrawingHeader,
  FmeaLibraryItem,
  InstrumentItem,
  MsaStudyConfig,
  PackagingConfig,
  PfmeaRow,
  PlantSettings,
  PpapIndexItem,
  ProcessFlowStep,
  PswConfig,
  SpcConfig,
  ToolingLibraryItem,
} from '../types';

/**
 * Matches a Process Flow step against WM Industries' FMEA Library.
 */
function matchFmeaLibrary(step: ProcessFlowStep, library: FmeaLibraryItem[]): FmeaLibraryItem | null {
  const opOnly = `${step.operation} ${step.machine}`.toLowerCase();
  const fullTxt = `${opOnly} ${step.productChars}`.toLowerCase();
  const matchRules: Array<[string[], string]> = [
    [['incoming', 'inward', 'receiving'], 'incoming'],
    [['induction', 'pin dia finish', 'grind'], 'turning_od'],
    [['od thread', 'threading'], 'threading'],
    [['finish boring', 'groov'], 'boring'],
    [['hmc', 'cross bore', 'milling', 'total length'], 'milling'],
    [['drill', 'tap'], 'drilling'],
    [['rough turning', 'id rough', 'turning', 'facing', 'centre'], 'turning'],
    [['marking', 'etch'], 'marking'],
    [['final', 'pdi', 'audit'], 'inspection'],
    [['storage', 'store', 'pack'], 'storage'],
  ];

  // Pass 1: match operation & machine name first (prevents productChars keywords from overriding main op)
  for (const [keywords, cat] of matchRules) {
    if (keywords.some((k) => opOnly.includes(k))) {
      const hit = library.find((f) => f.process_category === cat);
      if (hit) return hit;
    }
  }
  // Pass 2: fallback to full text
  for (const [keywords, cat] of matchRules) {
    if (keywords.some((k) => fullTxt.includes(k))) {
      const hit = library.find((f) => f.process_category === cat);
      if (hit) return hit;
    }
  }
  return library[0] || null;
}

/**
 * Matches an operation + characteristic against WM Industries' Tooling Library.
 */
function matchToolingLibrary(
  step: ProcessFlowStep,
  balloon: BalloonItem | null,
  library: ToolingLibraryItem[]
): ToolingLibraryItem | null {
  const opTxt = `${step.operation} ${step.machine}`.toLowerCase();
  const charTxt = `${balloon?.parameter || ''} ${balloon?.specification || ''} ${balloon?.featureType || ''}`.toLowerCase();

  if (opTxt.includes('incoming') || opTxt.includes('marking') || opTxt.includes('final') || opTxt.includes('storage')) {
    return null;
  }
  if (charTxt.includes('thread') || opTxt.includes('thread')) {
    return (
      library.find((t) =>
        balloon?.measuringMethod?.toLowerCase().includes('ring')
          ? t.operation_name.toLowerCase().includes('od thread')
          : t.operation_name.toLowerCase().includes('drill')
      ) || null
    );
  }
  if (charTxt.includes('drill') || charTxt.includes('tap') || opTxt.includes('drill')) {
    return library.find((t) => t.operation_name.toLowerCase().includes('drill')) || null;
  }
  if (opTxt.includes('hmc') || opTxt.includes('cross bore') || opTxt.includes('milling')) {
    return library.find((t) => t.operation_name.toLowerCase().includes('hmc')) || null;
  }
  if (opTxt.includes('pin') || opTxt.includes('grind')) {
    return library.find((t) => t.operation_name.toLowerCase().includes('pin')) || null;
  }
  if (opTxt.includes('turning')) {
    if (charTxt.includes('bore') || charTxt.includes('inner') || charTxt.includes('id')) {
      return library.find((t) => t.tooling_insert.includes('TNMG')) || library[0] || null;
    }
    return library.find((t) => t.tooling_insert.includes('CNMG')) || library[0] || null;
  }
  return null;
}

/**
 * Deterministically generates a complete WM Industries PFMEA from Process Flow + Balloons + FMEA Library.
 */
export function generatePfmeaFromKnowledgeBase(
  steps: ProcessFlowStep[],
  balloons: BalloonItem[],
  fmeaLibrary: FmeaLibraryItem[]
): PfmeaRow[] {
  const numbered = balloons.filter((b) => !b.isVisual);

  return steps.map((step) => {
    const matched = matchFmeaLibrary(step, fmeaLibrary);
    const stepBalloons = numbered.filter((b) => String(b.operationNo) === String(step.step));
    const ctqBadge = stepBalloons.find((b) => b.ctq)?.ctq || '';
    const charSummary =
      stepBalloons.length > 0
        ? ` (${stepBalloons
            .slice(0, 4)
            .map((b) => `${b.parameter} ${b.specification}`)
            .join(', ')})`
        : '';

    return {
      id: crypto.randomUUID(),
      opNo: String(step.step),
      processStep: `${step.step} / ${step.operation}`,
      failureMode: matched
        ? `${matched.failure_mode}${charSummary}`
        : `Dimensional or visual deviation during ${step.operation}${charSummary}`,
      effectNext: matched?.effect_next || 'Improper fitment or rework at subsequent operation.',
      effectCustomer: matched?.effect_customer || 'Assembly rejection or line stoppage at customer plant.',
      effectEndUser: matched?.effect_end_user || 'Reduced service life or premature wear.',
      cc: ctqBadge,
      sev: ctqBadge ? Math.max(matched?.sev || 7, 8) : matched?.sev || 7,
      causeMan: matched?.cause_man || 'Operator setup or offset entry error.',
      causeMachine: matched?.cause_machine || 'Tool wear, chuck play, or spindle drift.',
      causeMethod: matched?.cause_method || 'Non-standard first-piece or in-process verification.',
      occ: matched?.occ || 2,
      preventionControl: matched?.prevention_control || 'Approved CNC program, fixture check, and tool change schedule.',
      detectionControl: matched?.detection_control || step.controlMethod || 'First-piece setup and in-process inspection.',
      det: matched?.det || 3,
      recommendedAction: matched?.recommended_action || 'Rework If Possible',
      responsibility: matched?.responsibility || 'PRD/QA',
    };
  });
}

/**
 * Deterministically cascades a complete WM Industries Control Plan from Process Flow + Mapped Balloons + Tooling Library.
 */
export function generateControlPlanFromKnowledgeBase(
  steps: ProcessFlowStep[],
  balloons: BalloonItem[],
  toolingLibrary: ToolingLibraryItem[]
): ControlPlanRow[] {
  const numbered = balloons.filter((b) => !b.isVisual);
  const rows: ControlPlanRow[] = [];

  for (const step of steps) {
    const opStr = String(step.step);
    const opLow = step.operation.toLowerCase();
    const stepBalloons = numbered.filter((b) => String(b.operationNo) === opStr);

    if (stepBalloons.length > 0) {
      for (const b of stepBalloons) {
        const tool = matchToolingLibrary(step, b, toolingLibrary);
        const isIncoming = opLow.includes('incoming') || opLow.includes('inward');
        const isTightOrCtq = Boolean(b.ctq) || b.measuringMethod.toLowerCase().includes('bore') || b.measuringMethod.toLowerCase().includes('micrometer');

        rows.push({
          id: crypto.randomUUID(),
          opNo: opStr,
          processDesc: step.operation,
          machineStation: step.machine || 'CNC / Machining',
          balloonNo: b.balloonNo,
          productChar: b.parameter,
          specTolerance: b.specification,
          specialChar: b.ctq || '',
          toolingInsert: isIncoming ? 'NA' : tool?.tooling_insert || 'Standard Tooling',
          cuttingSpeedRpm: isIncoming ? 'N/A' : tool?.cutting_speed_rpm || 'N/A',
          feedMmRev: isIncoming ? 'N/A' : tool?.feed_mm_rev || 'N/A',
          insertChangeFreq: isIncoming ? 'N/A' : tool?.insert_change_freq || 'N/A',
          evaluationTechnique: b.measuringMethod || tool?.evaluation_technique || 'Vernier Caliper',
          sampleSize: isIncoming ? 'As per SP' : isTightOrCtq ? '1/Hr' : 'First piece',
          responsibility: isIncoming ? 'Quality Inspector' : isTightOrCtq ? 'Quality Inspector / Operator' : 'Quality Inspector',
          controlMethod:
            step.controlMethod ||
            tool?.control_method ||
            (isTightOrCtq ? 'First-Piece & Stagewise Inspection Report' : 'First-Piece Setup Inspection Report'),
          reactionPlan:
            tool?.reaction_plan ||
            (isIncoming
              ? 'Hold lot, inform QA Head, and issue Supplier NC Log'
              : 'Halt machine setup, adjust parameters, and re-approve setup'),
        });
      }
    }

    // Add standard administrative/verification rows for Incoming, Marking, Final PDI, Storage
    if (opLow.includes('incoming') || opLow.includes('inward')) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: step.operation,
        machineStation: step.machine || 'Receiving stock / Inward area',
        balloonNo: '-',
        productChar: 'MTC Verification & Free From Burr, Crack, Rust',
        specTolerance: 'As per Standard',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual & MTC Review',
        sampleSize: '1 per Lot',
        responsibility: 'Quality Inspector',
        controlMethod: 'Work Instruction of Inward Inspection / Inward Log',
        reactionPlan: 'Hold lot, inform QA Head, and issue Supplier NC Log',
      });
    } else if (opLow.includes('marking') || opLow.includes('etch')) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: step.operation,
        machineStation: step.machine || 'Etching / Punch Station',
        balloonNo: '-',
        productChar: 'Sr No, Company Code, Heat Code, Part Name Clarity',
        specTolerance: 'Legible as per Drawing',
        specialChar: '',
        toolingInsert: 'Marking Punch',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual',
        sampleSize: '100%',
        responsibility: 'Quality Inspector',
        controlMethod: 'As per Work Instruction',
        reactionPlan: 'Segregate and re-mark; inform QA Head',
      });
    } else if (opLow.includes('final') || opLow.includes('pdi')) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: step.operation,
        machineStation: step.machine || 'Pre-Dispatch Bench',
        balloonNo: 'All',
        productChar: 'All Ballooned Dimensions & Visual Aesthetics',
        specTolerance: 'Master Drawing',
        specialChar: '',
        toolingInsert: 'All Master Gauges',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Instruments per PDIR',
        sampleSize: 'As per SP',
        responsibility: 'Quality Inspector',
        controlMethod: 'Final PDI Report & Visual Release Sign-off',
        reactionPlan: 'Hold shipment lot, route to MRB for 100% check',
      });
    } else if (opLow.includes('storage') || opLow.includes('store') || opLow.includes('pack')) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: step.operation,
        machineStation: step.machine || 'Finished Goods Store',
        balloonNo: '-',
        productChar: 'Rust Oil, Thread Protection Cap, Wooden Box Packing',
        specTolerance: 'As per Packing Std',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual & Bin Tag',
        sampleSize: '100%',
        responsibility: 'Quality Inspector',
        controlMethod: 'Identification Tag / Store WI',
        reactionPlan: 'Clean, re-oil, repack, and inform QA Head',
      });
    }
  }

  return rows;
}

export function createDefaultPackaging(header: DrawingHeader, balloons: BalloonItem[]): PackagingConfig {
  const hasThread = balloons.some((b) => b.featureType === 'thread');
  const weight = parseFloat(header.weightKg || '0');
  return {
    plasticTray: false,
    woodenBox: true,
    cartonBox: false,
    plasticCover: true,
    protectionCap: hasThread || true,
    piecesPerBox: weight > 7 ? 54 : 60,
    containerClosed: true,
    rustOilNote: '1. Apply Rust preventive oil CASTROL DWX32 Oil, (wherever applicable).',
    threadProtectionNote:
      '2. Cover the external thread and port face with suitable nylon mesh and protection caps wherever applicable.',
    separatorNote:
      '3. Finally pack the components with polythene covers/Bubble Sheet along with the separator in between components to avoid contact.',
  };
}

export function createDefaultPsw(header: DrawingHeader): PswConfig {
  return {
    submissionLevel: 3,
    reasonForSubmission: 'Initial Submission',
    productionProcess: 'MACHINING',
    productionRateQty: 40,
    productionRateHours: 8,
    checkingAidNo: 'WMI/CA/01',
    checkingAidRev: '0',
    purchaseOrderNo: '',
    application: 'Automobile / Hydraulic Cylinder',
    comments: '',
  };
}

export function createDefaultIndexItems(): PpapIndexItem[] {
  return [
    { srNo: '1', requirement: 'Design Record', level3Code: 'S', applicable: 'Customer Drawing' },
    { srNo: '2', requirement: 'Engineering Change Documents, if any', level3Code: 'S', applicable: 'NA' },
    { srNo: '3', requirement: 'Customer Engineering Approval, if required', level3Code: 'S', applicable: 'NA' },
    { srNo: '4', requirement: 'Design FMEA', level3Code: 'S', applicable: 'NA' },
    { srNo: '5', requirement: 'Process Flow Diagram', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '6', requirement: 'Process FMEA', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '7', requirement: 'Control Plan', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '8', requirement: 'Measurement System Analysis Study', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '9', requirement: 'Dimensional Results', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '10', requirement: 'Material / Performance Test Results', level3Code: 'S', applicable: 'NA' },
    { srNo: '11', requirement: 'Initial Process Studies (SPC)', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '12', requirement: 'Qualified Laboratory Documents', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '13', requirement: 'Appearance Approval Report (AAR), if applicable', level3Code: 'S', applicable: 'NA' },
    { srNo: '14', requirement: 'Sample Production Parts', level3Code: 'S', applicable: 'NA' },
    { srNo: '15', requirement: 'Master Sample', level3Code: 'R', applicable: 'NA' },
    { srNo: '16', requirement: 'Checking Aids', level3Code: 'R', applicable: 'Applicable' },
    { srNo: '17', requirement: 'Customer Specific Requirements', level3Code: 'S', applicable: 'NA' },
    { srNo: '17.3', requirement: 'Packaging STD', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '18', requirement: 'Part Submission Warrant (PSW)', level3Code: 'S', applicable: 'Applicable' },
  ];
}

export function createDefaultSpcConfig(balloons: BalloonItem[]): SpcConfig {
  const numbered = balloons.filter((b) => !b.isVisual && b.minVal !== '-' && b.maxVal !== '-');
  const candidate =
    numbered.find((b) => b.ctq && (b.featureType === 'inner_diameter' || b.featureType === 'bore')) ||
    numbered.find((b) => b.ctq) ||
    numbered.find((b) => b.measuringMethod.toLowerCase().includes('bore')) ||
    numbered[0];

  return {
    characteristic: candidate ? `${candidate.parameter} ${candidate.specification}` : 'Main Bore ID',
    instrument: candidate?.measuringMethod || 'Bore Gauge',
    leastCount: candidate?.leastCount?.replace(/^LC:\s*/i, '') || '0.001',
    operation: candidate?.operationName || 'CNC',
    utl: candidate?.maxVal || '',
    ltl: candidate?.minVal || '',
    readings: [],
  };
}

function parseInstrumentRange(rangeSpec: string): [number, number] | null {
  const m = (rangeSpec || '').match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2])];
}

function nominalNumber(b: BalloonItem): number | null {
  const n = parseFloat((b.nominal || b.specification || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function createDefaultMsaConfigs(
  balloons: BalloonItem[],
  instruments: InstrumentItem[],
  settings?: PlantSettings | null,
  generalTolDistance: number | null = 0.25
): MsaStudyConfig[] {
  const numericDims = balloons
    .filter(
      (b) =>
        !b.isVisual &&
        !['gdt', 'thread', 'surface_finish', 'process', 'chamfer', 'radius'].includes(b.featureType) &&
        nominalNumber(b) !== null
    )
    .sort((a, b) => {
      // 1. Prioritize CTQ / special characteristics
      const aCtq = a.ctq && a.ctq !== '-' ? 1 : 0;
      const bCtq = b.ctq && b.ctq !== '-' ? 1 : 0;
      if (aCtq !== bCtq) return bCtq - aCtq;

      // 2. Prioritize explicit tolerance over general tolerance
      const aHasTol = a.minVal !== '-' && a.maxVal !== '-' ? 1 : 0;
      const bHasTol = b.minVal !== '-' && b.maxVal !== '-' ? 1 : 0;
      if (aHasTol !== bHasTol) return bHasTol - aHasTol;

      // 3. Tightest tolerance span first (e.g., +0.1/0 span 0.1 before ±0.25 span 0.5)
      if (aHasTol && bHasTol) {
        const aSpan = Math.abs(parseFloat(a.maxVal) - parseFloat(a.minVal));
        const bSpan = Math.abs(parseFloat(b.maxVal) - parseFloat(b.minVal));
        if (Number.isFinite(aSpan) && Number.isFinite(bSpan) && Math.abs(aSpan - bSpan) > 1e-6) {
          return aSpan - bSpan;
        }
      }

      // 4. Larger nominal bore/feature first (e.g., Ø65.1 before Ø11)
      return (nominalNumber(b) ?? 0) - (nominalNumber(a) ?? 0);
    });

  const usedIds = new Set<string>();

  function pickCompatiblePair(
    preferredGageKeywords: string[],
    fallbackGauge: { name: string; id: string; range: string }
  ): { inst: { name: string; id: string; range: string }; dim: BalloonItem | null } {
    // Find best matching dimension + an instrument whose type AND numeric range cover it
    for (const kw of preferredGageKeywords) {
      const matchingDims = numericDims.filter(
        (b) => !usedIds.has(b.id) && b.measuringMethod.toLowerCase().includes(kw)
      );
      for (const dim of matchingDims) {
        const nom = nominalNumber(dim)!;
        const inst = instruments.find((i) => {
          if (!i.instrument_name.toLowerCase().includes(kw)) return false;
          const rng = parseInstrumentRange(i.range_spec);
          return !rng || (nom >= rng[0] && nom <= rng[1]);
        });
        if (inst) {
          usedIds.add(dim.id);
          return {
            inst: { name: inst.instrument_name, id: inst.instrument_id, range: inst.range_spec },
            dim,
          };
        }
      }
    }

    // Fallback: pick any unused numeric dim and find a range-compatible instrument
    const anyDim = numericDims.find((b) => !usedIds.has(b.id)) || numericDims[0] || null;
    if (anyDim) {
      usedIds.add(anyDim.id);
      const nom = nominalNumber(anyDim)!;
      const inst = instruments.find((i) => {
        const rng = parseInstrumentRange(i.range_spec);
        return rng && nom >= rng[0] && nom <= rng[1];
      });
      if (inst) {
        return {
          inst: { name: inst.instrument_name, id: inst.instrument_id, range: inst.range_spec },
          dim: anyDim,
        };
      }
    }
    return { inst: fallbackGauge, dim: anyDim };
  }

  function limitsFor(dim: BalloonItem | null): { upper: string; lower: string } {
    if (!dim) return { upper: '', lower: '' };
    if (dim.minVal !== '-' && dim.maxVal !== '-') {
      return { upper: dim.maxVal, lower: dim.minVal };
    }
    const nom = nominalNumber(dim);
    const tol = generalTolDistance ?? 0.25;
    if (nom !== null) {
      return {
        upper: String(Math.round((nom + tol) * 1000) / 1000),
        lower: String(Math.round((nom - tol) * 1000) / 1000),
      };
    }
    return { upper: '', lower: '' };
  }

  const p1 = pickCompatiblePair(['bore', 'height'], {
    name: 'Bore Gauge',
    id: 'WMI/BG/08',
    range: '0 - 150 mm',
  });
  const p2 = pickCompatiblePair(['micrometer', 'bore', 'height'], {
    name: 'Digital Height Gauge',
    id: 'WMI/DHG/01',
    range: '0 - 600 mm',
  });
  const p3 = pickCompatiblePair(['vernier', 'height'], {
    name: 'Digital Vernier Caliper',
    id: 'WMI/DVC/01',
    range: '0 - 300 mm',
  });

  const pairs = [
    { id: 'msa-1', title: 'MSA 1', ...p1 },
    { id: 'msa-2', title: 'MSA 2', ...p2 },
    { id: 'msa-3', title: 'MSA 3', ...p3 },
  ];

  return pairs.map((p) => {
    const lim = limitsFor(p.dim);
    return {
      id: p.id,
      title: p.title,
      gaugeName: p.inst.name,
      gaugeNumber: p.inst.id,
      rangeSpec: p.inst.range,
      characteristic: p.dim ? `${p.dim.parameter} ${p.dim.specification}` : 'Characteristic',
      upperSpec: lim.upper,
      lowerSpec: lim.lower,
      appraiserA: settings?.prepared_by || 'Mr. Rakesh',
      appraiserB: 'Mr. Ashraf',
      appraiserC: 'Mr. More',
      readings: [],
    };
  });
}

/**
 * Deterministic AIAG 4th Ed. Gage R&R (10 parts x 3 appraisers x 3 trials = 90 readings) calculator.
 * Readings are ordered: Appraiser A (T1 P1..P10, T2 P1..P10, T3 P1..P10), Appraiser B (...), Appraiser C (...).
 */
export function computeMsaStats(readings: number[] | undefined, lower: number, upper: number) {
  if (!readings || readings.length < 90 || !Number.isFinite(lower) || !Number.isFinite(upper) || upper <= lower) {
    return null;
  }
  const appAvgs: number[] = [];
  const appRangeAvgs: number[] = [];
  const partSums = new Array(10).fill(0);

  for (let a = 0; a < 3; a++) {
    let aSum = 0;
    let rSum = 0;
    for (let p = 0; p < 10; p++) {
      const t1 = readings[a * 30 + 0 * 10 + p];
      const t2 = readings[a * 30 + 1 * 10 + p];
      const t3 = readings[a * 30 + 2 * 10 + p];
      aSum += t1 + t2 + t3;
      partSums[p] += t1 + t2 + t3;
      rSum += Math.max(t1, t2, t3) - Math.min(t1, t2, t3);
    }
    appAvgs.push(aSum / 30);
    appRangeAvgs.push(rSum / 10);
  }

  const rBarBar = (appRangeAvgs[0] + appRangeAvgs[1] + appRangeAvgs[2]) / 3;
  const xDiff = Math.max(...appAvgs) - Math.min(...appAvgs);
  const partAvgs = partSums.map((s) => s / 9);
  const rp = Math.max(...partAvgs) - Math.min(...partAvgs);

  const ev = rBarBar * 0.5908;
  const avSq = (xDiff * 0.5231) ** 2 - (ev ** 2) / 30;
  const av = Math.sqrt(Math.max(0, avSq));
  const grr = Math.sqrt(ev ** 2 + av ** 2);
  const pv = rp * 0.3146;
  const tol = (upper - lower) / 6;
  const pctGrr = tol > 0 ? 100 * (grr / tol) : 0;
  const ndc = grr > 0 ? Math.floor(1.41 * (pv / grr)) : 0;

  return {
    ev: Number(ev.toFixed(5)),
    av: Number(av.toFixed(5)),
    grr: Number(grr.toFixed(5)),
    pctGrr: Number(pctGrr.toFixed(2)),
    ndc,
    verdict: pctGrr < 10 ? 'ACCEPTABLE (<10%)' : pctGrr <= 30 ? 'MARGINAL (10-30%)' : 'UNACCEPTABLE (>30%)',
  };
}

/**
 * Deterministic SPC statistics calculator (for QA-entered readings).
 */
export function computeSpcStats(readings: number[], ltl: number, utl: number) {
  if (readings.length < 5 || !Number.isFinite(ltl) || !Number.isFinite(utl) || utl <= ltl) {
    return null;
  }
  const n = readings.length;
  const mean = readings.reduce((a, b) => a + b, 0) / n;
  const variance = readings.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  const specWidth = utl - ltl;
  const pp = sd > 0 ? specWidth / (6 * sd) : 0;
  const ppk = sd > 0 ? Math.min((utl - mean) / (3 * sd), (mean - ltl) / (3 * sd)) : 0;
  const outOfSpec = readings.filter((v) => v < ltl || v > utl).length;
  return {
    count: n,
    mean: Number(mean.toFixed(4)),
    sd: Number(sd.toFixed(5)),
    pp: Number(pp.toFixed(3)),
    ppk: Number(ppk.toFixed(3)),
    outOfSpec,
    verdict: ppk >= 1.67 ? 'EXCELLENT' : ppk >= 1.33 ? 'CAPABLE' : 'NEEDS IMPROVEMENT',
  };
}
