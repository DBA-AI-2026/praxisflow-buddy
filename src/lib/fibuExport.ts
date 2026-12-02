// Shared FiBu export & revenue-display logic (Soll-Versteuerung, Phase C4).
// Format: UTF-8 BOM, semicolon separator, comma decimal separator, DD.MM.YYYY dates.
// Storno counter-entries keep original accounts (1200 / 8400) with negative amounts (no double inversion).

export const REVENUE_EVENT_TYPES = [
  "invoice_base_fee_created",
  "invoice_usage_created",
  "invoice_created",
] as const;

export const REVENUE_EVENT_TYPE_SET = new Set<string>(REVENUE_EVENT_TYPES);

export const FIBU_CSV_HEADERS = [
  "Buchungsdatum", "Belegdatum", "Belegnummer", "Buchungstext",
  "Kundennummer", "Rechnungsnummer", "Produkt",
  "Konto (Soll)", "Gegenkonto (Haben)",
  "Nettobetrag", "USt-Satz %", "USt-Betrag", "Bruttobetrag", "Währung",
  "Vorgangstyp", "Batch-Referenz", "Event-ID",
  "Nachtrag aus Vormonat",
];

export const REVENUE_TABLE_CSV_HEADERS = [
  "Datum", "Beleg", "Kunde", "Art", "Typ", "Netto", "USt", "Brutto", "Exportstatus",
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

export const DEFAULT_ACCOUNTS = { debit: "9999", credit: "9999", label: "Sonstiger Vorfall" };

// Non-bookable / excluded event types — visible in DB/UI, never included in FiBu export batches or CSVs.
// correction_created (inverted accounts) is explicitly excluded per C4.
export const NON_BOOKABLE_EVENT_TYPES = new Set<string>([
  "payment_received_reference",
  "payment_failed_reference",
  "auto_invoice_charge_failed",
  "correction_created",
]);

export const EVENT_TYPE_LABELS: Record<string, string> = {
  invoice_base_fee_created: "Grundgebühr",
  invoice_usage_created: "Verbrauchsrechnung",
  invoice_created: "Erlös Rechnung",
  payment_received_reference: "Zahlungseingang",
  partner_commission_approved: "Partner-Provision",
  tipster_commission_released: "Tippgeber-Provision",
  internal_sales_bonus_reference: "Internes Bonus",
  vendor_cost_created: "Kosten",
  credit_note_created: "Gutschrift",
  correction_created: "Korrektur",
  cancellation_created: "Storno",
};

export interface FibuEventLike {
  id: string;
  event_type: string;
  source_reference_id?: string | null;
  product_name?: string | null;
  occurred_at: string;
  amount_net: number | string;
  tax_amount: number | string;
  amount_gross: number | string;
  currency?: string | null;
  status: string;
  export_status: string;
  correction_of_event_id?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface InvoiceMetadata {
  id: string;
  invoice_number: string;
  invoice_date: string;
  customer_number?: string | null;
  customer_name?: string | null;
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

/** Converts local 00:00:00 on YYYY-MM-DD in Europe/Berlin into an exact UTC ISO string (CET/CEST-safe). */
export function berlinMidnightToUtcIso(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const guessUtc = Date.UTC(y!, m! - 1, d!, 0, 0, 0);
  const getOffsetMs = (utcMs: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Berlin",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utcMs));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return asUtc - utcMs;
  };
  const offset1 = getOffsetMs(guessUtc);
  const candidate = guessUtc - offset1;
  const offset2 = getOffsetMs(candidate);
  return new Date(guessUtc - offset2).toISOString();
}

export function nextDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(y!, m! - 1, d! + 1));
  const ny = next.getUTCFullYear();
  const nm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(next.getUTCDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

export function isCarryoverEvent(
  e: Pick<FibuEventLike, "occurred_at">,
  periodStartUtc: string | null | undefined,
): boolean {
  if (!periodStartUtc) return false;
  return new Date(e.occurred_at).getTime() < new Date(periodStartUtc).getTime();
}

export function isStornoEvent(e: Pick<FibuEventLike, "amount_net" | "amount_gross" | "correction_of_event_id">): boolean {
  return Boolean(e.correction_of_event_id) || Number(e.amount_net) < 0 || Number(e.amount_gross) < 0;
}

export function isExportableFibuEvent(e: Pick<FibuEventLike, "status" | "export_status" | "event_type">): boolean {
  return (
    e.status === "approved" &&
    e.export_status === "open" &&
    !NON_BOOKABLE_EVENT_TYPES.has(e.event_type)
  );
}

export function findUncontieredEventTypes(events: Pick<FibuEventLike, "event_type">[]): string[] {
  return Array.from(new Set(events.filter((e) => !SKR03_ACCOUNT_MAP[e.event_type]).map((e) => e.event_type)));
}

export function hasDoubleInversion(debit: string, credit: string, amountGross: number): boolean {
  return debit === "8400" && credit === "1200" && amountGross < 0;
}

export function resolveBaseReferenceId(sourceReferenceId: string | null | undefined): string | null {
  if (!sourceReferenceId) return null;
  const base = sourceReferenceId.split(":")[0];
  return base && base.length >= 32 ? base : null;
}

export function buildFibuCsvRows(
  events: FibuEventLike[],
  batchRef: string,
  invoiceLookup: Record<string, InvoiceMetadata> = {},
  options: { periodStartUtc?: string | null } = {},
): string[][] {
  return [
    FIBU_CSV_HEADERS,
    ...events.map((e) => {
      const accounts = SKR03_ACCOUNT_MAP[e.event_type] || DEFAULT_ACCOUNTS;
      const baseRefId = resolveBaseReferenceId(e.source_reference_id);
      const inv = baseRefId ? invoiceLookup[baseRefId] : null;

      const net = Number(e.amount_net);
      const tax = Number(e.tax_amount);
      const gross = Number(e.amount_gross);
      const absTax = Math.abs(tax);
      const absNet = Math.abs(net);
      const taxRate = absTax > 0 && absNet > 0 ? Math.round((absTax / absNet) * 100) : 0;

      // C4 rule: Storno counter-entries keep original accounts (1200 / 8400) with negative amounts.
      // Never flip accounts for negative amounts (no double inversion).
      const debit = accounts.debit;
      const credit = accounts.credit;
      const carryover = isCarryoverEvent(e, options.periodStartUtc);

      return [
        formatGermanDate(e.occurred_at),
        inv?.invoice_date ? formatGermanDate(inv.invoice_date) : "",
        inv?.invoice_number ?? e.source_reference_id ?? e.id.slice(0, 8).toUpperCase(),
        e.description || accounts.label,
        inv?.customer_number ?? "",
        inv?.invoice_number ?? "",
        e.product_name ?? "",
        debit,
        credit,
        formatGermanDecimal(net),
        taxRate > 0 ? String(taxRate) : "",
        formatGermanDecimal(tax),
        formatGermanDecimal(gross),
        e.currency ?? "EUR",
        e.event_type,
        batchRef,
        e.id,
        carryover ? "ja" : "nein",
      ];
    }),
  ];
}

export function serializeCsvWithBom(rows: string[][]): string {
  return "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
}

export function summarizeRevenueEvents(events: FibuEventLike[]) {
  let netTotal = 0;
  let taxTotal = 0;
  let grossTotal = 0;
  let stornoNetTotal = 0;
  let stornoGrossTotal = 0;
  let stornoCount = 0;

  for (const e of events) {
    const net = Number(e.amount_net) || 0;
    const tax = Number(e.tax_amount) || 0;
    const gross = Number(e.amount_gross) || 0;
    netTotal += net;
    taxTotal += tax;
    grossTotal += gross;
    if (isStornoEvent(e)) {
      stornoNetTotal += net;
      stornoGrossTotal += gross;
      stornoCount += 1;
    }
  }

  return {
    count: events.length,
    netTotal: Math.round(netTotal * 100) / 100,
    taxTotal: Math.round(taxTotal * 100) / 100,
    grossTotal: Math.round(grossTotal * 100) / 100,
    stornoNetTotal: Math.round(stornoNetTotal * 100) / 100,
    stornoGrossTotal: Math.round(stornoGrossTotal * 100) / 100,
    stornoCount,
  };
}

export function exportStatusLabel(status: string): string {
  switch (status) {
    case "exported": return "Exportiert";
    case "blocked": return "Gesperrt";
    default: return "Offen";
  }
}

export function buildRevenueCsvRows(
  events: FibuEventLike[],
  invoiceLookup: Record<string, InvoiceMetadata> = {},
): string[][] {
  const summary = summarizeRevenueEvents(events);
  return [
    REVENUE_TABLE_CSV_HEADERS,
    ...events.map((e) => {
      const baseRefId = resolveBaseReferenceId(e.source_reference_id);
      const inv = baseRefId ? invoiceLookup[baseRefId] : null;
      const meta = e.metadata as Record<string, unknown> | null | undefined;
      const beleg = inv?.invoice_number ?? String(meta?.hfx_invoice_number ?? e.source_reference_id ?? e.id.slice(0, 8).toUpperCase());
      const kunde = inv?.customer_name ?? String(meta?.customer_name ?? e.description ?? "–");
      const art = EVENT_TYPE_LABELS[e.event_type] ?? e.event_type;
      return [
        formatGermanDate(e.occurred_at),
        beleg,
        kunde,
        art,
        isStornoEvent(e) ? "Storno-Gegenbuchung" : "Erlös",
        formatGermanDecimal(e.amount_net),
        formatGermanDecimal(e.tax_amount),
        formatGermanDecimal(e.amount_gross),
        exportStatusLabel(e.export_status),
      ];
    }),
    [
      "Summe",
      `${summary.count} Vorfälle`,
      "",
      "",
      "",
      formatGermanDecimal(summary.netTotal),
      formatGermanDecimal(summary.taxTotal),
      formatGermanDecimal(summary.grossTotal),
      "",
    ],
  ];
}