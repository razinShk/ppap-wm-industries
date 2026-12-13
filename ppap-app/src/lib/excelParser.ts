import ExcelJS from 'exceljs';
import type { PfdSymbol, ProcessFlowStep } from '../types';

function cellText(val: any): string {
  if (val == null) return '';
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r: any) => r.text || '').join('').trim();
    }
    if ('result' in val && val.result != null) return String(val.result).trim();
    if ('text' in val && val.text != null) return String(val.text).trim();
  }
  return String(val).trim();
}

function inferSymbolFromColumns(
  receipt: string,
  mfg: string,
  handling: string,
  outsourced: string,
  store: string,
  inspect: string
): PfdSymbol {
  const hasMfg = Boolean(mfg);
  const hasOut = Boolean(outsourced);
  const hasInsp = Boolean(inspect);
  if (hasOut && hasInsp) return 'outsourced_inspect';
  if (hasMfg && hasInsp) return 'manufacture_inspect';
  if (hasOut) return 'outsourced';
  if (hasMfg) return 'manufacture';
  if (store) return 'store';
  if (hasInsp) return 'inspect';
  if (handling) return 'handling';
  if (receipt) return 'receipt';
  return 'manufacture_inspect';
}

function inferMachineFromOp(opName: string): string {
  const op = opName.toLowerCase();
  if (op.includes('incoming') || op.includes('inward')) return 'Receiving stock / Inward area';
  if (op.includes('induction') || op.includes('heat treat')) return 'Induction Hardening Unit';
  if (op.includes('grind')) return 'Cylindrical Grinding Machine';
  if (op.includes('hmc') || op.includes('cross bore') || op.includes('total length') || op.includes('milling')) {
    return '(HMC) Horizontal Milling Machine';
  }
  if (op.includes('turning') || op.includes('thread') || op.includes('facing') || op.includes('centre drill') || op.includes('center drill')) {
    return 'CNC Turning';
  }
  if (op.includes('boring') || op.includes('groov')) return 'HMC / VMC Boring';
  if (op.includes('drill') || op.includes('tap')) return 'VMC / Drilling Machine';
  if (op.includes('marking') || op.includes('etch')) return 'Etching / Punch Station';
  if (op.includes('final') || op.includes('pdi') || op.includes('audit')) return 'Pre-Dispatch Bench';
  if (op.includes('storage') || op.includes('store') || op.includes('pack')) return 'Finished Goods Store';
  return 'CNC / Machining Station';
}

/**
 * Deterministically parses a WM Industries Process Flow Excel sheet (.xlsx)
 * directly in the browser (0 AI calls, instant).
 */
export async function parseProcessFlowFromXlsx(buffer: ArrayBuffer): Promise<ProcessFlowStep[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws =
    wb.worksheets.find((s) => s.name.toLowerCase().includes('process')) || wb.worksheets[0];
  if (!ws) return [];

  const steps: ProcessFlowStep[] = [];
  ws.eachRow((row) => {
    const stepStr = cellText(row.getCell(1).value);
    if (!/^\d+$/.test(stepStr)) return;
    const stepNum = Number(stepStr);
    const rawOp = cellText(row.getCell(8).value);
    if (!rawOp) return;
    const opDesc = rawOp.replace(/\bfinesh\b/gi, 'Finish');

    const symbol = inferSymbolFromColumns(
      cellText(row.getCell(2).value),
      cellText(row.getCell(3).value),
      cellText(row.getCell(4).value),
      cellText(row.getCell(5).value),
      cellText(row.getCell(6).value),
      cellText(row.getCell(7).value)
    );

    steps.push({
      id: crypto.randomUUID(),
      step: stepNum,
      symbol,
      operation: opDesc,
      machine: inferMachineFromOp(opDesc),
      productChars: cellText(row.getCell(9).value),
      processChars: cellText(row.getCell(10).value),
      controlMethod: cellText(row.getCell(11).value),
    });
  });

  return steps;
}

export interface ManualDimRow {
  balloonNo: string;
  parameter: string;
  specification: string;
  minVal: string;
  maxVal: string;
  measuringMethod: string;
  leastCount: string;
  ctq: string;
}

export interface ParsedManualPpap {
  fileName: string;
  sheets: string[];
  partNo: string;
  partName: string;
  dimensions: ManualDimRow[];
  processSteps: ProcessFlowStep[];
}

/**
 * Parses a full manual WM Industries PPAP .xlsx workbook in-browser for side-by-side comparison.
 */
export async function parseManualPpapWorkbook(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedManualPpap> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheets = wb.worksheets.map((s) => s.name);

  let partNo = '';
  let partName = '';
  const dimensions: ManualDimRow[] = [];

  const dimWs = wb.worksheets.find((s) => s.name.toLowerCase().includes('dimensional'));
  if (dimWs) {
    for (let r = 1; r <= Math.min(10, dimWs.rowCount); r++) {
      for (let c = 1; c <= 19; c++) {
        const txt = cellText(dimWs.getCell(r, c).value);
        if (/part no\s*:/i.test(txt)) partNo = txt.replace(/.*part no\s*:/i, '').trim();
        if (/part name\s*:/i.test(txt)) partName = txt.replace(/.*part name\s*:/i, '').trim();
      }
    }

    for (let r = 12; r <= dimWs.rowCount; r++) {
      const bStr = cellText(dimWs.getCell(r, 2).value);
      if (!bStr) continue;
      if (/^(prepared|inspected|supplier remarks)/i.test(bStr)) break;
      const isNum = /^\d+$/.test(bStr);
      const isVis = /^A\d+$/i.test(bStr);
      if (!isNum && !isVis) continue;

      const nextRowLc = isNum ? cellText(dimWs.getCell(r + 1, 7).value) : '';
      dimensions.push({
        balloonNo: bStr,
        parameter: cellText(dimWs.getCell(r, 3).value).replace(/\n/g, ' '),
        specification: cellText(dimWs.getCell(r, 4).value),
        minVal: cellText(dimWs.getCell(r, 5).value),
        maxVal: cellText(dimWs.getCell(r, 6).value),
        measuringMethod: cellText(dimWs.getCell(r, 7).value),
        leastCount: nextRowLc,
        ctq: cellText(dimWs.getCell(r, 8).value),
      });
    }
  }

  const processSteps = await parseProcessFlowFromXlsx(buffer);

  return {
    fileName,
    sheets,
    partNo,
    partName,
    dimensions,
    processSteps,
  };
}
