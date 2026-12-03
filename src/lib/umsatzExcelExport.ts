import type { UmsatzInvoiceRow, UmsatzOverviewRow } from "@/lib/umsatzReport";
import {
  writeUmsatzExcelBuffer,
  type ExcelJSLike,
} from "../../supabase/functions/_shared/umsatzExcelWriter";

export async function createUmsatzExcelBuffer(
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")) as unknown as ExcelJSLike;
  const buffer = await writeUmsatzExcelBuffer(ExcelJS, overviewRows, invoiceRows);
  if (buffer instanceof ArrayBuffer) return buffer;
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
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
