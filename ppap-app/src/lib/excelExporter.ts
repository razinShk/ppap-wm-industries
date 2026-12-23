import ExcelJS from 'exceljs';
import type {
  BalloonItem,
  ControlPlanRow,
  DrawingHeader,
  InstrumentItem,
  MsaStudyConfig,
  PackagingConfig,
  PfmeaRow,
  PlantSettings,
  PpapIndexItem,
  ProcessFlowStep,
  PswConfig,
  SpcConfig,
} from '../types';
import { sanitizeCustomerName } from './engineeringRules';
import { logGeneratedReport } from './adminTelemetry';
import {
  addAttributeSpcSheet,
  addControlPlanSheet,
  addIndexSheet,
  addMsaSheet,
  addPackagingSheet,
  addPfmeaSheet,
  addPswSheet,
  addQualifiedLabSheet,
  addSpcSheet,
} from './ppapCompleteSheets';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'thin', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

function styleCell(
  cell: ExcelJS.Cell,
  opts: {
    bold?: boolean;
    size?: number;
    align?: 'left' | 'center' | 'right';
    fill?: string;
    wrap?: boolean;
    border?: boolean;
  } = {}
) {
  cell.font = {
    name: 'Calibri',
    size: opts.size ?? 10,
    bold: opts.bold ?? false,
    color: { argb: 'FF0F172A' },
  };
  cell.alignment = {
    horizontal: opts.align ?? 'center',
    vertical: 'middle',
    wrapText: opts.wrap ?? true,
  };
  if (opts.fill) {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: opts.fill },
    };
  }
  if (opts.border !== false) {
    cell.border = THIN_BORDER;
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function saveOutputToWorkspace(
  partNo: string,
  fileName: string,
  content: string,
  encoding: 'utf8' | 'base64' = 'utf8'
): Promise<string | null> {
  try {
    const res = await fetch('/api/save-output', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partNo, fileName, content, encoding }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.savedPath || null;
  } catch {
    return null;
  }
}

function addProcessFlowSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  steps: ProcessFlowStep[],
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('Process Flow', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const widths = [8, 9, 9, 9, 9, 9, 9, 34, 34, 28, 34];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:J1');
  ws.getCell('A1').value = 'PROCESS FLOW DIAGRAM';
  styleCell(ws.getCell('A1'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.getCell('K1').value = `WMI/PFD/${header.partNo || 'DRAFT'}`;
  styleCell(ws.getCell('K1'), { bold: true, size: 10, fill: 'FFE2E8F0' });

  const metaRows: Array<[string, string, string, string]> = [
    ['Part Number', header.partNo || '', 'Date of Origin', header.inspectionDate || ''],
    ['Part Revision Number', header.drawingRev || '00', 'Doc Revision & Date', `${header.drawingRev || '00'}/${header.inspectionDate || ''}`],
    ['Part Description', header.partName || '', 'Customer', sanitizeCustomerName(header.customerName)],
    ['Prepared By', settings?.prepared_by || 'Mr. Rakesh', 'Approved By', settings?.approved_by || 'Mr. Vinayak Aute'],
  ];
  metaRows.forEach(([k1, v1, k2, v2], idx) => {
    const r = 3 + idx;
    ws.mergeCells(r, 1, r, 2);
    ws.mergeCells(r, 3, r, 8);
    ws.getCell(r, 1).value = k1;
    ws.getCell(r, 3).value = v1;
    ws.getCell(r, 9).value = k2;
    ws.mergeCells(r, 10, r, 11);
    ws.getCell(r, 10).value = v2;
    [1, 3, 9, 10].forEach((c) => styleCell(ws.getCell(r, c), { bold: c === 1 || c === 9, align: 'left' }));
    ws.getRow(r).height = 20;
  });

  const headers = [
    'STEP',
    'RECEIPT',
    'MANUFACTURE',
    'HANDLING',
    'OUTSOURCED',
    'STORE',
    'CONTROL / INSPECT',
    'DESCRIPTION OF OPERATION',
    'PRODUCT CHARACTERISTICS',
    'PROCESS CHARACTERISTICS',
    'CONTROL METHOD',
  ];
  headers.forEach((h, i) => {
    const cell = ws.getCell(8, i + 1);
    cell.value = h;
    styleCell(cell, { bold: true, size: 9, fill: 'FFE2E8F0' });
  });
  ws.getRow(8).height = 26;

  steps.forEach((s, idx) => {
    const r = 9 + idx;
    ws.getCell(r, 1).value = s.step;
    ws.getCell(r, 2).value = s.symbol === 'receipt' ? '●' : '';
    ws.getCell(r, 3).value = s.symbol === 'manufacture' || s.symbol === 'manufacture_inspect' ? '○' : '';
    ws.getCell(r, 4).value = s.symbol === 'handling' ? '→' : '';
    ws.getCell(r, 5).value = s.symbol === 'outsourced' || s.symbol === 'outsourced_inspect' ? '▽' : '';
    ws.getCell(r, 6).value = s.symbol === 'store' ? '△' : '';
    ws.getCell(r, 7).value =
      s.symbol === 'inspect' || s.symbol === 'manufacture_inspect' || s.symbol === 'outsourced_inspect'
        ? '□'
        : '';
    ws.getCell(r, 8).value = s.machine ? `${s.operation} (${s.machine})` : s.operation;
    ws.getCell(r, 9).value = s.productChars;
    ws.getCell(r, 10).value = s.processChars;
    ws.getCell(r, 11).value = s.controlMethod;
    for (let c = 1; c <= 11; c++) {
      styleCell(ws.getCell(r, c), { align: c >= 8 ? 'left' : 'center', bold: c === 1 || c === 8 });
    }
    ws.getRow(r).height = 28;
  });
}

function parseRangeSpec(rangeSpec: string): [number, number] | null {
  const m = (rangeSpec || '').match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2])];
}

function extractThreadToken(text: string): string | null {
  const s = (text || '').toLowerCase().replace(/\s+/g, '');
  const mMetric = s.match(/m\d+(?:x\d+(?:\.\d+)?)?/);
  if (mMetric) return mMetric[0].split('x')[0]; // e.g., "m10", "m22", "m88"
  const mBsp = s.match(/g\d+\/\d+|bsp|npt/);
  if (mBsp) return mBsp[0];
  return null;
}

function addCheckingAidSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  balloons: BalloonItem[],
  instruments: InstrumentItem[],
  settings?: PlantSettings | null,
  controlPlanRows?: ControlPlanRow[],
  checkingAidRev = '0'
) {
  if (instruments.length === 0) return;
  const numberedBalloons = balloons.filter((b) => !b.isVisual);
  const usedMethods = new Set<string>([
    ...numberedBalloons.map((b) => (b.measuringMethod || '').toLowerCase()),
    ...(controlPlanRows || []).map((r) => (r.evaluationTechnique || '').toLowerCase()),
  ]);

  // Collect actual internal (plug) vs external (ring) thread tokens present on the drawing
  const plugThreads = new Set<string>();
  const ringThreads = new Set<string>();
  for (const b of numberedBalloons) {
    const mLow = (b.measuringMethod || '').toLowerCase();
    if (b.featureType === 'thread' || mLow.includes('thread')) {
      const tok = extractThreadToken(`${b.specification} ${b.nominal} ${b.rawText || ''}`);
      if (tok) {
        if (mLow.includes('ring')) ringThreads.add(tok);
        else plugThreads.add(tok);
      }
    }
  }

  // Compute bore diameter bounds so we pick the right Bore Gauge range (e.g. 50-150 instead of both 0-150 and 50-150)
  const boreNoms = numberedBalloons
    .filter((b) => (b.measuringMethod || '').toLowerCase().includes('bore'))
    .map((b) => parseFloat((b.nominal || b.specification || '').replace(/[^\d.]/g, '')))
    .filter((n) => Number.isFinite(n));
  const allBoresAtLeast50 = boreNoms.length > 0 && boreNoms.every((n) => n >= 50);

  const matched = instruments.filter((inst) => {
    const name = inst.instrument_name.toLowerCase();
    const rng = parseRangeSpec(inst.range_spec);

    // 1. Thread Ring vs Thread Plug gauges: match exact thread size AND ring/plug type
    if (name.includes('thread')) {
      const isRingInst = name.includes('ring');
      const targetSet = isRingInst ? ringThreads : plugThreads;
      if (targetSet.size === 0) return false;
      const instTok = extractThreadToken(`${inst.instrument_name} ${inst.range_spec}`);
      if (!instTok) return true;
      return targetSet.has(instTok);
    }

    // 2. Bore & Micrometer gauges: require method match AND at least one balloon nominal inside range
    if (name.includes('bore') || name.includes('micrometer')) {
      const kw = name.includes('bore') ? 'bore' : 'micrometer';
      const matchingDims = numberedBalloons.filter((b) =>
        (b.measuringMethod || '').toLowerCase().includes(kw)
      );
      const cpUsesKw = Array.from(usedMethods).some((m) => m.includes(kw));
      if (matchingDims.length === 0 && !cpUsesKw) return false;
      if (name.includes('bore') && rng && rng[0] === 0 && rng[1] === 150 && allBoresAtLeast50) {
        // Prefer dedicated 50-150 mm Mitutoyo Bore Gauge when all bores are >= 50 mm
        const has50To150 = instruments.some((other) => {
          if (!other.instrument_name.toLowerCase().includes('bore')) return false;
          const r2 = parseRangeSpec(other.range_spec);
          return Boolean(r2 && r2[0] === 50 && r2[1] === 150);
        });
        if (has50To150) return false;
      }
      if (!rng || matchingDims.length === 0) return true;
      return matchingDims.some((b) => {
        const nom = parseFloat((b.nominal || b.specification || '').replace(/[^\d.]/g, ''));
        return !Number.isFinite(nom) || (nom >= rng[0] && nom <= rng[1]);
      });
    }

    // 3. Specific Vernier subtypes (Depth Vernier vs Inner Groove Vernier vs standard Digital Vernier Caliper)
    if (name.includes('depth')) {
      return Array.from(usedMethods).some((m) => m.includes('depth'));
    }
    if (name.includes('groove')) {
      return Array.from(usedMethods).some((m) => m.includes('groove'));
    }
    if (name.includes('vernier')) {
      return Array.from(usedMethods).some(
        (m) => (m.includes('vernier') || m.includes('vc')) && !m.includes('depth') && !m.includes('groove')
      );
    }

    // 4. General metrology instruments
    for (const m of usedMethods) {
      if (
        (m.includes('height') && name.includes('height')) ||
        (m.includes('roughness') && name.includes('roughness')) ||
        ((m.includes('radius') || m.includes('profile')) && (name.includes('radius') || name.includes('profile'))) ||
        ((m.includes('dial') || m.includes('cmm')) && (name.includes('dial') || name.includes('cmm'))) ||
        ((m.includes('hardness') || m.includes('rockwell') || m.includes('hrc')) &&
          (name.includes('hardness') || name.includes('rockwell'))) ||
        ((m.includes('optical') || m.includes('comparator') || m.includes('projector')) &&
          (name.includes('optical') || name.includes('comparator') || name.includes('projector'))) ||
        ((m.includes('centering') || m.includes('center')) && name.includes('centering')) ||
        (m.includes('pin') && name.includes('pin'))
      ) {
        return true;
      }
    }
    return false;
  });
  // Prefer valid non-expired instruments when another valid instrument of the same category already covers the range
  const today = new Date();
  const nonExpired = matched.filter((i) => !i.due_date || new Date(i.due_date) >= today);
  const filteredMatched = matched.filter((inst) => {
    const isExp = inst.due_date ? new Date(inst.due_date) < today : false;
    if (!isExp) return true;
    // Keep expired gauge only if no non-expired gauge of the same instrument_name exists
    return !nonExpired.some(
      (v) => v.instrument_name.toLowerCase() === inst.instrument_name.toLowerCase()
    );
  });
  const list = filteredMatched.length > 0 ? filteredMatched : instruments;

  const ws = wb.addWorksheet('CHECKING AID', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  [8, 28, 18, 26, 14, 14, 15, 15].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:H1');
  ws.getCell('A1').value = `List of Checking Aids — WMI/CA/01 Rev-${checkingAidRev}`;
  styleCell(ws.getCell('A1'), { bold: true, size: 13, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 24;

  const meta = [
    ['SUPPLIER', settings?.supplier_name || 'WM Industries'],
    ['CUSTOMER', sanitizeCustomerName(header.customerName)],
    ['PART NAME', header.partName || ''],
    ['PART NUMBER', header.partNo || ''],
    ['REV. NO', header.drawingRev || '00'],
  ];
  meta.forEach(([k, v], i) => {
    const r = 2 + i;
    ws.mergeCells(r, 1, r, 3);
    ws.mergeCells(r, 4, r, 8);
    ws.getCell(r, 1).value = k;
    ws.getCell(r, 4).value = v;
    styleCell(ws.getCell(r, 1), { bold: true, align: 'left' });
    styleCell(ws.getCell(r, 4), { align: 'left' });
    ws.getRow(r).height = 19;
  });

  ['SR NO', 'INSTRUMENTS', 'RANGE', 'INSTRUMENTS ID.NO.', 'LEAST COUNT', 'MAKE', 'CALIBRATION DATE', 'DUE DATE'].forEach(
    (h, i) => {
      const c = ws.getCell(7, i + 1);
      c.value = h;
      styleCell(c, { bold: true, size: 10, fill: 'FFE2E8F0' });
    }
  );
  ws.getRow(7).height = 22;

  list.forEach((inst, idx) => {
    const r = 8 + idx;
    const isExpired = inst.due_date ? new Date(inst.due_date) < new Date() : false;
    const vals = [
      idx + 1,
      inst.instrument_name,
      inst.range_spec,
      inst.instrument_id,
      inst.least_count,
      inst.make,
      inst.calibration_date || '',
      inst.due_date || '',
    ];
    vals.forEach((v, i) => {
      const cell = ws.getCell(r, i + 1);
      cell.value = v;
      styleCell(cell, {
        align: i === 1 || i === 3 ? 'left' : 'center',
        fill: isExpired ? 'FFFEE2E2' : undefined,
      });
    });
    ws.getRow(r).height = 20;
  });

  const caFoot = 9 + list.length;
  ws.mergeCells(caFoot, 1, caFoot, 4);
  ws.getCell(caFoot, 1).value = `Prepared By : ${settings?.prepared_by || 'Mr. Rakesh'}`;
  ws.mergeCells(caFoot, 5, caFoot, 8);
  ws.getCell(caFoot, 5).value = `Approved By : ${settings?.approved_by || 'Mr. Vinayak Aute'}`;
  styleCell(ws.getCell(caFoot, 1), { bold: true, align: 'left', border: false });
  styleCell(ws.getCell(caFoot, 5), { bold: true, align: 'left', border: false });
}

/**
 * Generates an Excel workbook matching the exact Hidromas / WM Industries
 * HID-QA-F-02 Dimensional Result format + Design Record + Process Flow + Checking Aid,
 * AND auto-saves a copy + summary.json into /Users/razinshk/Projects/Ppap_WM_Industries/outputs/<PartNo>/
 * so it is immediately accessible from terminal and for comparison.
 */
export async function exportDimensionalResultExcel(
  header: DrawingHeader,
  balloons: BalloonItem[],
  balloonedPngDataUrl?: string | null,
  extras?: {
    processSteps?: ProcessFlowStep[];
    instruments?: InstrumentItem[];
    plantSettings?: PlantSettings | null;
    pfmeaRows?: PfmeaRow[];
    controlPlanRows?: ControlPlanRow[];
    indexItems?: PpapIndexItem[];
    psw?: PswConfig;
    packaging?: PackagingConfig;
    spc?: SpcConfig;
    msaStudies?: MsaStudyConfig[];
    completeMode?: boolean;
  }
): Promise<{ savedPath: string | null; fileName: string; sheetCount: number }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WM Industries AI PPAP';
  wb.created = new Date();

  const isComplete = Boolean(
    extras?.completeMode ||
      (extras?.pfmeaRows && extras.pfmeaRows.length > 0) ||
      (extras?.controlPlanRows && extras.controlPlanRows.length > 0)
  );

  const buildDimensionalResultSheet = () => {
    const ws = wb.addWorksheet('Dimensional Result', {
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

  const colWidths = [
    2.5, // A
    10.5, // B: Baloon No.
    36.0, // C: Parameter
    26.0, // D: Specification (mm)
    13.5, // E: Min
    13.5, // F: Max
    28.0, // G: Measuring Method / LC
    7.5, // H: CTQ
    10.5, // I: Supplier 1
    10.5, // J: Supplier 2
    10.5, // K: Supplier 3
    10.5, // L: Supplier 4
    10.5, // M: Supplier 5
    9.5, // N: Cust 1
    9.5, // O: Cust 2
    9.5, // P: Cust 3
    9.5, // Q: Cust 4
    9.5, // R: Cust 5
    24.0, // S: Remarks
  ];
  colWidths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  // Top Company Banner (Rows 2-4) — always Customer Name, never supplier stamp
  ws.mergeCells('B2:R4');
  ws.getCell('B2').value = sanitizeCustomerName(header.customerName);
  styleCell(ws.getCell('B2'), { bold: true, size: 15, align: 'center', fill: 'FFF8FAFC' });

  ws.getCell('S2').value = 'HID-QA-F-02';
  styleCell(ws.getCell('S2'), { bold: true, size: 10, fill: 'FFF8FAFC' });
  ws.getCell('S3').value = 'Rev.02/02.06.2022';
  styleCell(ws.getCell('S3'), { size: 9, fill: 'FFF8FAFC' });
  ws.getCell('S4').value = '';
  styleCell(ws.getCell('S4'), { size: 9, fill: 'FFF8FAFC' });

  // Title Row (Rows 5-6)
  ws.mergeCells('B5:S6');
  ws.getCell('B5').value = 'Dimensional Result';
  styleCell(ws.getCell('B5'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.getRow(5).height = 18;
  ws.getRow(6).height = 18;

  // Metadata Row 7
  const supplierDisplay = extras?.plantSettings?.supplier_name || header.supplierName || 'W M INDUSTRIES';
  const supplierCodeDisplay = extras?.plantSettings?.supplier_code || header.supplierCode || 'WMI';
  ws.mergeCells('B7:F7');
  ws.getCell('B7').value = `Supplier Name : ${supplierDisplay}`;
  ws.mergeCells('G7:J7');
  ws.getCell('G7').value = `Part No: ${header.partNo || ''}`;
  ws.mergeCells('K7:P7');
  ws.getCell('K7').value = `Model No : ${header.modelNo || ''}`;
  ws.mergeCells('Q7:R7');
  ws.getCell('Q7').value = `Qty : ${header.qty || "05 No's"}`;
  ws.getCell('S7').value = `Date: ${header.inspectionDate || ''}`;
  ['B7', 'G7', 'K7', 'Q7', 'S7'].forEach((ref) =>
    styleCell(ws.getCell(ref), { bold: true, size: 10, align: 'left' })
  );
  ws.getRow(7).height = 22;

  // Metadata Row 8
  ws.mergeCells('B8:C8');
  ws.getCell('B8').value = `Supplier Code : ${supplierCodeDisplay}`;
  ws.mergeCells('D8:F8');
  ws.getCell('D8').value = 'Invoice no:';
  ws.mergeCells('G8:L8');
  ws.getCell('G8').value = `Part Name : ${header.partName || ''}`;
  ws.mergeCells('M8:P8');
  ws.getCell('M8').value = 'GRN:';
  ws.mergeCells('Q8:S8');
  ws.getCell('Q8').value = `Drawing Revision No. : ${header.drawingRev || '00'}`;
  ['B8', 'D8', 'G8', 'M8', 'Q8'].forEach((ref) =>
    styleCell(ws.getCell(ref), { bold: true, size: 10, align: 'left' })
  );
  ws.getRow(8).height = 22;

  // Table Headers (Rows 9-11)
  ws.mergeCells('B9:B11');
  ws.getCell('B9').value = 'Baloon No.';
  ws.mergeCells('C9:C11');
  ws.getCell('C9').value = 'Parameter';
  ws.mergeCells('D9:D11');
  ws.getCell('D9').value = 'Specification\n(mm)';
  ws.mergeCells('E9:F10');
  ws.getCell('E9').value = 'Drawing Specification';
  ws.getCell('E11').value = 'Min';
  ws.getCell('F11').value = 'Max';
  ws.mergeCells('G9:G11');
  ws.getCell('G9').value = 'Measuring Method';
  ws.mergeCells('H9:H11');
  ws.getCell('H9').value = 'CTQ';

  const isWmExport = !extras?.plantSettings?.company_key || extras.plantSettings.company_key === 'wm_industries';
  const customerShortLabel = isWmExport
    ? 'Hidromas'
    : (header.customerName || extras?.plantSettings?.default_customer || 'Customer').split(/\s+/)[0] || 'Customer';

  ws.mergeCells('I9:M9');
  ws.getCell('I9').value = 'Supplier observation';
  ws.mergeCells('N9:R9');
  ws.getCell('N9').value = `${customerShortLabel} observation`;
  ws.mergeCells('S9:S11');
  ws.getCell('S9').value = 'Remarks';

  for (let c = 9; c <= 13; c++) {
    ws.getCell(10, c).value = header.supplierCode || 'WMI';
    ws.getCell(11, c).value = c - 8;
  }
  for (let c = 14; c <= 18; c++) {
    ws.getCell(10, c).value = '';
    ws.getCell(11, c).value = c - 13;
  }

  for (let r = 9; r <= 11; r++) {
    ws.getRow(r).height = 20;
    for (let c = 2; c <= 19; c++) {
      styleCell(ws.getCell(r, c), { bold: true, size: 10, fill: 'FFE2E8F0' });
    }
  }

  // Data Rows
  let currentRow = 12;
  for (const item of balloons) {
    const verifyPrefix = item.needsVerification
      ? `[VERIFY${item.verificationNote ? `: ${item.verificationNote}` : ''}] `
      : '';
    const remarksText = `${verifyPrefix}${item.remarks || ''}`.trim();

    if (item.isVisual) {
      ws.getCell(currentRow, 2).value = item.balloonNo;
      ws.getCell(currentRow, 3).value = item.parameter;
      ws.getCell(currentRow, 4).value = item.specification || '';
      ws.mergeCells(currentRow, 5, currentRow, 6);
      ws.getCell(currentRow, 5).value = item.minVal || '';
      ws.getCell(currentRow, 7).value = item.measuringMethod || 'Visual';
      ws.getCell(currentRow, 8).value = item.ctq || '';
      // Keep observations blank unless QA actually entered values
      for (let i = 0; i < 5; i++) {
        ws.getCell(currentRow, 9 + i).value = item.obs[i]?.trim() || '';
        ws.getCell(currentRow, 14 + i).value = '';
      }
      ws.getCell(currentRow, 19).value = remarksText;
      ws.getRow(currentRow).height = item.parameter.includes('\n') ? 34 : 22;

      for (let c = 2; c <= 19; c++) {
        styleCell(ws.getCell(currentRow, c), {
          align: c === 3 ? 'left' : 'center',
          bold: c === 2,
        });
      }
      currentRow += 1;
    } else {
      // Exact 2-row pattern per numbered balloon (Row 1 = Measuring Method, Row 2 = LC)
      const r1 = currentRow;
      const r2 = currentRow + 1;

      const mergeCols = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
      for (const col of mergeCols) {
        ws.mergeCells(r1, col, r2, col);
      }

      ws.getCell(r1, 2).value = Number.isNaN(Number(item.balloonNo))
        ? item.balloonNo
        : Number(item.balloonNo);
      ws.getCell(r1, 3).value = item.parameter;
      ws.getCell(r1, 4).value = item.specification;
      ws.getCell(r1, 5).value = item.minVal === '-' ? '-' : Number(item.minVal) || item.minVal;
      ws.getCell(r1, 6).value = item.maxVal === '-' ? '-' : Number(item.maxVal) || item.maxVal;
      ws.getCell(r1, 7).value = item.measuringMethod;
      ws.getCell(r2, 7).value = item.leastCount || 'LC: 0.01';
      ws.getCell(r1, 8).value = item.ctq || '';

      // Keep actual inspection measurements strictly blank unless entered by QA
      for (let i = 0; i < 5; i++) {
        const v = item.obs[i]?.trim();
        ws.getCell(r1, 9 + i).value = v ? (Number.isNaN(Number(v)) ? v : Number(v)) : '';
        ws.getCell(r1, 14 + i).value = '';
      }
      ws.getCell(r1, 19).value = remarksText;

      ws.getRow(r1).height = 20;
      ws.getRow(r2).height = 17;

      const rowFill = item.needsVerification ? 'FFFEF3C7' : undefined;
      for (let c = 2; c <= 19; c++) {
        styleCell(ws.getCell(r1, c), {
          align: c === 3 || c === 19 ? 'left' : 'center',
          bold: c === 2,
          fill: rowFill,
        });
        if (c === 7) {
          styleCell(ws.getCell(r2, c), {
            size: 9,
            align: 'center',
            fill: rowFill || 'FFF8FAFC',
          });
        } else {
          ws.getCell(r2, c).border = THIN_BORDER;
        }
      }
      currentRow += 2;
    }
  }

  // Remarks & Footer Sign-off rows matching Hidromas HID-QA-F-02 manual template
  ws.mergeCells(currentRow, 2, currentRow, 8);
  ws.getCell(currentRow, 2).value = 'Supplier Remarks:';
  ws.mergeCells(currentRow, 9, currentRow, 19);
  ws.getCell(currentRow, 9).value = `${customerShortLabel} Remarks:`;
  styleCell(ws.getCell(currentRow, 2), { bold: true, align: 'left' });
  styleCell(ws.getCell(currentRow, 9), { bold: true, align: 'left' });
  for (let c = 2; c <= 19; c++) ws.getCell(currentRow, c).border = THIN_BORDER;
  ws.getRow(currentRow).height = 28;

  currentRow += 2;
  ws.mergeCells(currentRow, 2, currentRow, 8);
  ws.getCell(currentRow, 2).value = `Inspected By (Supplier): ${extras?.plantSettings?.prepared_by || 'Mr. Rakesh'}`;
  ws.mergeCells(currentRow, 9, currentRow, 14);
  ws.getCell(currentRow, 9).value = `Inspected By (${customerShortLabel}): ______________________`;
  ws.mergeCells(currentRow, 15, currentRow, 19);
  ws.getCell(currentRow, 15).value = `Approved By: ${extras?.plantSettings?.approved_by || 'Mr. Vinayak Aute'}`;
  styleCell(ws.getCell(currentRow, 2), { bold: true, align: 'left', border: false });
  styleCell(ws.getCell(currentRow, 9), { bold: true, align: 'left', border: false });
  styleCell(ws.getCell(currentRow, 15), { bold: true, align: 'left', border: false });
  };

  // Populated Design Record (full drawing-to-Excel traceability table + embedded ballooned drawing)
  // Omitted completely if no drawing image is loaded so an empty sheet is never exported.
  const buildDesignRecordSheet = () => {
  if (balloonedPngDataUrl && balloonedPngDataUrl.includes(',')) {
    const wsDesign = wb.addWorksheet('Design Record', {
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });
    wsDesign.getColumn(1).width = 12;
    wsDesign.getColumn(2).width = 20;
    wsDesign.getColumn(3).width = 26;
    wsDesign.getColumn(4).width = 30;
    wsDesign.getColumn(5).width = 26;
    wsDesign.getColumn(6).width = 24;
    wsDesign.getColumn(7).width = 18;
    wsDesign.getColumn(8).width = 24;

    wsDesign.mergeCells('A1:H1');
    wsDesign.getCell('A1').value = `DESIGN RECORD — ${header.partNo || ''} | ${header.partName || ''} | Rev: ${header.drawingRev || '00'}`;
    styleCell(wsDesign.getCell('A1'), { bold: true, size: 12, align: 'left', fill: 'FFE2E8F0' });
    wsDesign.getRow(1).height = 24;

    const headers = [
      'Balloon No.',
      'Characteristic Type',
      'Original Annotation',
      'Characteristic Description',
      'Drawing Specification',
      'Drawing Reference / Location',
      'CTQ Classification',
      'Acceptance Criteria',
    ];
    headers.forEach((h, idx) => {
      const cell = wsDesign.getCell(2, idx + 1);
      cell.value = h;
      styleCell(cell, { bold: true, size: 10, fill: 'FFF1F5F9' });
    });
    wsDesign.getRow(2).height = 22;

    const drawingRef = `${header.partNo || 'N/A'} (Rev ${header.drawingRev || '00'})`;
    let drRow = 3;
    for (const item of balloons) {
      if (item.isVisual) continue;
      const locStr = item.bbox
        ? `${drawingRef} [${item.bbox.map((v) => Math.round(v)).join(',')}]`
        : drawingRef;
      const acceptStr =
        item.acceptanceCriteria ||
        (item.minVal !== '-' && item.maxVal !== '-'
          ? `${item.minVal} to ${item.maxVal}`
          : item.specification || '-');

      wsDesign.getCell(drRow, 1).value = Number.isNaN(Number(item.balloonNo))
        ? item.balloonNo
        : Number(item.balloonNo);
      wsDesign.getCell(drRow, 2).value = item.featureType.replace(/_/g, ' ').toUpperCase();
      wsDesign.getCell(drRow, 3).value = item.rawText || item.specification;
      wsDesign.getCell(drRow, 4).value = item.parameter;
      wsDesign.getCell(drRow, 5).value = item.specification;
      wsDesign.getCell(drRow, 6).value = locStr;
      wsDesign.getCell(drRow, 7).value = item.ctq || '-';
      wsDesign.getCell(drRow, 8).value = acceptStr;
      for (let c = 1; c <= 8; c++) {
        styleCell(wsDesign.getCell(drRow, c), {
          align: c === 3 || c === 4 ? 'left' : 'center',
          bold: c === 1,
        });
      }
      wsDesign.getRow(drRow).height = 19;
      drRow += 1;
    }

    const base64 = balloonedPngDataUrl.split(',')[1];
    const imageId = wb.addImage({
      base64,
      extension: 'png',
    });
    wsDesign.addImage(imageId, {
      tl: { col: 0, row: drRow + 1 },
      ext: { width: 1120, height: 785 },
    });
  }
  };

  // Add sheets in exact target creation order so Excel tab order is guaranteed:
  // Complete Mode: INDEX -> Design Record -> Process Flow -> PFMEA -> Control Plan ->
  //                SPC -> MSA 1-3 -> Dimensional Result -> Qualified Lab -> CHECKING AID -> Packaging -> PSW
  // Quick Export:  Dimensional Result -> Design Record -> Process Flow -> CHECKING AID
  if (isComplete) {
    if (extras?.indexItems && extras?.psw) {
      addIndexSheet(wb, header, extras.indexItems, extras.psw, extras.plantSettings);
    }
    buildDesignRecordSheet();
    if (extras?.processSteps && extras.processSteps.length > 0) {
      addProcessFlowSheet(wb, header, extras.processSteps, extras.plantSettings);
    }
    if (extras?.pfmeaRows && extras.pfmeaRows.length > 0) {
      addPfmeaSheet(wb, header, extras.pfmeaRows, extras.plantSettings);
    }
    if (extras?.controlPlanRows && extras.controlPlanRows.length > 0) {
      addControlPlanSheet(wb, header, extras.controlPlanRows, extras.plantSettings);
    }
    if (extras?.spc) {
      const ctqThreads = balloons.filter(
        (b) => !b.isVisual && b.featureType === 'thread' && Boolean(b.ctq)
      );
      if (ctqThreads.length > 0) {
        addSpcSheet(wb, header, extras.spc, extras.plantSettings, 'SPC 1');
        ctqThreads.slice(0, 2).forEach((tb, idx) => {
          addAttributeSpcSheet(
            wb,
            `SPC ${idx + 2}`,
            header,
            tb.specification || tb.nominal,
            tb.measuringMethod || 'Thread Gauge',
            extras.plantSettings
          );
        });
      } else {
        addSpcSheet(wb, header, extras.spc, extras.plantSettings, 'SPC');
      }
    }
    if (extras?.msaStudies) {
      for (const m of extras.msaStudies) {
        addMsaSheet(wb, header, m);
      }
    }
    buildDimensionalResultSheet();
    addQualifiedLabSheet(wb, header, extras?.plantSettings);
    if (extras?.instruments && extras.instruments.length > 0) {
      addCheckingAidSheet(
        wb,
        header,
        balloons,
        extras.instruments,
        extras.plantSettings,
        extras.controlPlanRows,
        extras.psw?.checkingAidRev ?? '0'
      );
    }
    if (extras?.packaging) {
      addPackagingSheet(wb, header, extras.packaging);
    }
    if (extras?.psw) {
      addPswSheet(wb, header, extras.psw, extras.plantSettings);
    }
  } else {
    buildDimensionalResultSheet();
    buildDesignRecordSheet();
    if (extras?.processSteps && extras.processSteps.length > 0) {
      addProcessFlowSheet(wb, header, extras.processSteps, extras.plantSettings);
    }
    if (extras?.instruments && extras.instruments.length > 0) {
      addCheckingAidSheet(wb, header, balloons, extras.instruments, extras.plantSettings);
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const safePart = (header.partNo || 'PPAP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = isComplete
    ? `PPAP_Complete_${safePart}.xlsx`
    : extras?.processSteps && extras.processSteps.length > 0
      ? `PPAP_Package_${safePart}.xlsx`
      : `Dimensional_Result_${safePart}.xlsx`;

  // Auto-save copy + structured summary.json + ballooned PNG into workspace outputs/<PartNo>/
  const savedPath = await saveOutputToWorkspace(
    safePart,
    fileName,
    arrayBufferToBase64(buffer as ArrayBuffer),
    'base64'
  );
  await saveOutputToWorkspace(
    safePart,
    `summary_${safePart}.json`,
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        fileName,
        sheets: wb.worksheets.map((s) => s.name),
        header,
        balloonCount: balloons.filter((b) => !b.isVisual).length,
        processStepCount: extras?.processSteps?.length || 0,
        pfmeaCount: extras?.pfmeaRows?.length || 0,
        controlPlanCount: extras?.controlPlanRows?.length || 0,
        balloons,
        processSteps: extras?.processSteps || [],
        pfmeaRows: extras?.pfmeaRows || [],
        controlPlanRows: extras?.controlPlanRows || [],
      },
      null,
      2
    ),
    'utf8'
  );
  if (balloonedPngDataUrl && balloonedPngDataUrl.includes(',')) {
    await saveOutputToWorkspace(
      safePart,
      `Ballooned_${safePart}.png`,
      balloonedPngDataUrl.split(',')[1],
      'base64'
    );
  }

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);

  logGeneratedReport({
    partNo: header.partNo,
    partName: header.partName,
    fileName,
    sheetCount: wb.worksheets.length,
    balloonCount: balloons.filter((b) => !b.isVisual).length,
    processStepCount: extras?.processSteps?.length || 0,
    pfmeaCount: extras?.pfmeaRows?.length || 0,
    controlPlanCount: extras?.controlPlanRows?.length || 0,
    summary: {
      sheets: wb.worksheets.map((s) => s.name),
      header,
      balloons: balloons.filter((b) => !b.isVisual).map((b) => ({
        balloonNo: b.balloonNo,
        parameter: b.parameter,
        specification: b.specification,
        minVal: b.minVal,
        maxVal: b.maxVal,
        measuringMethod: b.measuringMethod,
        ctq: b.ctq,
        operationNo: b.operationNo,
        operationName: b.operationName,
      })),
      processSteps: extras?.processSteps || [],
      pfmeaRows: extras?.pfmeaRows || [],
      controlPlanRows: extras?.controlPlanRows || [],
    },
  });

  return { savedPath, fileName, sheetCount: wb.worksheets.length };
}

/**
 * Standalone Process Flow Excel download + auto-save to outputs/<PartNo>/.
 */
export async function exportProcessFlowExcel(
  header: DrawingHeader,
  steps: ProcessFlowStep[],
  settings?: PlantSettings | null
): Promise<{ savedPath: string | null }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WM Industries AI PPAP';
  addProcessFlowSheet(wb, header, steps, settings);
  const buffer = await wb.xlsx.writeBuffer();
  const safePart = (header.partNo || 'PPAP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Process_Flow_${safePart}.xlsx`;

  const savedPath = await saveOutputToWorkspace(
    safePart,
    fileName,
    arrayBufferToBase64(buffer as ArrayBuffer),
    'base64'
  );

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return { savedPath };
}
