import ExcelJS from 'exceljs';
import type {
  ControlPlanRow,
  DrawingHeader,
  MsaStudyConfig,
  PackagingConfig,
  PfmeaRow,
  PlantSettings,
  PpapIndexItem,
  PswConfig,
  SpcConfig,
} from '../types';
import { sanitizeCustomerName } from './engineeringRules';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'thin', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

function style(
  cell: ExcelJS.Cell,
  opts: {
    bold?: boolean;
    size?: number;
    align?: 'left' | 'center' | 'right';
    fill?: string;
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
    wrapText: true,
  };
  if (opts.fill) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  }
  if (opts.border !== false) cell.border = THIN_BORDER;
}

export function addIndexSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  items: PpapIndexItem[],
  psw: PswConfig,
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('INDEX', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [10, 46, 20, 26].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:D1');
  ws.getCell('A1').value = 'PPAP INDEX';
  style(ws.getCell('A1'), { bold: true, size: 15, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 26;

  const meta: Array<[string, string]> = [
    ['Customer Name', sanitizeCustomerName(header.customerName)],
    ['Supplier Name', settings?.supplier_name || 'WM Industries'],
    ['Part Name', header.partName || ''],
    ['Part No', header.partNo || ''],
    ['Rev', header.drawingRev || '00'],
    ['Rev. Date', header.revDate || header.inspectionDate || ''],
  ];
  meta.forEach(([k, v], i) => {
    const r = 2 + i;
    ws.getCell(r, 1).value = k;
    ws.mergeCells(r, 2, r, 4);
    ws.getCell(r, 2).value = v;
    style(ws.getCell(r, 1), { bold: true, align: 'left', fill: 'FFF8FAFC' });
    style(ws.getCell(r, 2), { bold: true, align: 'left' });
    ws.getRow(r).height = 20;
  });

  ['Sr. No.', 'Requirements', `Submission Level - ${psw.submissionLevel}`, 'Applicable / Not Applicable'].forEach(
    (h, i) => {
      const c = ws.getCell(8, i + 1);
      c.value = h;
      style(c, { bold: true, fill: 'FFE2E8F0' });
    }
  );
  ws.getRow(8).height = 22;

  items.forEach((it, idx) => {
    const r = 9 + idx;
    ws.getCell(r, 1).value = it.srNo;
    ws.getCell(r, 2).value = it.requirement;
    ws.getCell(r, 3).value = it.level3Code;
    ws.getCell(r, 4).value = it.applicable;
    for (let c = 1; c <= 4; c++) {
      style(ws.getCell(r, c), {
        align: c === 2 ? 'left' : 'center',
        fill: it.applicable === 'NA' ? 'FFF8FAFC' : undefined,
      });
    }
    ws.getRow(r).height = 19;
  });

  // S / R / NA Legend matching WM Industries' manual INDEX sheet
  const legStart = 9 + items.length;
  const legendRows: Array<[string, string]> = [
    ['S', 'Supplier shall submit to designated customer Part Approval activity'],
    ['R', 'Supplier shall retain at appropriate location and make available upon request'],
    ['NA', 'Not Applicable'],
  ];
  legendRows.forEach(([code, desc], idx) => {
    const lr = legStart + idx;
    ws.getCell(lr, 1).value = code;
    ws.mergeCells(lr, 2, lr, 4);
    ws.getCell(lr, 2).value = desc;
    style(ws.getCell(lr, 1), { bold: true, fill: 'FFF1F5F9', size: 9 });
    style(ws.getCell(lr, 2), { align: 'left', fill: 'FFF8FAFC', size: 9 });
    ws.getRow(lr).height = 18;
  });

  const foot = legStart + legendRows.length + 1;
  ws.mergeCells(foot, 1, foot, 2);
  ws.getCell(foot, 1).value = `Prepared By: ${settings?.prepared_by || 'Mr. Rakesh'}`;
  ws.mergeCells(foot, 3, foot, 4);
  ws.getCell(foot, 3).value = `Approved By: ${settings?.approved_by || 'Mr. Vinayak Aute'}`;
  style(ws.getCell(foot, 1), { bold: true, align: 'left', border: false });
  style(ws.getCell(foot, 3), { bold: true, align: 'left', border: false });
}

export function addControlPlanSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  rows: ControlPlanRow[],
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('Control Plan', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  [8, 22, 24, 24, 20, 9, 18, 11, 11, 12, 20, 14, 18, 28, 34].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  // Row 1: Title Banner (exact WM Industries Control Plan style)
  ws.mergeCells('A1:O1');
  ws.getCell('A1').value = 'CONTROL PLAN';
  style(ws.getCell('A1'), { bold: true, size: 15, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 26;

  // Rows 3–10: Standard AIAG / WM Industries 3-block Header
  const revDateStr = header.revDate || header.inspectionDate || '';
  const origDateStr = header.inspectionDate || '';
  const revStr = header.drawingRev || '00';
  const contactStr = `${settings?.approved_by || 'Mr. Vinayak Aute'}${settings?.approver_phone ? ` (${settings.approver_phone})` : ''}`;

  const headerBlocks: Array<[string, string, string]> = [
    ['☐ Prototype        ☐ Pre-Launch        ☑ Production', `KEY CONTACT / PHONE: ${contactStr}`, `DATE (ORIGINAL): ${origDateStr}`],
    [`CONTROL PLAN NO.: WMI/CP/${header.partNo || 'DRAFT'}`, `CORE TEAM: ${settings?.core_team || 'Gaurav Deshpande, Mr. Vinayak Aute, Mr. Rakesh, Mr. Ashraf'}`, `DRG DATE REVISED / Rev.: ${revDateStr} & ${revStr}`],
    [`PART NUMBER / LATEST CHANGE LEVEL: ${header.partNo || ''} / ${revStr}`, `SUPPLIER PLANT APPROVAL DATE: ${origDateStr}`, 'CUSTOMER ENGINEERING APPROVAL DATE: --'],
    [`DOC REV NO. & DATE: ${revStr} / ${origDateStr}`, `SUPPLIER: ${settings?.supplier_name || 'WM Industries'} (${settings?.supplier_code || 'WMI'})`, 'CUSTOMER QUALITY APPROVAL DATE: --'],
    [`PART DESCRIPTION: ${header.partName || ''}`, `CUSTOMER: ${sanitizeCustomerName(header.customerName)}`, 'OTHER APPROVAL DATE (If Required): --'],
  ];
  headerBlocks.forEach(([left, mid, right], i) => {
    const r = 3 + i;
    ws.mergeCells(r, 1, r, 6);
    ws.mergeCells(r, 7, r, 11);
    ws.mergeCells(r, 12, r, 15);
    ws.getCell(r, 1).value = left;
    ws.getCell(r, 7).value = mid;
    ws.getCell(r, 12).value = right;
    [1, 7, 12].forEach((c) => style(ws.getCell(r, c), { bold: i === 0 || c === 1, align: 'left', size: 9, fill: i === 0 ? 'FFF8FAFC' : undefined }));
    ws.getRow(r).height = 20;
  });

  // Row 9: Grouped Section Header Band (matching WM Industries Row 11 "Process Characteristics")
  ws.mergeCells('A9:F9');
  ws.getCell('A9').value = 'Process & Product Characteristics';
  ws.mergeCells('G9:J9');
  ws.getCell('G9').value = 'Process Characteristics';
  ws.mergeCells('K9:O9');
  ws.getCell('K9').value = 'Evaluation, Control Methods & Reaction Plan';
  [1, 7, 11].forEach((c) => style(ws.getCell(9, c), { bold: true, size: 10, fill: 'FFCBD5E1' }));
  ws.getRow(9).height = 20;

  // Row 10: Exact 15 WM Industries Control Plan Column Headers
  const headers = [
    'Op. No.',
    'Process / Operation Description',
    'Machine / Station Name',
    'Product Characteristics',
    'Specification / Tolerance',
    'Special Char.',
    'Tooling / Insert Name',
    'Cutting Speed (RPM)',
    'Feed (mm/rev or mm/min)',
    'Insert Change Freq',
    'Evaluation Technique',
    'Sample Size',
    'Responsibility',
    'Control Method',
    'Reaction Plan (Action on Deviation)',
  ];
  headers.forEach((h, i) => {
    const c = ws.getCell(10, i + 1);
    c.value = h;
    style(c, { bold: true, size: 9, fill: 'FFE2E8F0' });
  });
  ws.getRow(10).height = 28;

  // Data Rows (Row 11+): Group consecutive rows by Op. No. and vertically merge Cols A, B, C (and O when identical)
  const startDataRow = 11;
  rows.forEach((row, idx) => {
    const r = startDataRow + idx;
    const vals = [
      row.opNo,
      row.processDesc,
      row.machineStation,
      row.balloonNo && row.balloonNo !== '-' && row.balloonNo !== 'All'
        ? `[#${row.balloonNo}] ${row.productChar}`
        : row.productChar,
      row.specTolerance,
      row.specialChar,
      row.toolingInsert,
      row.cuttingSpeedRpm,
      row.feedMmRev,
      row.insertChangeFreq,
      row.evaluationTechnique,
      row.sampleSize,
      row.responsibility,
      row.controlMethod,
      row.reactionPlan,
    ];
    vals.forEach((v, i) => {
      const c = ws.getCell(r, i + 1);
      c.value = v;
      style(c, {
        align: i === 1 || i === 2 || i === 3 || i === 13 || i === 14 ? 'left' : 'center',
        bold: i === 0 || i === 5,
        size: 9,
      });
    });
    ws.getRow(r).height = 24;
  });

  // Vertically merge Op. No. (1), Process Description (2), Machine/Station (3) per operation group
  let grpStart = 0;
  while (grpStart < rows.length) {
    const opKey = `${rows[grpStart].opNo}||${rows[grpStart].processDesc}`;
    let grpEnd = grpStart;
    while (
      grpEnd + 1 < rows.length &&
      `${rows[grpEnd + 1].opNo}||${rows[grpEnd + 1].processDesc}` === opKey
    ) {
      grpEnd++;
    }
    if (grpEnd > grpStart) {
      const r1 = startDataRow + grpStart;
      const r2 = startDataRow + grpEnd;
      ws.mergeCells(r1, 1, r2, 1);
      ws.mergeCells(r1, 2, r2, 2);
      ws.mergeCells(r1, 3, r2, 3);
      // Keep each row's Reaction Plan explicitly visible on its own row (matching manual WM Industries Control Plans)
    }
    grpStart = grpEnd + 1;
  }
}

export function addPfmeaSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  rows: PfmeaRow[],
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('PFMEA', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  // Full 20 AIAG / WM Industries PFMEA columns (A..T)
  [20, 26, 36, 5, 5, 22, 22, 22, 5, 24, 24, 5, 7, 20, 14, 16, 5, 5, 5, 7].forEach(
    (w, i) => (ws.getColumn(i + 1).width = w)
  );

  ws.mergeCells('A1:N1');
  ws.getCell('A1').value = 'POTENTIAL FAILURE MODE AND EFFECTS ANALYSIS (PROCESS FMEA)';
  style(ws.getCell('A1'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.mergeCells('O1:T1');
  ws.getCell('O1').value = `FMEA Number: WMI/PFMEA/${header.partNo || 'DRAFT'}`;
  style(ws.getCell('O1'), { bold: true, size: 10, fill: 'FFE2E8F0', align: 'left' });
  ws.getRow(1).height = 24;

  const origDate = header.inspectionDate || '';
  const revDate = header.revDate || origDate;
  const revNo = header.drawingRev || '00';
  const metaRows: Array<[string, string, string]> = [
    [`Item: ${header.partName || ''} (${header.partNo || ''})`, `Process Responsibility: ${settings?.approved_by || 'Mr. Vinayak Aute'}`, `Prepared By: ${settings?.prepared_by || 'Mr. Rakesh'}`],
    [`Customer: ${sanitizeCustomerName(header.customerName)}`, `Key Date / Original Date: ${origDate}`, `Doc Rev Date & No: ${origDate} & ${revNo}`],
    [`Core Team: ${settings?.core_team || 'Gaurav Deshpande, Mr. Vinayak Aute, Mr. Rakesh, Mr. Ashraf'}`, 'NOTE: RPN > 100 must be taken up for further actions.', `Drg Latest Rev & Date: ${revNo} - ${revDate}`],
  ];
  metaRows.forEach(([m1, m2, m3], i) => {
    const r = 2 + i;
    ws.mergeCells(r, 1, r, 7);
    ws.mergeCells(r, 8, r, 14);
    ws.mergeCells(r, 15, r, 20);
    ws.getCell(r, 1).value = m1;
    ws.getCell(r, 8).value = m2;
    ws.getCell(r, 15).value = m3;
    [1, 8, 15].forEach((c) => style(ws.getCell(r, c), { bold: true, size: 9, align: 'left' }));
    ws.getRow(r).height = 20;
  });

  const headers = [
    'Op. No. / Process Step',
    'Failure Mode',
    'Effect of Failure (Next / Customer / End User)',
    'CC',
    'SEV',
    'Cause: MAN',
    'Cause: MACHINE',
    'Cause: METHOD',
    'OCC',
    'Prevention Control',
    'Detection Control',
    'DET',
    'RPN',
    'Recommended Action(s)',
    'Responsibility & Target Date',
    'Actions Taken',
    'S',
    'O',
    'D',
    'RPN',
  ];
  headers.forEach((h, i) => {
    const c = ws.getCell(6, i + 1);
    c.value = h;
    style(c, { bold: true, size: 9, fill: i >= 15 ? 'FFDBEAFE' : 'FFE2E8F0' });
  });
  ws.getRow(6).height = 28;

  // Each PFMEA step uses 3 clean sub-rows for Next / Customer / End User Effects (matching WM Industries manual PFMEA)
  let curRow = 7;
  for (const row of rows) {
    const r1 = curRow;
    const r2 = curRow + 1;
    const r3 = curRow + 2;
    const rpn = row.sev * row.occ * row.det;

    ws.getCell(r1, 1).value = row.processStep;
    ws.getCell(r1, 2).value = row.failureMode;
    ws.getCell(r1, 3).value = `Next: ${row.effectNext}`;
    ws.getCell(r2, 3).value = `Customer: ${row.effectCustomer}`;
    ws.getCell(r3, 3).value = `End User: ${row.effectEndUser}`;
    ws.getCell(r1, 4).value = row.cc;
    ws.getCell(r1, 5).value = row.sev;
    ws.getCell(r1, 6).value = row.causeMan;
    ws.getCell(r1, 7).value = row.causeMachine;
    ws.getCell(r1, 8).value = row.causeMethod;
    ws.getCell(r1, 9).value = row.occ;
    ws.getCell(r1, 10).value = row.preventionControl;
    ws.getCell(r1, 11).value = row.detectionControl;
    ws.getCell(r1, 12).value = row.det;
    ws.getCell(r1, 13).value = { formula: `E${r1}*I${r1}*L${r1}`, result: rpn };
    ws.getCell(r1, 14).value = row.recommendedAction;
    ws.getCell(r1, 15).value = row.responsibility;
    ws.getCell(r1, 16).value = '';
    ws.getCell(r1, 17).value = '';
    ws.getCell(r1, 18).value = '';
    ws.getCell(r1, 19).value = '';
    ws.getCell(r1, 20).value = {
      formula: `IF(AND(ISNUMBER(Q${r1}),ISNUMBER(R${r1}),ISNUMBER(S${r1})),Q${r1}*R${r1}*S${r1},"")`,
    };

    for (let c = 1; c <= 20; c++) {
      if (c !== 3) {
        ws.mergeCells(r1, c, r3, c);
      }
      const centerCols = [4, 5, 9, 12, 13, 15, 17, 18, 19, 20];
      style(ws.getCell(r1, c), {
        size: 9,
        align: centerCols.includes(c) ? 'center' : 'left',
        bold: c === 1 || c === 4 || c === 13 || c === 20,
        fill: c === 13 && rpn > 100 ? 'FFFEE2E2' : undefined,
      });
    }
    style(ws.getCell(r2, 3), { size: 9, align: 'left' });
    style(ws.getCell(r3, 3), { size: 9, align: 'left' });
    ws.getRow(r1).height = 24;
    ws.getRow(r2).height = 24;
    ws.getRow(r3).height = 24;
    curRow += 3;
  }
}

export function addSpcSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  spc: SpcConfig,
  settings?: PlantSettings | null,
  sheetName = 'SPC'
) {
  const ws = wb.addWorksheet(sheetName, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [12, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 16, 14].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:M1');
  ws.getCell('A1').value = 'STATISTICAL PROCESS CONTROL STUDY (50-PIECE CAPABILITY)';
  style(ws.getCell('A1'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 24;

  ws.mergeCells('A2:D2');
  ws.getCell('A2').value = `PART NAME: ${header.partName || ''}`;
  ws.mergeCells('E2:I2');
  ws.getCell('E2').value = `INSTRUMENT: ${spc.instrument} (LC: ${spc.leastCount})`;
  ws.mergeCells('J2:M2');
  ws.getCell('J2').value = `SUPPLIER: ${settings?.supplier_name || 'WM Industries'}`;

  ws.mergeCells('A3:D3');
  ws.getCell('A3').value = `PART NO: ${header.partNo || ''}`;
  ws.mergeCells('E3:I3');
  ws.getCell('E3').value = `CHARACTERISTIC: ${spc.characteristic}`;
  ws.mergeCells('J3:M3');
  ws.getCell('J3').value = `OPERATION: ${spc.operation} | DATE: ${header.inspectionDate || ''}`;
  for (const r of [2, 3]) {
    [1, 5, 10].forEach((c) => style(ws.getCell(r, c), { bold: true, size: 9, align: 'left' }));
    ws.getRow(r).height = 20;
  }

  ws.getCell('A5').value = 'SNO.';
  style(ws.getCell('A5'), { bold: true, fill: 'FFE2E8F0' });
  for (let sg = 1; sg <= 10; sg++) {
    const c = ws.getCell(5, sg + 1);
    c.value = sg;
    style(c, { bold: true, fill: 'FFE2E8F0' });
  }
  ws.getCell('L5').value = 'U.T.L.';
  ws.getCell('M5').value = spc.utl ? Number(spc.utl) || spc.utl : '';
  style(ws.getCell('L5'), { bold: true, fill: 'FFE2E8F0' });
  style(ws.getCell('M5'), { bold: true });

  ws.getCell('L6').value = 'L.T.L.';
  ws.getCell('M6').value = spc.ltl ? Number(spc.ltl) || spc.ltl : '';
  style(ws.getCell('L6'), { bold: true, fill: 'FFE2E8F0' });
  style(ws.getCell('M6'), { bold: true });

  // 5 rows x 10 subgroups (populated ONLY if QA entered readings; otherwise blank!)
  for (let i = 0; i < 5; i++) {
    const r = 6 + i;
    ws.getCell(r, 1).value = i + 1;
    style(ws.getCell(r, 1), { bold: true, fill: 'FFF8FAFC' });
    for (let sg = 0; sg < 10; sg++) {
      const idx = sg * 5 + i;
      const cell = ws.getCell(r, sg + 2);
      cell.value = idx < spc.readings.length ? spc.readings[idx] : '';
      style(cell, { size: 9 });
    }
    ws.getRow(r).height = 19;
  }

  // Subgroup Range & Average rows (Rows 11-12)
  ws.getCell('A11').value = 'RANGE (R)';
  ws.getCell('A12').value = 'AVG (X-bar)';
  style(ws.getCell('A11'), { bold: true, fill: 'FFF8FAFC', size: 9 });
  style(ws.getCell('A12'), { bold: true, fill: 'FFF8FAFC', size: 9 });
  for (let sg = 0; sg < 10; sg++) {
    const colL = ws.getColumn(sg + 2).letter;
    ws.getCell(11, sg + 2).value = {
      formula: `IF(COUNT(${colL}6:${colL}10)>0,MAX(${colL}6:${colL}10)-MIN(${colL}6:${colL}10),"")`,
    };
    ws.getCell(12, sg + 2).value = {
      formula: `IF(COUNT(${colL}6:${colL}10)>0,AVERAGE(${colL}6:${colL}10),"")`,
    };
    style(ws.getCell(11, sg + 2), { size: 9, fill: 'FFF8FAFC' });
    style(ws.getCell(12, sg + 2), { size: 9, fill: 'FFF8FAFC' });
  }

  // Live Excel formulas for X-bar, R-bar, Control Limits (n=5: A2=0.577, D4=2.114, d2=2.326), Pp, Ppk, Cp, Cpk
  const leftSummary: Array<[string, string]> = [
    ['X-BAR (Grand Mean)', 'IF(COUNT(B6:K10)>0,AVERAGE(B6:K10),"")'],
    ['R-BAR (Avg Range)', 'IF(COUNT(B11:K11)>0,AVERAGE(B11:K11),"")'],
    ['UCL X-bar (A2=0.577)', 'IF(AND(ISNUMBER(C14),ISNUMBER(C15)),C14+0.577*C15,"")'],
    ['LCL X-bar (A2=0.577)', 'IF(AND(ISNUMBER(C14),ISNUMBER(C15)),C14-0.577*C15,"")'],
    ['UCL R-bar (D4=2.114)', 'IF(ISNUMBER(C15),2.114*C15,"")'],
  ];
  const rightSummary: Array<[string, string]> = [
    ['Spec Width (S)', 'IF(AND(ISNUMBER(M5),ISNUMBER(M6)),M5-M6,"")'],
    ['Std. Dev (s) / (R-bar/d2)', 'IF(COUNT(B6:K10)>1,STDEV.S(B6:K10),"")'],
    ['Pp = S / 6s', 'IF(AND(ISNUMBER(G14),ISNUMBER(G15),G15>0),G14/(6*G15),"")'],
    ['Ppk', 'IF(AND(ISNUMBER(C14),ISNUMBER(G15),G15>0,ISNUMBER(M5),ISNUMBER(M6)),MIN((M5-C14)/(3*G15),(C14-M6)/(3*G15)),"")'],
    ['Cp / Cpk (within, d2=2.326)', 'IF(AND(ISNUMBER(C15),C15>0,ISNUMBER(M5),ISNUMBER(M6)),MIN((M5-C14)/(3*(C15/2.326)),(C14-M6)/(3*(C15/2.326))),"")'],
  ];
  for (let i = 0; i < leftSummary.length; i++) {
    const r = 14 + i;
    ws.mergeCells(r, 1, r, 2);
    ws.getCell(r, 1).value = leftSummary[i][0];
    ws.getCell(r, 3).value = { formula: leftSummary[i][1] };
    style(ws.getCell(r, 1), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 3), { bold: true, size: 9 });

    ws.mergeCells(r, 5, r, 6);
    ws.getCell(r, 5).value = rightSummary[i][0];
    ws.getCell(r, 7).value = { formula: rightSummary[i][1] };
    style(ws.getCell(r, 5), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 7), { bold: true, size: 9 });
    ws.getRow(r).height = 20;
  }
}

export function addAttributeSpcSheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  header: DrawingHeader,
  characteristicSpec: string,
  instrumentName: string,
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet(sheetName, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [14, 8, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:M1');
  ws.getCell('A1').value = 'ATTRIBUTE SPC REPORT (100-PIECE GO / NO-GO CAPABILITY)';
  style(ws.getCell('A1'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 24;

  ws.mergeCells('A2:D2');
  ws.getCell('A2').value = `Part No: ${header.partNo || ''}`;
  ws.mergeCells('E2:H2');
  ws.getCell('E2').value = 'Qty: 100 Nos';
  ws.mergeCells('I2:M2');
  ws.getCell('I2').value = `Instrument: ${instrumentName}`;

  ws.mergeCells('A3:H3');
  ws.getCell('A3').value = `Part Name: ${header.partName || ''}`;
  ws.mergeCells('I3:M3');
  ws.getCell('I3').value = `Dimension & Tol: ${characteristicSpec}`;

  ws.mergeCells('A4:F4');
  ws.getCell('A4').value = `Customer: ${sanitizeCustomerName(header.customerName)}`;
  ws.mergeCells('G4:I4');
  ws.getCell('G4').value = `Supplier: ${settings?.supplier_name || 'WM Industries'}`;
  ws.mergeCells('J4:M4');
  ws.getCell('J4').value = `Date: ${header.inspectionDate || ''}`;

  for (const r of [2, 3, 4]) {
    for (let c = 1; c <= 13; c++) {
      style(ws.getCell(r, c), { bold: true, size: 9, align: 'left' });
    }
    ws.getRow(r).height = 20;
  }

  ws.getCell('B6').value = 'SR NO';
  style(ws.getCell('B6'), { bold: true, fill: 'FFE2E8F0', size: 9 });
  for (let col = 1; col <= 10; col++) {
    const c = ws.getCell(6, col + 2);
    c.value = col;
    style(c, { bold: true, fill: 'FFE2E8F0', size: 9 });
  }
  ws.getRow(6).height = 20;

  // 10 rows x 10 columns = 100 sample cells (left blank until QA enters "OK" / "NG")
  for (let rIdx = 0; rIdx < 10; rIdx++) {
    const r = 7 + rIdx;
    ws.getCell(r, 2).value = rIdx + 1;
    style(ws.getCell(r, 2), { bold: true, fill: 'FFF8FAFC', size: 9 });
    for (let cIdx = 0; cIdx < 10; cIdx++) {
      const cell = ws.getCell(r, cIdx + 3);
      cell.value = '';
      style(cell, { size: 9 });
    }
    ws.getRow(r).height = 19;
  }

  const summaryRows: Array<[string, string, string, string]> = [
    ['Total Qty Checked', 'COUNTA(C7:L16)', 'Process Stability', 'IF(B18=0,"Pending Inspection",IF(B19=0,"Process is Stable (OK)","Action Required"))'],
    ['Defective Qty', 'COUNTIF(C7:L16,"NG")+COUNTIF(C7:L16,"NOT OK")', 'Process Improvement', 'IF(B18=0,"-",IF(B19=0,"No Need","Required"))'],
    ['Defective Rate (p)', 'IF(B18>0,B19/B18,"")', 'Acceptance Criterion', '"Zero Defects (0 NG out of 100 pcs)"'],
  ];

  summaryRows.forEach(([l1, f1, l2, f2], idx) => {
    const r = 18 + idx;
    ws.getCell(r, 1).value = l1;
    ws.getCell(r, 2).value = { formula: f1 };
    style(ws.getCell(r, 1), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 2), { bold: true, size: 9 });

    ws.mergeCells(r, 5, r, 7);
    ws.getCell(r, 5).value = l2;
    ws.mergeCells(r, 8, r, 12);
    ws.getCell(r, 8).value = { formula: f2 };
    style(ws.getCell(r, 5), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 8), { bold: true, size: 9 });
    ws.getRow(r).height = 20;
  });
}

export function addMsaSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  msa: MsaStudyConfig
) {
  const ws = wb.addWorksheet(msa.title, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [14, 8, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 12].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:M1');
  ws.getCell('A1').value = `GAGE REPEATABILITY AND REPRODUCIBILITY (MSA — ${msa.title})`;
  style(ws.getCell('A1'), { bold: true, size: 13, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 24;

  const meta = [
    [`Part No: ${header.partNo || ''}`, `Gauge Name: ${msa.gaugeName}`, `Appraiser A: ${msa.appraiserA}`],
    [`Part Name: ${header.partName || ''}`, `Gauge ID: ${msa.gaugeNumber} (${msa.rangeSpec})`, `Appraiser B: ${msa.appraiserB}`],
    [`Characteristic: ${msa.characteristic}`, `Upper: ${msa.upperSpec || '-'} | Lower: ${msa.lowerSpec || '-'}`, `Appraiser C: ${msa.appraiserC}`],
  ];
  meta.forEach(([a, b, c], i) => {
    const r = 2 + i;
    ws.mergeCells(r, 1, r, 4);
    ws.mergeCells(r, 5, r, 9);
    ws.mergeCells(r, 10, r, 13);
    ws.getCell(r, 1).value = a;
    ws.getCell(r, 5).value = b;
    ws.getCell(r, 10).value = c;
    [1, 5, 10].forEach((col) => style(ws.getCell(r, col), { bold: true, size: 9, align: 'left' }));
    ws.getRow(r).height = 19;
  });

  ws.getCell('A6').value = 'APPRAISER';
  ws.getCell('B6').value = 'TRIAL';
  for (let p = 1; p <= 10; p++) ws.getCell(6, p + 2).value = `P${p}`;
  ws.getCell('M6').value = 'AVERAGE';
  for (let c = 1; c <= 13; c++) style(ws.getCell(6, c), { bold: true, size: 9, fill: 'FFE2E8F0' });

  let cur = 7;
  const appLabels = ['A', 'B', 'C'] as const;
  for (let aIdx = 0; aIdx < appLabels.length; aIdx++) {
    const app = appLabels[aIdx];
    const startR = cur;
    for (let t = 1; t <= 3; t++) {
      ws.getCell(cur, 1).value = t === 1 ? `Appraiser ${app}` : '';
      ws.getCell(cur, 2).value = t;
      for (let p = 1; p <= 10; p++) {
        const flatIdx = aIdx * 30 + (t - 1) * 10 + (p - 1);
        const val = msa.readings && flatIdx < msa.readings.length ? msa.readings[flatIdx] : undefined;
        ws.getCell(cur, p + 2).value = val !== undefined && Number.isFinite(val) ? val : '';
        style(ws.getCell(cur, p + 2), { size: 9 });
      }
      ws.getCell(cur, 13).value = { formula: `IF(COUNT(C${cur}:L${cur})>0,AVERAGE(C${cur}:L${cur}),"")` };
      style(ws.getCell(cur, 1), { bold: true, size: 9 });
      style(ws.getCell(cur, 2), { size: 9 });
      style(ws.getCell(cur, 13), { bold: true, size: 9, fill: 'FFF8FAFC' });
      cur++;
    }
    // Range row
    ws.getCell(cur, 1).value = `Range R${app}`;
    ws.getCell(cur, 2).value = '';
    for (let p = 1; p <= 10; p++) {
      const colL = ws.getColumn(p + 2).letter;
      ws.getCell(cur, p + 2).value = {
        formula: `IF(COUNT(${colL}${startR}:${colL}${startR + 2})>0,MAX(${colL}${startR}:${colL}${startR + 2})-MIN(${colL}${startR}:${colL}${startR + 2}),"")`,
      };
      style(ws.getCell(cur, p + 2), { size: 9, fill: 'FFF8FAFC' });
    }
    ws.getCell(cur, 13).value = { formula: `IF(COUNT(C${cur}:L${cur})>0,AVERAGE(C${cur}:L${cur}),"")` };
    style(ws.getCell(cur, 1), { bold: true, size: 9, fill: 'FFF8FAFC' });
    style(ws.getCell(cur, 2), { fill: 'FFF8FAFC' });
    style(ws.getCell(cur, 13), { bold: true, size: 9, fill: 'FFE2E8F0' });
    cur++;
  }

  // Numeric Upper/Lower Spec cells & Part Averages (Row 19) for live AIAG 4th Ed. Gage R&R formulas
  const partAvgRow = cur; // Row 19
  ws.getCell(partAvgRow, 1).value = 'Part Avg (Xp)';
  style(ws.getCell(partAvgRow, 1), { bold: true, size: 9, fill: 'FFF8FAFC' });
  style(ws.getCell(partAvgRow, 2), { fill: 'FFF8FAFC' });
  for (let p = 1; p <= 10; p++) {
    const colL = ws.getColumn(p + 2).letter;
    ws.getCell(partAvgRow, p + 2).value = {
      formula: `IF(COUNT(${colL}7:${colL}9,${colL}11:${colL}13,${colL}15:${colL}17)>0,AVERAGE(${colL}7:${colL}9,${colL}11:${colL}13,${colL}15:${colL}17),"")`,
    };
    style(ws.getCell(partAvgRow, p + 2), { size: 9, fill: 'FFF8FAFC' });
  }
  ws.getCell(partAvgRow, 13).value = {
    formula: `IF(COUNT(C${partAvgRow}:L${partAvgRow})>0,MAX(C${partAvgRow}:L${partAvgRow})-MIN(C${partAvgRow}:L${partAvgRow}),"")`,
  };
  style(ws.getCell(partAvgRow, 13), { bold: true, size: 9, fill: 'FFE2E8F0' });

  // AIAG 4th Ed. Gage R&R Formula Summary (K1=0.5908 for 3 trials, K2=0.5231 for 3 appraisers, K3=0.3146 for 10 parts)
  const rBase = partAvgRow + 2; // Row 21
  ws.getCell(rBase, 1).value = 'Upper Spec';
  ws.getCell(rBase, 2).value = msa.upperSpec ? Number(msa.upperSpec) || '' : '';
  ws.getCell(rBase, 3).value = 'Lower Spec';
  ws.getCell(rBase, 4).value = msa.lowerSpec ? Number(msa.lowerSpec) || '' : '';
  ws.getCell(rBase, 5).value = 'Tol = (U-L)/6';
  ws.getCell(rBase, 6).value = { formula: `IF(AND(ISNUMBER(B${rBase}),ISNUMBER(D${rBase})),(B${rBase}-D${rBase})/6,"")` };
  for (let c = 1; c <= 6; c++) style(ws.getCell(rBase, c), { bold: c % 2 === 1, size: 9, fill: c % 2 === 1 ? 'FFF8FAFC' : undefined });

  const grrRows: Array<[string, string, string, string]> = [
    ['R-bar-bar', 'IF(COUNT(M10,M14,M18)>0,AVERAGE(M10,M14,M18),"")', 'EV = R-bar-bar * 0.5908', `IF(ISNUMBER(C${rBase + 1}),C${rBase + 1}*0.5908,"")`],
    ['X-diff (Appraisers)', 'IF(COUNT(M7:M9,M11:M13,M15:M17)>0,MAX(AVERAGE(M7:M9),AVERAGE(M11:M13),AVERAGE(M15:M17))-MIN(AVERAGE(M7:M9),AVERAGE(M11:M13),AVERAGE(M15:M17)),"")', 'AV', `IF(AND(ISNUMBER(C${rBase + 2}),ISNUMBER(G${rBase + 1})),SQRT(MAX(0,(C${rBase + 2}*0.5231)^2-(G${rBase + 1}^2/30))),"")`],
    ['GRR = SQRT(EV²+AV²)', `IF(AND(ISNUMBER(G${rBase + 1}),ISNUMBER(G${rBase + 2})),SQRT(G${rBase + 1}^2+G${rBase + 2}^2),"")`, 'PV = Rp * 0.3146', `IF(ISNUMBER(M${partAvgRow}),M${partAvgRow}*0.3146,"")`],
    ['%EV = 100*(EV/Tol)', `IF(AND(ISNUMBER(G${rBase + 1}),ISNUMBER(F${rBase}),F${rBase}>0),100*(G${rBase + 1}/F${rBase}),"")`, '%AV = 100*(AV/Tol)', `IF(AND(ISNUMBER(G${rBase + 2}),ISNUMBER(F${rBase}),F${rBase}>0),100*(G${rBase + 2}/F${rBase}),"")`],
    ['%GRR = 100*(GRR/Tol)', `IF(AND(ISNUMBER(C${rBase + 3}),ISNUMBER(F${rBase}),F${rBase}>0),100*(C${rBase + 3}/F${rBase}),"")`, '%PV = 100*(PV/Tol)', `IF(AND(ISNUMBER(G${rBase + 3}),ISNUMBER(F${rBase}),F${rBase}>0),100*(G${rBase + 3}/F${rBase}),"")`],
    ['UCLR = R-bar-bar * 2.58', `IF(ISNUMBER(C${rBase + 1}),C${rBase + 1}*2.58,"")`, 'ndc = 1.41*(PV/GRR)', `IF(AND(ISNUMBER(G${rBase + 3}),ISNUMBER(C${rBase + 3}),C${rBase + 3}>0),INT(1.41*(G${rBase + 3}/C${rBase + 3})),"")`],
    ['Acceptance Status', `IF(NOT(ISNUMBER(C${rBase + 5})),"Pending Readings",IF(C${rBase + 5}<10,"ACCEPTABLE (<10%)",IF(C${rBase + 5}<=30,"MARGINAL (10-30%)","UNACCEPTABLE (>30%)")))`, 'AIAG Criteria', '"<10% Acceptable | 10-30% Marginal | >30% Unacceptable (ndc >= 5)"'],
  ];

  grrRows.forEach(([l1, f1, l2, f2], i) => {
    const r = rBase + 1 + i;
    ws.mergeCells(r, 1, r, 2);
    ws.getCell(r, 1).value = l1;
    ws.getCell(r, 3).value = f1 ? { formula: f1 } : '';
    style(ws.getCell(r, 1), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 3), { bold: true, size: 9 });
    if (l2) {
      ws.mergeCells(r, 5, r, 6);
      ws.getCell(r, 5).value = l2;
      ws.getCell(r, 7).value = f2 ? { formula: f2 } : '';
      style(ws.getCell(r, 5), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
      style(ws.getCell(r, 7), { bold: true, size: 9 });
    }
    ws.getRow(r).height = 20;
  });
}

export function addQualifiedLabSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('Qualified Lab Documents');
  [10, 38, 48, 20].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.mergeCells('A1:D1');
  ws.getCell('A1').value = 'Qualified Laboratory Documents';
  style(ws.getCell('A1'), { bold: true, size: 14, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 24;

  ws.getCell('A2').value = 'Supplier Name';
  ws.mergeCells('B2:D2');
  ws.getCell('B2').value = settings?.supplier_name || 'WM Industries';
  ws.getCell('A3').value = 'Customer Name';
  ws.mergeCells('B3:D3');
  ws.getCell('B3').value = sanitizeCustomerName(header.customerName);
  [2, 3].forEach((r) => {
    style(ws.getCell(r, 1), { bold: true, align: 'left' });
    style(ws.getCell(r, 2), { align: 'left' });
  });

  ['SR NO', 'NAME OF LABORATORY', 'SCOPE', 'NABL Accreditation'].forEach((h, i) => {
    style(ws.getCell(4, i + 1), { bold: true, fill: 'FFE2E8F0' });
    ws.getCell(4, i + 1).value = h;
  });

  ws.getCell('A5').value = 1;
  ws.getCell('B5').value = settings?.lab_name || 'NEW SANGAMESH INSTRUMENT PVT LTD';
  ws.getCell('C5').value = settings?.lab_scope || 'Certificate No-CC-4158 | Issue-24.12.2024 | Valid until 22.12.2028';
  ws.getCell('D5').value = settings?.lab_nabl !== false ? 'YES' : 'NO';
  for (let c = 1; c <= 4; c++) style(ws.getCell(5, c), { align: c === 2 || c === 3 ? 'left' : 'center' });
  ws.getRow(5).height = 36;

  ws.mergeCells('A7:B7');
  ws.getCell('A7').value = `Prepared By: ${settings?.prepared_by || 'Mr. Rakesh'}`;
  ws.mergeCells('C7:D7');
  ws.getCell('C7').value = `Approved By: ${settings?.approved_by || 'Mr. Vinayak Aute'}`;
  style(ws.getCell('A7'), { bold: true, align: 'left', border: false });
  style(ws.getCell('C7'), { bold: true, align: 'left', border: false });
}

export function addPackagingSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  pkg: PackagingConfig
) {
  const ws = wb.addWorksheet('Packaging');
  [6, 10, 38, 14, 14].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('B2:E2');
  ws.getCell('B2').value = sanitizeCustomerName(header.customerName);
  style(ws.getCell('B2'), { bold: true, size: 13, fill: 'FFE2E8F0' });
  ws.mergeCells('B3:E3');
  ws.getCell('B3').value = 'Packing Standard and Specifications';
  style(ws.getCell('B3'), { bold: true, size: 12, fill: 'FFF8FAFC' });
  ws.mergeCells('B4:E4');
  ws.getCell('B4').value = `Part No: ${header.partNo || ''} | Part Name: ${header.partName || ''}`;
  style(ws.getCell('B4'), { bold: true, align: 'left' });

  ['Sl. No.', 'Packing Method', 'Yes', 'No'].forEach((h, i) => {
    ws.getCell(6, 2 + i).value = h;
    style(ws.getCell(6, 2 + i), { bold: true, fill: 'FFE2E8F0' });
  });

  const methods: Array<[number, string, boolean]> = [
    [1, 'Plastic Tray', pkg.plasticTray],
    [2, 'Wooden Box', pkg.woodenBox],
    [3, 'Carton Box', pkg.cartonBox],
    [4, 'Plastic Cover', pkg.plasticCover],
    [5, 'Protection Cap', pkg.protectionCap],
  ];
  methods.forEach(([no, label, yes], i) => {
    const r = 7 + i;
    ws.getCell(r, 2).value = no;
    ws.getCell(r, 3).value = label;
    ws.getCell(r, 4).value = yes ? 'Yes' : '';
    ws.getCell(r, 5).value = yes ? '' : 'No';
    for (let c = 2; c <= 5; c++) style(ws.getCell(r, c), { align: c === 3 ? 'left' : 'center' });
  });

  ws.mergeCells('B13:C13');
  ws.getCell('B13').value = 'Minimum No. of Components in a Tray/Box =';
  ws.mergeCells('D13:E13');
  ws.getCell('D13').value = `${pkg.piecesPerBox} Pieces`;
  style(ws.getCell('B13'), { bold: true, align: 'left' });
  style(ws.getCell('D13'), { bold: true });

  ws.mergeCells('B15:E15');
  ws.getCell('B15').value = `Container along with Separator / Tray: ${pkg.containerClosed ? 'Closed (Yes)' : 'Open (Yes)'}`;
  style(ws.getCell('B15'), { bold: true, align: 'left', fill: 'FFF8FAFC' });

  [pkg.rustOilNote, pkg.threadProtectionNote, pkg.separatorNote].forEach((note, i) => {
    const r = 17 + i;
    ws.mergeCells(r, 2, r, 5);
    ws.getCell(r, 2).value = note;
    style(ws.getCell(r, 2), { align: 'left', border: false });
    ws.getRow(r).height = 24;
  });
}

export function addPswSheet(
  wb: ExcelJS.Workbook,
  header: DrawingHeader,
  psw: PswConfig,
  settings?: PlantSettings | null
) {
  const ws = wb.addWorksheet('PSW', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
  });
  [24, 24, 24, 24].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  ws.mergeCells('A1:D1');
  ws.getCell('A1').value = 'PART SUBMISSION WARRANT (PSW)';
  style(ws.getCell('A1'), { bold: true, size: 15, fill: 'FFE2E8F0' });
  ws.getRow(1).height = 28;

  const rows: Array<[string, string, string, string]> = [
    ['Part Name', header.partName || '', 'Cust. Part Number', header.partNo || ''],
    ['Shown on Drawing No.', header.partNo || '', 'Model / Cast Part No.', header.modelNo || ''],
    ['Engineering Change Level', header.drawingRev || '00', 'Drawing Rev Date', header.revDate || header.inspectionDate || ''],
    ['Weight (kg)', header.weightKg ? `${header.weightKg} kg` : '-', 'Purchase Order No.', psw.purchaseOrderNo || 'NA'],
    ['Checking Aid No.', psw.checkingAidNo, 'Checking Aid Rev', psw.checkingAidRev],
    ['Organization Name', settings?.supplier_name || 'WM Industries', 'Customer Name', sanitizeCustomerName(header.customerName)],
    ['Supplier Address', settings?.supplier_address || 'Talwade, Pune-411062', 'Customer Address', settings?.customer_address || 'Chennai-603004, India'],
    ['Reason for Submission', psw.reasonForSubmission, 'Requested Submission Level', `Level ${psw.submissionLevel}`],
    ['Production Process', psw.productionProcess, 'Application', psw.application],
    ['Production Rate', `${psw.productionRateQty} pcs / ${psw.productionRateHours} hours`, 'Submission Date', header.inspectionDate || ''],
  ];

  rows.forEach(([k1, v1, k2, v2], i) => {
    const r = 3 + i;
    ws.getCell(r, 1).value = k1;
    ws.getCell(r, 2).value = v1;
    ws.getCell(r, 3).value = k2;
    ws.getCell(r, 4).value = v2;
    style(ws.getCell(r, 1), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 2), { align: 'left', size: 9 });
    style(ws.getCell(r, 3), { bold: true, align: 'left', fill: 'FFF8FAFC', size: 9 });
    style(ws.getCell(r, 4), { align: 'left', size: 9 });
    ws.getRow(r).height = 24;
  });

  ws.mergeCells('A14:D14');
  ws.getCell('A14').value =
    'MATERIALS REPORTING & MARKING: Substances of Concern (IMDS): NA  |  Polymeric Parts ISO Marking: NA  |  Customer Tool Properly Tagged: NA';
  style(ws.getCell('A14'), { align: 'left', size: 9, fill: 'FFF8FAFC' });
  ws.getRow(14).height = 20;

  ws.mergeCells('A15:D16');
  ws.getCell('A15').value =
    `DECLARATION: I affirm that the samples represented by this warrant are representative of our parts made by a process that meets all Production Part Approval Process (PPAP) 4th Edition Requirements at the production rate of ${psw.productionRateQty} / ${psw.productionRateHours} hours. These results meet all drawing and specification requirements: YES.${psw.comments ? ` Comments: ${psw.comments}` : ''}`;
  style(ws.getCell('A15'), { align: 'left', size: 9 });

  ws.getCell('A18').value = 'Authorized Print Name';
  ws.getCell('B18').value = settings?.approved_by || 'Mr. Vinayak Aute';
  ws.getCell('C18').value = 'Title / Phone';
  ws.getCell('D18').value = `${settings?.approver_title || 'Plant Head'} (${settings?.approver_phone || '+919028056758'})`;
  for (let c = 1; c <= 4; c++) {
    style(ws.getCell(18, c), { bold: c === 1 || c === 3, align: 'left', fill: c === 1 || c === 3 ? 'FFF8FAFC' : undefined });
  }
  ws.getRow(18).height = 22;

  ws.mergeCells('A20:B20');
  ws.getCell('A20').value = 'Organization Authorized Signature: ______________________';
  ws.mergeCells('C20:D20');
  ws.getCell('C20').value = `Date: ${header.inspectionDate || ''}`;
  style(ws.getCell('A20'), { bold: true, align: 'left', border: false });
  style(ws.getCell('C20'), { bold: true, align: 'left', border: false });

  ws.mergeCells('A22:D22');
  ws.getCell('A22').value = 'FOR CUSTOMER USE ONLY — Part Warrant Disposition:   ☐ Approved     ☐ Rejected     ☐ Other';
  style(ws.getCell('A22'), { bold: true, align: 'left', size: 9, fill: 'FFE2E8F0' });
  ws.getRow(22).height = 22;

  ws.mergeCells('A24:B24');
  ws.getCell('A24').value = 'Customer Signature: ______________________';
  ws.mergeCells('C24:D24');
  ws.getCell('C24').value = `Customer Print Name: ${sanitizeCustomerName(header.customerName)}   |   Date: ______________`;
  style(ws.getCell('A24'), { bold: true, align: 'left', border: false });
  style(ws.getCell('C24'), { bold: true, align: 'left', border: false });
}
