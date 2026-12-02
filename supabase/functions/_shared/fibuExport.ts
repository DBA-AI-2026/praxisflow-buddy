// Deno-compatible shared FiBu CSV export logic (identical rules to src/lib/fibuExport.ts).
// Format: UTF-8 BOM, semicolon separator, comma decimal separator, DD.MM.YYYY dates.
// Storno counter-entries keep original accounts (1200 / 8400) with negative amounts (no double inversion).

export const FIBU_CSV_HEADERS = [
  "Buchungsdatum", "Belegdatum", "Belegnummer", "Buchungstext",
  "Kundennummer", "Rechnungsnummer", "Produkt",
  "Konto (Soll)", "Gegenkonto (Haben)",
  "Nettobetrag", "USt-Satz %", "USt-Betrag", "Bruttobetrag", "Währung",
  "Vorgangstyp", "Batch-Referenz", "Event-ID",
];

export const SKR03_ACCOUNT_MAP: Record<string, { debit: string; credit: string; label: string }> = {
  invoice_base_fee_created:       { debit: "1200", credit: "8400", label: "Erlös Grundgebühr" },
  invoice_usage_created:          { debit: "1200", credit: "8400", label: "Erlös Verbrauch" },
  invoice_created:                { debit: "1200", credit: "8400", label: "Erlös Rechnung" },
  vendor_cost_created:            { debit: "3300", credit: "1600", label: "Fremdleistung/Kosten" },
  commission_created:             { debit: "4780", credit: "1600", label: "Provision Vertrieb" },
  internal_sales_bonus_reference: { debit: "4780", credit: "1600", label: "Provision Vertrieb" },
  cancellation_created:           { debit: "8400", credit: "1200", label: "Storno/Gutschrift" },
  payment_received:               { debit: "1800", credit: "1200", label: "Zahlungseingang" },
  refund_created:                 { debit: "1200", credit: "1800", label: "Erstattung" },
};

export const NON_BOOKABLE_EVENT_TYPES = new Set<string>([
  "payment_received_reference",
  "payment_failed_reference",
  "auto_invoice_charge_failed",
  "correction_created",
]);

export interface FibuEventRow {
  id: string;
  event_type: string;
  source_reference_id: string | null;
  product_name: string | null;
  occurred_at: string;
  amount_net: number | string;
  tax_amount: number | string;
  amount_gross: number | string;
  currency: string | null;
  status: string;
  export_status: string;
  correction_of_event_id: string | null;
  description: string | null;
}

export interface InvoiceMetaRow {
  id: string;
  invoice_number: string;
  invoice_date: string;
  customer_number: string | null;
  customer_name: string | null;
}

export function formatGermanDecimal(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toFixed(2).replace(".", ",");
}

export function formatGermanDate(isoDateOrTs: string | null | undefined): string {
  if (!isoDateOrTs) return "";
  const datePart = isoDateOrTs.slice(0, 10);
  const parts = datePart.split("-");
  if (parts.length !== 3) return datePart;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function resolveBaseReferenceId(sourceReferenceId: string | null | undefined): string | null {
  if (!sourceReferenceId) return null;
  const base = sourceReferenceId.split(":")[0];
  return base && base.length >= 32 ? base : null;
}

export function isExportableFibuEvent(e: Pick<FibuEventRow, "status" | "export_status" | "event_type">): boolean {
  return (
    e.status === "approved" &&
    e.export_status === "open" &&
    !NON_BOOKABLE_EVENT_TYPES.has(e.event_type)
  );
}

export function findUncontieredEventTypes(events: Pick<FibuEventRow, "event_type">[]): string[] {
  return Array.from(new Set(events.filter((e) => !SKR03_ACCOUNT_MAP[e.event_type]).map((e) => e.event_type)));
}

export function buildFibuCsvRows(
  events: FibuEventRow[],
  batchRef: string,
  invoiceLookup: Record<string, InvoiceMetaRow> = {},
): string[][] {
  return [
    FIBU_CSV_HEADERS,
    ...events.map((e) => {
      const accounts = SKR03_ACCOUNT_MAP[e.event_type] ?? { debit: "9999", credit: "9999", label: "Sonstiger Vorfall" };
      const baseRefId = resolveBaseReferenceId(e.source_reference_id);
      const inv = baseRefId ? invoiceLookup[baseRefId] : null;

      const net = Number(e.amount_net);
      const tax = Number(e.tax_amount);
      const gross = Number(e.amount_gross);
      const absTax = Math.abs(tax);
      const absNet = Math.abs(net);
      const taxRate = absTax > 0 && absNet > 0 ? Math.round((absTax / absNet) * 100) : 0;

      return [
        formatGermanDate(e.occurred_at),
        inv?.invoice_date ? formatGermanDate(inv.invoice_date) : "",
        inv?.invoice_number ?? e.source_reference_id ?? e.id.slice(0, 8).toUpperCase(),
        e.description || accounts.label,
        inv?.customer_number ?? "",
        inv?.invoice_number ?? "",
        e.product_name ?? "",
        accounts.debit,
        accounts.credit,
        formatGermanDecimal(net),
        taxRate > 0 ? String(taxRate) : "",
        formatGermanDecimal(tax),
        formatGermanDecimal(gross),
        e.currency ?? "EUR",
        e.event_type,
        batchRef,
        e.id,
      ];
    }),
  ];
}

export function serializeCsvWithBom(rows: string[][]): string {
  return "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
}

export function getPreviousMonthPeriod(now: Date): { periodFrom: string; periodTo: string; periodLabel: string } {
  const year = now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const monthIdx = now.getUTCMonth() === 0 ? 11 : now.getUTCMonth() - 1;
  const monthNum = String(monthIdx + 1).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const monthNames = [
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
  ];
  return {
    periodFrom: `${year}-${monthNum}-01`,
    periodTo: `${year}-${monthNum}-${String(lastDay).padStart(2, "0")}`,
    periodLabel: `${monthNames[monthIdx]} ${year}`,
  };
}