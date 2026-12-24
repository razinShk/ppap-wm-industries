export interface DrawingHeader {
  partNo: string;
  partName: string;
  modelNo: string;
  drawingRev: string;
  revDate: string;
  customerName: string;
  supplierName: string;
  supplierCode: string;
  material: string;
  weightKg: string;
  generalTolDistance: number | null;
  generalTolAngle: number | null;
  generalTolReadable?: boolean;
  notes: string[];
  qty: string;
  inspectionDate: string;
}

export type FeatureType =
  | 'inner_diameter'
  | 'outer_diameter'
  | 'bore'
  | 'length'
  | 'center_distance'
  | 'depth'
  | 'thread'
  | 'gdt'
  | 'radius'
  | 'chamfer'
  | 'angle'
  | 'surface_finish'
  | 'process'
  | 'visual'
  | 'other';

export interface RawVisionDimension {
  parameter: string;
  rawText: string;
  nominal: string;
  tolerance: string;
  unit?: string;
  datum?: string;
  gdtSymbol?: string;
  gdtModifier?: string;
  threadType?: 'internal' | 'external' | '';
  featureType: FeatureType;
  ctq: string;
  isReference: boolean;
  isTyp?: boolean;
  needsVerification?: boolean;
  verificationNote?: string;
  /** [ymin, xmin, ymax, xmax] normalized 0..1000 */
  bbox: [number, number, number, number];
  /** Optional 0-based page index for multi-page extraction */
  pageIndex?: number;
}

export interface BalloonItem {
  id: string;
  balloonNo: string;
  sortOrder: number;
  isVisual: boolean;
  parameter: string;
  specification: string;
  nominal: string;
  tolerance: string;
  minVal: string;
  maxVal: string;
  measuringMethod: string;
  leastCount: string;
  ctq: string;
  featureType: FeatureType;
  isReference: boolean;
  isTyp?: boolean;
  needsVerification?: boolean;
  verificationNote?: string;
  rawText?: string;
  gdtType?: string;
  gdtSymbol?: string;
  gdtTolerance?: string;
  gdtDatum?: string;
  gdtModifier?: string;
  acceptanceCriteria?: string;
  /** [ymin, xmin, ymax, xmax] normalized 0..1000 in full image coordinates */
  bbox?: [number, number, number, number] | null;
  /** Balloon center X in normalized 0..1000 full image coordinates */
  balloonX?: number | null;
  /** Balloon center Y in normalized 0..1000 full image coordinates */
  balloonY?: number | null;
  /** 0-based page index for multi-page drawings (defaults to 0) */
  pageIndex?: number;
  obs: [string, string, string, string, string];
  remarks: string;
  operationNo?: string;
  operationName?: string;
}

export type PfdSymbol =
  | 'receipt'
  | 'manufacture'
  | 'handling'
  | 'outsourced'
  | 'store'
  | 'inspect'
  | 'manufacture_inspect'
  | 'outsourced_inspect';

export interface ProcessFlowStep {
  id: string;
  step: number;
  symbol: PfdSymbol;
  operation: string;
  machine: string;
  productChars: string;
  processChars: string;
  controlMethod: string;
}

export interface ProcessFlowTemplate {
  id: string;
  company_key?: string;
  template_name: string;
  is_template: boolean;
  steps: Omit<ProcessFlowStep, 'id'>[];
}

export interface MachineWorkCenter {
  id: string;
  machineName: string;
  operationKeywords: string;
  fixtureLocator: string;
  defaultControlMethod: string;
  defaultReactionPlan: string;
}

export interface SamplingRuleSet {
  ctqSampleSize: string;
  ctqControlMethod: string;
  standardSampleSize: string;
  standardControlMethod: string;
  incomingSampleSize: string;
  incomingControlMethod: string;
  outsourcedSampleSize: string;
  outsourcedControlMethod: string;
  finalSampleSize: string;
  finalControlMethod: string;
}

export interface ReactionPlanRules {
  defaultMachining: string;
  ctqOutOfSpec: string;
  incomingNg: string;
  outsourcedNg: string;
  markingNg: string;
  finalNg: string;
  storageNg: string;
}

export interface ControlPlanConfig {
  docFormNo?: string;
  machines?: MachineWorkCenter[];
  samplingRules?: Partial<SamplingRuleSet>;
  reactionPlans?: Partial<ReactionPlanRules>;
  specialCharLegend?: {
    cLabel?: string;
    sLabel?: string;
    fLabel?: string;
    scLabel?: string;
    requireSpcForCtq?: boolean;
  };
}

export interface PlantSettings {
  id?: string;
  company_key?: string;
  supplier_name: string;
  supplier_code: string;
  supplier_address: string;
  supplier_city: string;
  supplier_postal: string;
  supplier_country: string;
  prepared_by: string;
  approved_by: string;
  approver_title: string;
  approver_phone: string;
  core_team: string;
  lab_name: string;
  lab_scope: string;
  lab_nabl: boolean;
  default_customer: string;
  customer_address: string;
  control_plan_config?: ControlPlanConfig;
}

export interface InstrumentItem {
  id: string;
  company_key?: string;
  instrument_name: string;
  range_spec: string;
  instrument_id: string;
  make: string;
  least_count: string;
  calibration_date: string;
  due_date: string;
  is_active?: boolean;
}

export interface FmeaLibraryItem {
  id: string;
  company_key?: string;
  process_category: string;
  process_step: string;
  failure_mode: string;
  effect_next: string;
  effect_customer: string;
  effect_end_user: string;
  sev: number;
  cause_man: string;
  cause_machine: string;
  cause_method: string;
  occ: number;
  prevention_control: string;
  detection_control: string;
  det: number;
  recommended_action: string;
  responsibility: string;
}

export interface ToolingLibraryItem {
  id: string;
  company_key?: string;
  operation_name: string;
  machine_name: string;
  characteristic_type: string;
  tooling_insert: string;
  cutting_speed_rpm: string;
  feed_mm_rev: string;
  insert_change_freq: string;
  evaluation_technique: string;
  sample_size: string;
  control_method: string;
  reaction_plan: string;
}

export interface PfmeaRow {
  id: string;
  opNo: string;
  processStep: string;
  failureMode: string;
  effectNext: string;
  effectCustomer: string;
  effectEndUser: string;
  cc: string;
  sev: number;
  causeMan: string;
  causeMachine: string;
  causeMethod: string;
  occ: number;
  preventionControl: string;
  detectionControl: string;
  det: number;
  recommendedAction: string;
  responsibility: string;
}

export interface ControlPlanRow {
  id: string;
  opNo: string;
  processDesc: string;
  machineStation: string;
  balloonNo: string;
  productChar: string;
  specTolerance: string;
  specialChar: string;
  toolingInsert: string;
  cuttingSpeedRpm: string;
  feedMmRev: string;
  insertChangeFreq: string;
  evaluationTechnique: string;
  sampleSize: string;
  responsibility: string;
  controlMethod: string;
  reactionPlan: string;
}

export interface PackagingConfig {
  plasticTray: boolean;
  woodenBox: boolean;
  cartonBox: boolean;
  plasticCover: boolean;
  protectionCap: boolean;
  piecesPerBox: number;
  containerClosed: boolean;
  rustOilNote: string;
  threadProtectionNote: string;
  separatorNote: string;
}

export interface PswConfig {
  submissionLevel: 1 | 2 | 3 | 4 | 5;
  reasonForSubmission: string;
  productionProcess: string;
  productionRateQty: number;
  productionRateHours: number;
  checkingAidNo: string;
  checkingAidRev: string;
  purchaseOrderNo: string;
  application: string;
  comments: string;
}

export interface SpcConfig {
  characteristic: string;
  instrument: string;
  leastCount: string;
  operation: string;
  utl: string;
  ltl: string;
  /** Optional 50 readings (10 subgroups x 5) — empty by default, never fabricated */
  readings: number[];
}

export interface MsaStudyConfig {
  id: string;
  title: string;
  gaugeName: string;
  gaugeNumber: string;
  rangeSpec: string;
  characteristic: string;
  upperSpec: string;
  lowerSpec: string;
  appraiserA: string;
  appraiserB: string;
  appraiserC: string;
  /** Optional 90 readings (3 appraisers x 3 trials x 10 parts) — empty by default, never fabricated */
  readings?: number[];
}

export interface PpapIndexItem {
  srNo: string;
  requirement: string;
  level3Code: 'S' | 'R';
  applicable: string;
}

export interface PdfTextItem {
  str: string;
  /** [ymin, xmin, ymax, xmax] normalized 0..1000 */
  bbox: [number, number, number, number];
}

export interface RenderedDrawing {
  fileName: string;
  dataUrl: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  /** Exact vector text boxes extracted from PDF pages via pdf.js (empty for PNG/JPG) */
  textItems?: PdfTextItem[];
}

export interface ImageTile {
  id: string;
  label: string;
  dataUrl: string;
  /** Region in normalized 0..1000 of full image */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
