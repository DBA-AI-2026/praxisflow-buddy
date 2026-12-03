import {
  buildUmsatzReport,
  type UmsatzInvoiceRow,
  type UmsatzOverviewRow,
  type UmsatzReportSheet,
} from "@/lib/umsatzReport";

const CURRENCY_FORMAT = '#,##0.00 "€"';
const DATE_FORMAT = "dd.mm.yyyy";
const DATETIME_FORMAT = "dd.mm.yyyy hh:mm";
const PERCENT_FORMAT = "0.00%";

async function createWorkbook(overviewRows: UmsatzOverviewRow[], invoiceRows: UmsatzInvoiceRow[]) {
  const ExcelJS = await import("exceljs");
  const report = buildUmsatzReport(overviewRows, invoiceRows);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "HFX Sales";
  workbook.created = new Date();

  for (const sheet of report.sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    writeSheet(worksheet, sheet);
  }

  return { workbook, report };
}

function writeSheet(worksheet: import("exceljs").Worksheet, sheet: UmsatzReportSheet) {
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

export async function createUmsatzExcelBuffer(
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
): Promise<ArrayBuffer> {
  const { workbook } = await createWorkbook(overviewRows, invoiceRows);
  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

export async function downloadUmsatzExcel(
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
  from: string,
  to: string,
): Promise<void> {
  const buffer = await createUmsatzExcelBuffer(overviewRows, invoiceRows);
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `HFX_Umsaetze_${from}_${to}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
