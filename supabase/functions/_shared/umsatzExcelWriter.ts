import {
  buildUmsatzReport,
  type UmsatzInvoiceRow,
  type UmsatzOverviewRow,
  type UmsatzReportDefinition,
  type UmsatzReportSheet,
} from "./umsatzReport.ts";

const CURRENCY_FORMAT = '#,##0.00 "€"';
const DATE_FORMAT = "dd.mm.yyyy";
const DATETIME_FORMAT = "dd.mm.yyyy hh:mm";
const PERCENT_FORMAT = "0.00%";

export interface ExcelCellLike {
  value: unknown;
}

export interface ExcelRowLike {
  font?: Record<string, unknown>;
  height?: number;
  getCell: (index: number) => ExcelCellLike;
}

export interface ExcelColumnLike {
  numFmt?: string;
}

export interface ExcelWorksheetLike {
  columns: Array<{ header: string; key: string; width: number }>;
  views: Array<{ state: "frozen"; ySplit: number }>;
  autoFilter: {
    from: { row: number; column: number };
    to: { row: number; column: number };
  };
  rowCount: number;
  addRow: (row: Record<string, unknown>) => unknown;
  getRow: (index: number) => ExcelRowLike;
  getColumn: (index: number) => ExcelColumnLike;
}

export interface ExcelWorkbookLike {
  creator: string;
  created: Date;
  addWorksheet: (name: string) => ExcelWorksheetLike;
  xlsx: {
    writeBuffer: () => Promise<ArrayBuffer | Uint8Array>;
  };
}

export interface ExcelJSLike {
  Workbook?: new () => ExcelWorkbookLike;
  default?: {
    Workbook?: new () => ExcelWorkbookLike;
  };
}

function resolveWorkbookCtor(exceljs: ExcelJSLike): new () => ExcelWorkbookLike {
  const ctor = exceljs.Workbook ?? exceljs.default?.Workbook;
  if (!ctor) {
    throw new Error("ExcelJS.Workbook constructor not found");
  }
  return ctor;
}

function writeSheet(worksheet: ExcelWorksheetLike, sheet: UmsatzReportSheet): void {
  worksheet.columns = sheet.columns.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width ?? 18,
  }));

  for (const row of sheet.rows) worksheet.addRow(row);

  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columns.length },
  };

  const header = worksheet.getRow(1);
  header.font = { bold: true };
  header.height = 24;

  sheet.columns.forEach((column, index) => {
    const excelColumn = worksheet.getColumn(index + 1);
    if (column.type === "currency") excelColumn.numFmt = CURRENCY_FORMAT;
    if (column.type === "percent") excelColumn.numFmt = PERCENT_FORMAT;
    if (column.type === "date") excelColumn.numFmt = DATE_FORMAT;
    if (column.type === "datetime") excelColumn.numFmt = DATETIME_FORMAT;
    if (column.type === "integer") excelColumn.numFmt = "0";
  });

  const lastRow = worksheet.getRow(worksheet.rowCount);
  if (sheet.name === "Übersicht" && lastRow.getCell(1).value === "Gesamt") {
    lastRow.font = { bold: true };
  }
}

export function createUmsatzWorkbook(
  exceljs: ExcelJSLike,
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
): { workbook: ExcelWorkbookLike; report: UmsatzReportDefinition } {
  const WorkbookCtor = resolveWorkbookCtor(exceljs);
  const report = buildUmsatzReport(overviewRows, invoiceRows);
  const workbook = new WorkbookCtor();
  workbook.creator = "HFX Sales";
  workbook.created = new Date();

  for (const sheet of report.sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    writeSheet(worksheet, sheet);
  }

  return { workbook, report };
}

export async function writeUmsatzExcelBuffer(
  exceljs: ExcelJSLike,
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
): Promise<ArrayBuffer | Uint8Array> {
  const { workbook } = createUmsatzWorkbook(exceljs, overviewRows, invoiceRows);
  return workbook.xlsx.writeBuffer();
}