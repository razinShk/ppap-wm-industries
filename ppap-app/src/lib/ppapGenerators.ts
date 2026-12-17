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

function normalizeMachineForStep(step: ProcessFlowStep): string {
  const opLow = (step.operation || '').toLowerCase();
  const m = (step.machine || '').trim();
  if (opLow.includes('incoming') || opLow.includes('inward')) return m || 'Receiving stock / Inward area';
  if (opLow.includes('hmc') || opLow.includes('cross bore') || opLow.includes('total length')) {
    if (!m || m.toLowerCase().includes('vmc') || m.toLowerCase().includes('drill')) {
      return '(HMC) Horizontal Milling Machine with Locator';
    }
  }
  if (opLow.includes('rough turning') || opLow.includes('id turning')) return m || 'CNC Turning';
  if (opLow.includes('marking') || opLow.includes('etch')) return m || 'Etching / Punch Station';
  if (opLow.includes('final') || opLow.includes('pdi')) return m || 'Pre-Dispatch Bench';
  if (opLow.includes('storage') || opLow.includes('store') || opLow.includes('pack')) return m || 'Finished Goods Store';
  return m || 'CNC / Machining';
}

/**
 * Matches an operation + individual characteristic against WM Industries' Tooling Library.
 * Characteristic-first matching prevents blanket-assigning drill/tap tools to milled/bored features.
 */
function matchToolingLibrary(
  step: ProcessFlowStep,
  balloon: BalloonItem | null,
  library: ToolingLibraryItem[]
): {
  toolingInsert: string;
  cuttingSpeedRpm: string;
  feedMmRev: string;
  insertChangeFreq: string;
  controlMethod: string;
  reactionPlan: string;
} | null {
  const opLow = (step.operation || '').toLowerCase();
  const machineLow = normalizeMachineForStep(step).toLowerCase();
  const paramLow = (balloon?.parameter || '').toLowerCase();
  const specLow = (balloon?.specification || '').toLowerCase();
  const methodLow = (balloon?.measuringMethod || '').toLowerCase();
  const fType = balloon?.featureType || 'other';
  const nomVal = parseFloat((balloon?.nominal || balloon?.specification || '').replace(/[^\d.]/g, ''));

  if (
    opLow.includes('incoming') ||
    opLow.includes('inward') ||
    opLow.includes('marking') ||
    opLow.includes('final') ||
    opLow.includes('pdi') ||
    opLow.includes('storage') ||
    opLow.includes('store')
  ) {
    return null;
  }

  const fromLib = (hit: ToolingLibraryItem | undefined) =>
    hit
      ? {
          toolingInsert: hit.tooling_insert,
          cuttingSpeedRpm: hit.cutting_speed_rpm,
          feedMmRev: hit.feed_mm_rev,
          insertChangeFreq: hit.insert_change_freq,
          controlMethod: hit.control_method,
          reactionPlan: hit.reaction_plan,
        }
      : null;

  // 1. External thread (OD Threading)
  if (fType === 'thread' && methodLow.includes('ring')) {
    return (
      fromLib(library.find((t) => t.operation_name.toLowerCase().includes('od thread'))) || {
        toolingInsert: 'Threading Insert (16ER)',
        cuttingSpeedRpm: '350',
        feedMmRev: '2.0',
        insertChangeFreq: '50',
        controlMethod: 'First-Piece & Hourly Thread Ring Gauge',
        reactionPlan: 'Replace threading insert, verify pitch, quarantine last 5 parts',
      }
    );
  }

  // 2. Internal thread / small drilled holes (<= Ø16mm) — exclude depth/length/CD features like "Drill Depth 13"!
  const isSmallDrillHole =
    (fType === 'inner_diameter' || fType === 'bore') &&
    Number.isFinite(nomVal) &&
    nomVal <= 16;
  const isSmallDrillDepth = fType === 'depth' && Number.isFinite(nomVal) && nomVal <= 30;

  if (isSmallDrillDepth) {
    return {
      toolingInsert: 'Standard Tooling',
      cuttingSpeedRpm: 'N/A',
      feedMmRev: 'N/A',
      insertChangeFreq: 'N/A',
      controlMethod: 'First-Piece Setup Inspection Report',
      reactionPlan: 'Adjust Z-axis depth offset and verify first piece',
    };
  }

  if (fType === 'thread' || isSmallDrillHole || (opLow.includes('drill') && !opLow.includes('cross bore') && fType !== 'center_distance' && fType !== 'length')) {
    const hit = fromLib(library.find((t) => t.operation_name.toLowerCase().includes('drill')));
    if (fType === 'thread') {
      // Never copy 900 RPM / 80 feed center-drill speeds onto a rigid tap!
      return {
        toolingInsert: 'Standard Tooling',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Replace worn tap and re-check previous 5 parts with Thread Plug Gauge',
      };
    }
    return {
      toolingInsert: isSmallDrillHole ? 'B4 CENTER DRILL / HSS Drill' : hit?.toolingInsert || 'Standard Tooling',
      cuttingSpeedRpm: hit?.cuttingSpeedRpm || '900',
      feedMmRev: hit?.feedMmRev || '80',
      insertChangeFreq: hit?.insertChangeFreq || '60',
      controlMethod: 'First-Piece Setup Inspection Report',
      reactionPlan: 'Replace worn drill/tap and check previous 5 parts',
    };
  }

  // 3. Surface finish / Radius / Chamfer / GD&T — controlled by machine tooling, no separate insert change
  if (fType === 'surface_finish' || fType === 'radius' || fType === 'chamfer' || fType === 'gdt') {
    return {
      toolingInsert: fType === 'radius' && opLow.includes('pin') ? 'Forming Tool' : 'Standard Tooling',
      cuttingSpeedRpm: 'N/A',
      feedMmRev: 'N/A',
      insertChangeFreq: 'N/A',
      controlMethod: 'First-Piece Setup Inspection Report',
      reactionPlan:
        fType === 'gdt'
          ? 'Check fixture locator / clamping alignment and re-verify first piece'
          : 'Check insert wear, replace insert, and re-verify surface/profile',
    };
  }

  // 4. HMC / Cross Bore / Total Length Milling
  if (
    machineLow.includes('hmc') ||
    opLow.includes('hmc') ||
    opLow.includes('cross bore') ||
    opLow.includes('total length') ||
    opLow.includes('milling')
  ) {
    const hmcHit = fromLib(library.find((t) => t.operation_name.toLowerCase().includes('hmc')));
    if (fType === 'inner_diameter' || fType === 'bore') {
      return {
        toolingInsert: 'Fine Boring Bar / Standard Tooling',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        controlMethod: 'First-Piece Setup Inspection Report / In-Process Inspection Report (Y)',
        reactionPlan: 'Check fixture locator, adjust boring bar offset, and re-verify 100% since last good check',
      };
    }
    if (isSmallDrillDepth) {
      return {
        toolingInsert: 'Standard Tooling',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Adjust Z-axis depth offset and verify first piece',
      };
    }
    return (
      hmcHit || {
        toolingInsert: 'NNMU 0.8',
        cuttingSpeedRpm: '600',
        feedMmRev: '150',
        insertChangeFreq: '10',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Check fixture locator, replace insert, and re-verify',
      }
    );
  }

  // 5. Pin Dia Finish / Grinding
  if (opLow.includes('pin') || opLow.includes('grind')) {
    if (fType === 'outer_diameter') {
      return (
        fromLib(library.find((t) => t.operation_name.toLowerCase().includes('pin'))) || {
          toolingInsert: 'VNMG 0.4',
          cuttingSpeedRpm: '550',
          feedMmRev: '0.15',
          insertChangeFreq: '60',
          controlMethod: 'First-Piece Setup Inspection Report / In-Process Inspection Report (Y)',
          reactionPlan: 'Adjust CNC wear offset and verify cylindricity/runout',
        }
      );
    }
    return {
      toolingInsert: 'Standard Tooling',
      cuttingSpeedRpm: 'N/A',
      feedMmRev: 'N/A',
      insertChangeFreq: 'N/A',
      controlMethod: 'First-Piece Setup Inspection Report',
      reactionPlan: 'Halt machine setup, adjust parameters, and re-approve setup',
    };
  }

  // 6. CNC Turning / ID Rough Turning
  if (opLow.includes('turning') || machineLow.includes('turning')) {
    if (fType === 'depth') {
      return {
        toolingInsert: 'Standard Tooling',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Halt machine setup, adjust Z-offset, and re-approve setup',
      };
    }
    // Use word-boundary /\b(id|bore)\b/ so words like "One Side Face" or "Groove Width" don't false-match "id"!
    if (fType === 'inner_diameter' || fType === 'bore' || /\b(id|bore|c-bore|counterbore)\b/i.test(paramLow)) {
      return (
        fromLib(library.find((t) => t.tooling_insert.includes('TNMG'))) || {
          toolingInsert: 'TNMG 0.4',
          cuttingSpeedRpm: '400',
          feedMmRev: '0.3',
          insertChangeFreq: '60',
          controlMethod: 'First-Piece Setup Inspection Report / Stagewise Inspection Report',
          reactionPlan: 'Adjust tool wear offset and re-verify 100% since last good check',
        }
      );
    }
    return (
      fromLib(library.find((t) => t.tooling_insert.includes('CNMG'))) || {
        toolingInsert: 'CNMG 1.2',
        cuttingSpeedRpm: '450',
        feedMmRev: '0.2',
        insertChangeFreq: '80',
        controlMethod: 'First-Piece Setup Inspection Report',
        reactionPlan: 'Halt machine setup, adjust parameters, and re-approve setup',
      }
    );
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

function getOperationReactionPlan(step: ProcessFlowStep): string {
  const opLow = `${step.operation || ''} ${step.machine || ''}`.toLowerCase();
  if (opLow.includes('incoming') || opLow.includes('inward')) {
    return 'Hold lot, inform QA Head, and issue Supplier NC Log';
  }
  if (opLow.includes('induction') || opLow.includes('heat treat') || opLow.includes('harden')) {
    return 'Quarantine lot, verify coil power/quench settings, and re-test hardness & etch';
  }
  if (opLow.includes('grind')) {
    return 'Dress grinding wheel, adjust feed offset, and re-verify 100% since last good check';
  }
  if (opLow.includes('od thread') || opLow.includes('threading')) {
    return 'Replace threading insert, verify pitch with Thread Ring Gauge, and check last 5 parts';
  }
  if (opLow.includes('hmc') || opLow.includes('cross bore') || opLow.includes('total length') || opLow.includes('milling')) {
    return 'Check fixture locator, adjust tool offset / replace insert, and re-verify';
  }
  if (opLow.includes('drill') || opLow.includes('tap')) {
    return 'Replace worn drill/tap and re-check previous 5 parts';
  }
  if (opLow.includes('turning') || opLow.includes('facing') || opLow.includes('boring')) {
    return 'Halt machine setup, adjust parameters, and re-approve setup';
  }
  if (opLow.includes('marking') || opLow.includes('etch')) {
    return 'Segregate and re-mark; inform QA Head';
  }
  if (opLow.includes('final') || opLow.includes('pdi') || opLow.includes('audit')) {
    return 'Hold shipment lot, route to Material Review Board (MRB) for 100% check';
  }
  if (opLow.includes('storage') || opLow.includes('store') || opLow.includes('pack')) {
    return 'Clean, re-oil, repack, and inform QA Head';
  }
  return 'Halt machine setup, adjust parameters, and re-approve setup';
}

/**
 * Deterministic PFD anchor matcher: if a unique numeric nominal or standard token (e.g. "106.80", "98.20",
 * "135.30", "290.0", "DIN 332") is explicitly written inside a single PFD step's productChars, lock it to that step.
 */
export function deterministicPfdAnchors(
  steps: ProcessFlowStep[],
  balloons: BalloonItem[]
): Map<string, { operationNo: string; operationName: string }> {
  const anchors = new Map<string, { operationNo: string; operationName: string }>();
  const mfgSteps = steps.filter((s) => {
    const op = s.operation.toLowerCase();
    return (
      !op.includes('marking') &&
      !op.includes('final') &&
      !op.includes('pdi') &&
      !op.includes('storage') &&
      !op.includes('store')
    );
  });

  for (const b of balloons) {
    if (b.isVisual) continue;
    const rawNom = (b.nominal || b.specification || '').trim();
    if (/din\s*332|centre\s*a4|center\s*a4/i.test(`${b.specification} ${b.rawText || ''}`)) {
      const centerStep = mfgSteps.find((s) =>
        /cent(re|er)/i.test(`${s.operation} ${s.productChars}`)
      );
      if (centerStep) {
        anchors.set(String(b.balloonNo), {
          operationNo: String(centerStep.step),
          operationName: centerStep.operation,
        });
        continue;
      }
    }

    // Never numeric-anchor angles (e.g. 60° colliding with 60.0 pin length), GD&T, radii, chamfers, surface finish, or process notes
    if (
      ['angle', 'gdt', 'surface_finish', 'radius', 'chamfer', 'process', 'thread'].includes(b.featureType)
    ) {
      continue;
    }

    const numMatch = rawNom.replace(/[ØøR]/gi, '').match(/^\d+(?:\.\d+)?/);
    if (!numMatch) continue;
    const val = parseFloat(numMatch[0]);
    if (!Number.isFinite(val) || val < 15) continue; // skip small integers like 1..14 that collide with tolerances/depths/threads

    // Find PFD steps whose productChars explicitly mention this exact nominal (excluding thread sizes like M10, Ra values, and ± tolerances)
    const hits = mfgSteps.filter((s) => {
      const cleaned = (s.productChars || '')
        .replace(/[±]\s*\d+(?:\.\d+)?/g, ' ')
        .replace(/[+-]\s*\d+(?:\.\d+)?\s*\/\s*[+-]?\s*\d+(?:\.\d+)?/g, ' ')
        .replace(/\bM\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?/gi, ' ')
        .replace(/\bRa\s*\d+(?:\.\d+)?/gi, ' ');
      const nums = (cleaned.match(/\d+(?:\.\d+)?/g) || []).map((x) => parseFloat(x));
      return nums.some((n) => Math.abs(n - val) < 1e-4);
    });
    if (hits.length === 1) {
      anchors.set(String(b.balloonNo), {
        operationNo: String(hits[0].step),
        operationName: hits[0].operation,
      });
    }
  }
  return anchors;
}

/**
 * Validates that an existing Control Plan's operations match the active PFD 1-to-1.
 * Prevents stale Control Plan rows from a previous part or previous PFD from ever leaking into exports.
 */
export function isControlPlanSyncedWithPfd(
  rows: ControlPlanRow[],
  steps: ProcessFlowStep[]
): boolean {
  if (steps.length === 0) return rows.length === 0;
  if (rows.length === 0) return false;
  const expectedOps = steps.map((s) => `${s.step}||${s.operation.replace(/\bfinesh\b/gi, 'Finish').trim().toLowerCase()}`);
  const actualSet = new Set(
    rows.map((r) => `${r.opNo}||${(r.processDesc || '').replace(/\bfinesh\b/gi, 'Finish').trim().toLowerCase()}`)
  );
  if (actualSet.size !== expectedOps.length) return false;
  return expectedOps.every((k) => actualSet.has(k));
}

/**
 * Orders characteristics within a machining operation in natural CNC/HMC shop-floor sequence:
 * 1. Primary Facing / Milling Lengths & Center Distances (carries primary facing/milling insert CNMG / NNMU)
 * 2. Main Bores / ODs (> Ø16mm) -> Associated Depths -> Radii/Chamfers -> GD&T
 * 3. Drilled Holes (<= Ø16mm) -> Drill Depths -> Threads / Taps
 * 4. Surface Finish & Process checks (inspected after machining passes complete)
 */
function machiningSequenceRank(b: BalloonItem): number {
  const nom = parseFloat((b.nominal || b.specification || '').replace(/[^\d.]/g, ''));
  const pLow = (b.parameter || '').toLowerCase();
  const f = b.featureType;

  if (f === 'length') return 10;
  // Rank boss spot-face ("Centre to Flat") with the grease-port/drill group so primary milled faces (105, 118) carry NNMU 0.8
  if (f === 'center_distance' && /flat|boss|spot/i.test(pLow)) return 48;
  if (f === 'center_distance') return 15;
  if (f === 'outer_diameter') return 20;
  if ((f === 'inner_diameter' || f === 'bore') && (!Number.isFinite(nom) || nom > 16)) {
    return b.ctq ? 24 : 26; // Finish CTQ C-Bore / Cross-Bore first (carries TNMG 0.4), then secondary Through ID
  }
  if (f === 'radius' || f === 'chamfer' || f === 'angle') return 30;
  if (f === 'depth' && !pLow.includes('drill') && (!Number.isFinite(nom) || nom > 25)) return 32;
  if (f === 'gdt') return 35;
  if ((f === 'inner_diameter' || f === 'bore') && Number.isFinite(nom) && nom <= 16) {
    return 50 + (nom || 0) * 0.01; // Group Ø8.5 -> Ø11 together in ascending drill size
  }
  if (f === 'depth') return 55; // Drill depth right after drills
  if (f === 'thread') return 60; // Tap right after drill & drill depth
  if (f === 'surface_finish') return 80;
  if (f === 'process') return 85;
  return 70;
}

function formatControlPlanSpec(b: BalloonItem, generalTolDistance?: number | null): string {
  const spec = (b.specification || '').trim();
  if (!spec) return '-';
  // Never invent tolerances on reference/as-forged dims, threads, GD&T, radii, chamfers, surface finish, or process specs
  if (
    b.isReference ||
    ['thread', 'gdt', 'radius', 'chamfer', 'surface_finish', 'process', 'angle', 'visual', 'other'].includes(
      b.featureType
    )
  ) {
    return spec;
  }
  // If spec already contains +/-, ±, /, or fit code, keep as-is
  if (/[±/]|\+\/-|[A-Za-z]\d{1,2}\b/.test(spec)) {
    return spec;
  }
  // Only append title-block general tolerance if explicitly present on the drawing header (never invent 0.25)
  const genTol = generalTolDistance;
  if (genTol != null && Number.isFinite(genTol) && genTol > 0) {
    return `${spec} ±${genTol}`;
  }
  return spec;
}

/**
 * Deterministically cascades a complete WM Industries Control Plan from Process Flow + Mapped Balloons + Tooling Library.
 * Guarantees 100% 1-to-1 operation coverage with the PFD (zero PFD steps dropped).
 */
export function generateControlPlanFromKnowledgeBase(
  steps: ProcessFlowStep[],
  balloons: BalloonItem[],
  toolingLibrary: ToolingLibraryItem[],
  header?: DrawingHeader
): ControlPlanRow[] {
  const numbered = balloons.filter((b) => !b.isVisual);
  const rows: ControlPlanRow[] = [];
  const ctqList = numbered.filter((b) => b.ctq && b.ctq !== '-');
  const firstStepNo = steps.length > 0 ? Math.min(...steps.map((s) => s.step)) : 10;

  for (const step of steps) {
    const opStr = String(step.step);
    const opDesc = (step.operation || '').replace(/\bfinesh\b/gi, 'Finish');
    const opLow = opDesc.toLowerCase();
    const machineStation = normalizeMachineForStep(step);
    const opReactionPlan = getOperationReactionPlan(step);
    const stepBalloons = numbered
      .filter((b) => String(b.operationNo) === opStr)
      .sort((a, b) => {
        const diff = machiningSequenceRank(a) - machiningSequenceRank(b);
        if (Math.abs(diff) > 1e-4) return diff;
        return a.sortOrder - b.sortOrder;
      });

    const isInitialIncoming =
      step.step === firstStepNo && (opLow.includes('incoming') || opLow.includes('inward') || opLow.includes('receiv'));
    const isMidRouteOutsourced =
      !isInitialIncoming &&
      (opLow.includes('hardening') ||
        opLow.includes('hardning') ||
        opLow.includes('heat treat') ||
        opLow.includes('outsource') ||
        (opLow.includes('inward') && step.step > firstStepNo));
    const isMarking = opLow.includes('marking') || opLow.includes('etch');
    const isFinal = opLow.includes('final') || opLow.includes('pdi') || opLow.includes('audit');
    const isStorage = opLow.includes('storage') || opLow.includes('store') || opLow.includes('pack');
    const pfdMentionsInProcessY = /\(y\)|in-process|stagewise/i.test(step.controlMethod || '');

    // Track primary cutting tools already emitted in this operation so secondary features use Standard Tooling (N/A)
    const usedToolsInOp = new Set<string>();

    if (stepBalloons.length > 0) {
      for (const b of stepBalloons) {
        const tool = matchToolingLibrary(step, b, toolingLibrary);
        const isTightOrCtq =
          Boolean(b.ctq) ||
          (b.minVal !== '-' && b.maxVal !== '-' && Math.abs(parseFloat(b.maxVal) - parseFloat(b.minVal)) <= 0.15) ||
          (b.featureType === 'thread' && Boolean(b.ctq));

        let toolName = 'Standard Tooling';
        let rpm = 'N/A';
        let feed = 'N/A';
        let freq = 'N/A';

        if (isInitialIncoming || isMidRouteOutsourced) {
          toolName = 'NA';
        } else if (tool) {
          const toolKey = tool.toolingInsert;
          if (toolKey === 'Standard Tooling' || usedToolsInOp.has(toolKey)) {
            toolName = 'Standard Tooling';
            rpm = 'N/A';
            feed = 'N/A';
            freq = 'N/A';
          } else {
            usedToolsInOp.add(toolKey);
            toolName = tool.toolingInsert;
            rpm = tool.cuttingSpeedRpm;
            feed = tool.feedMmRev;
            freq = tool.insertChangeFreq;
          }
        }

        // Hourly In-Process (Y) applies to CTQ/tight dimensional features (bores, ODs, threads, grooves) — NOT GD&T or reference dims
        const isDimensionalForHourly =
          !b.isReference &&
          ['inner_diameter', 'bore', 'outer_diameter', 'thread'].includes(b.featureType);
        const useHourlyY =
          !isInitialIncoming &&
          !isMidRouteOutsourced &&
          isDimensionalForHourly &&
          (isTightOrCtq ||
            (pfdMentionsInProcessY &&
              (b.featureType === 'inner_diameter' || b.featureType === 'bore') &&
              b.measuringMethod.toLowerCase().includes('bore')));

        const incomingSpec = (() => {
          const base = (b.specification || '').trim() || '-';
          if (!isInitialIncoming) return formatControlPlanSpec(b, header?.generalTolDistance);
          const hasExplicitTol = /[±/]|\+\/-/.test(base);
          if (hasExplicitTol) return base;
          const castRef = header?.modelNo ? `Forging Drg ${header.modelNo}` : 'Forging Drg';
          return `${base} (Ref — ${castRef})`;
        })();

        rows.push({
          id: crypto.randomUUID(),
          opNo: opStr,
          processDesc: opDesc,
          machineStation,
          balloonNo: b.balloonNo,
          productChar: b.parameter,
          specTolerance: incomingSpec,
          specialChar: b.ctq || '',
          toolingInsert: toolName,
          cuttingSpeedRpm: rpm,
          feedMmRev: feed,
          insertChangeFreq: freq,
          // All 10 manual WM Industries Control Plans use Vernier Caliper for Op 10 Incoming dimensional checks
          evaluationTechnique: isInitialIncoming
            ? 'Vernier Caliper'
            : b.measuringMethod || 'Vernier Caliper',
          sampleSize: isInitialIncoming || isMidRouteOutsourced ? 'As per SP' : useHourlyY ? '1/Hr' : 'First piece',
          responsibility:
            isInitialIncoming || isMidRouteOutsourced
              ? 'Quality Inspector'
              : useHourlyY
                ? 'Quality Inspector / Operator'
                : 'Quality Inspector',
          controlMethod: isInitialIncoming
            ? 'Work Instruction of Inward Inspection / Inward Inspection Report'
            : isMidRouteOutsourced
              ? step.controlMethod || 'Hardness Test Report & Heat Treatment Certificate Review'
              : useHourlyY
                ? 'First-Piece Setup Inspection Report / In-Process Inspection Report (Y)'
                : tool?.controlMethod || 'First-Piece Setup Inspection Report',
          reactionPlan: opReactionPlan,
        });
      }
    } else if (!isInitialIncoming && !isMidRouteOutsourced && !isMarking && !isFinal && !isStorage) {
      // GAP 2 FIX: Intermediate/setup PFD operation with 0 final-drawing balloons (e.g. Centre Drilling A4 Size,
      // Rough OD Pin Turning 63±0.5, Trunnion Rough ID Turning). NEVER drop a PFD step from the Control Plan!
      const fallbackItems = (step.productChars || opDesc)
        .split(/[•;\n]+|,\s*(?=[A-Z•])/g)
        .map((s) => s.replace(/^[-•\s]+/, '').trim())
        .filter((s) => s && s.toLowerCase() !== 'none');
      const itemsToEmit = fallbackItems.length > 0 ? fallbackItems : [opDesc];

      itemsToEmit.forEach((itemText, idx) => {
        const parenMatch = itemText.match(/^(.+?)\s*[:(]\s*([\dØR±+\-./\sA-Za-z]+)\)?$/);
        const pChar = parenMatch ? parenMatch[1].trim() : itemText;
        const pSpec = parenMatch ? parenMatch[2].trim() : 'As per In-Process Std / WI';
        const tool = matchToolingLibrary(step, null, toolingLibrary);
        rows.push({
          id: crypto.randomUUID(),
          opNo: opStr,
          processDesc: opDesc,
          machineStation,
          balloonNo: '-',
          productChar: pChar,
          specTolerance: pSpec,
          specialChar: '',
          toolingInsert: idx === 0 ? tool?.toolingInsert || 'Standard Tooling' : 'Standard Tooling',
          cuttingSpeedRpm: idx === 0 ? tool?.cuttingSpeedRpm || 'N/A' : 'N/A',
          feedMmRev: idx === 0 ? tool?.feedMmRev || 'N/A' : 'N/A',
          insertChangeFreq: idx === 0 ? tool?.insertChangeFreq || 'N/A' : 'N/A',
          evaluationTechnique: opLow.includes('cent') ? 'Centering Gauge / Visual' : 'Vernier Caliper / Bore Gauge',
          sampleSize: 'First piece',
          responsibility: 'Quality Inspector',
          controlMethod: step.controlMethod || 'First-Piece Setup Inspection Report',
          reactionPlan: opReactionPlan,
        });
      });
    }

    // Add standard administrative/verification rows matching WM Industries' manual Control Plans
    if (isInitialIncoming) {
      const matNote = [
        header?.material ? `Material ${header.material}` : '',
        ...(header?.notes || []).filter((n) => /hardness|bhn|hbw|hrc|nqt|heat/i.test(n)),
      ]
        .filter(Boolean)
        .join(' | ');

      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: '-',
        productChar: matNote ? `MTC Verification (${matNote})` : 'MTC Verification',
        specTolerance: 'As per Standard',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual & MTC Review',
        sampleSize: '1 per Lot',
        responsibility: 'Quality Inspector',
        controlMethod: 'Work Instruction of Inward Inspection / Inward Inspection Report',
        reactionPlan: opReactionPlan,
      });
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: '-',
        productChar: 'Free From Burr, Crack, Rust',
        specTolerance: 'Not Allowed',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual',
        sampleSize: '1',
        responsibility: 'Operator',
        controlMethod: 'Work Instruction of Inward Inspection / Inward Inspection Report',
        reactionPlan: opReactionPlan,
      });
    } else if (isMidRouteOutsourced) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: '-',
        productChar:
          'Heat treatment certificate, Heat treatment graph, Hardness test report, 3.1 Certificate verification',
        specTolerance: 'As per Drawing / Standard',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual Report Checking',
        sampleSize: '1 per Lot',
        responsibility: 'Quality Inspector',
        controlMethod: step.controlMethod || 'Supplier Test Report & Inward Verification Log',
        reactionPlan: opReactionPlan,
      });
    } else if (isMarking) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: '-',
        productChar: 'Sr No, Company Code, Heat Code, Part Name Clarity',
        specTolerance: 'Legible as per Drawing',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Visual',
        sampleSize: '100%',
        responsibility: 'Quality Inspector',
        controlMethod: 'As per Work Instruction',
        reactionPlan: opReactionPlan,
      });
    } else if (isFinal) {
      const ctqSummary =
        ctqList.length > 0
          ? ctqList
              .map((b, idx) => `${idx + 1}) ${b.parameter}: ${b.specification} [${b.ctq}]`)
              .join('\n')
          : '';
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: 'All',
        productChar: 'Dimensions & Visual as per PDI Report',
        specTolerance: 'Master Drawing',
        specialChar: ctqSummary,
        toolingInsert: 'All Master Gauges',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Instruments & Gauges as per PDIR',
        sampleSize: 'As per SP',
        responsibility: 'Quality Inspector',
        controlMethod: 'Final PDI Report & Visual Release Sign-off',
        reactionPlan: opReactionPlan,
      });
    } else if (isStorage) {
      rows.push({
        id: crypto.randomUUID(),
        opNo: opStr,
        processDesc: opDesc,
        machineStation,
        balloonNo: '-',
        productChar: 'As per Work Instruction (Rust Oil, Protection Cap, Wooden Box Packing)',
        specTolerance: 'As per Packing Std',
        specialChar: '',
        toolingInsert: 'NA',
        cuttingSpeedRpm: 'N/A',
        feedMmRev: 'N/A',
        insertChangeFreq: 'N/A',
        evaluationTechnique: 'Storage with Identification Tag',
        sampleSize: '100%',
        responsibility: 'Quality Inspector',
        controlMethod: 'Identification Tag / Store WI',
        reactionPlan: opReactionPlan,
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
    { srNo: '17.1', requirement: 'Customer QA Requirement Sheet', level3Code: 'S', applicable: 'NA' },
    { srNo: '17.2', requirement: 'COC', level3Code: 'S', applicable: 'NA' },
    { srNo: '17.3', requirement: 'Packaging STD', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '17.4', requirement: 'Supplier List', level3Code: 'S', applicable: 'NA' },
    { srNo: '17.5', requirement: 'Routecard', level3Code: 'S', applicable: 'NA' },
    { srNo: '18', requirement: 'Part Submission Warrant (PSW)', level3Code: 'S', applicable: 'Applicable' },
    { srNo: '18.1', requirement: 'Part Submission Warrant (PSW) Scan Copy', level3Code: 'S', applicable: 'NA' },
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
