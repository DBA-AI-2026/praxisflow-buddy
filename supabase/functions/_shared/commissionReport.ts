export interface CommissionPayoutDetailRow {
  id: string;
  sales_partner_id: string;
  sales_partner_name: string;
  commission_role: string | null;
  payout_trigger: string | null;
  commission_rule_version: string | null;
  commission_type: string;
  commission_rate: number;
  commission_base_amount: number | null;
  commission_amount: number;
  period_month: string;
  status: string;
  product_name: string;
  contract_id: string | null;
  invoice_id: string | null;
  invoice_number?: string | null;
  customer_number?: string | null;
  customer_name?: string | null;
  approved_at?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
}

export interface CommissionSummaryRow {
  key: string;
  sales_partner_id: string;
  ad_name: string;
  role: string;
  role_label: string;
  period_month?: string;
  laufende: number;
  abschluss: number;
  nachzahlung: number;
  storno: number;
  gesamt: number;
  ausstehend: number;
  freigegeben: number;
  ausgezahlt: number;
  count: number;
  items: CommissionPayoutDetailRow[];
}

export interface CommissionSummaryTotals {
  laufende: number;
  abschluss: number;
  nachzahlung: number;
  storno: number;
  gesamt: number;
  ausstehend: number;
  freigegeben: number;
  ausgezahlt: number;
  count: number;
}

export const DEFAULT_COMMISSION_REPORT_RECIPIENT = "personal@carecapital.de";

const GERMAN_MONTHS = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

const ROLE_LABELS: Record<string, string> = {
  ad: "AD",
  sales_partner: "Vertriebspartner",
  partner: "Vertriebspartner",
  tippgeber: "Tippgeber",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Ausstehend",
  approved: "Freigegeben",
  paid: "Ausgezahlt",
};

const TRIGGER_LABELS: Record<string, string> = {
  usage_revenue: "Laufende Provision",
  contract_signup: "Abschlussprovision",
  milestone_revenue: "Tippgeber-Meilenstein",
};

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function isTestClusterCustomer(customerNumber?: string | null): boolean {
  if (!customerNumber) return false;
  return customerNumber.trim().toUpperCase().startsWith("HFX-I01070");
}

export function isNachzahlungRow(row: Pick<CommissionPayoutDetailRow, "commission_rule_version">): boolean {
  return String(row.commission_rule_version ?? "").trim().toUpperCase().startsWith("NACHZAHLUNG");
}

export function formatRoleLabel(role?: string | null): string {
  const key = (role ?? "ad").trim().toLowerCase();
  return ROLE_LABELS[key] ?? (role || "AD");
}

export function formatStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function formatTriggerLabel(trigger?: string | null): string {
  if (!trigger) return "–";
  return TRIGGER_LABELS[trigger] ?? trigger;
}

export function formatGermanMonthLabel(periodMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(periodMonth.trim());
  if (!match) return periodMonth;
  const monthIdx = Number(match[2]) - 1;
  const monthName = GERMAN_MONTHS[monthIdx];
  return monthName ? `${monthName} ${match[1]}` : periodMonth;
}

export function getPreviousBerlinMonth(now: Date = new Date()): { periodMonth: string; monthLabel: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? now.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === "month")?.value ?? (now.getUTCMonth() + 1));
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const periodMonth = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
  return { periodMonth, monthLabel: formatGermanMonthLabel(periodMonth) };
}

export function parseRecipients(input: unknown): string[] {
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v ?? ""))
    : typeof input === "string"
      ? input.split(/[;,\n]+/)
      : [];
  const valid = new Set<string>();
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  for (const item of rawList) {
    const cleaned = item.trim().toLowerCase();
    if (cleaned && emailRe.test(cleaned)) valid.add(cleaned);
  }
  return Array.from(valid);
}

export function filterNonTestCommissions<T extends Pick<CommissionPayoutDetailRow, "customer_number">>(rows: T[]): T[] {
  return rows.filter((r) => !isTestClusterCustomer(r.customer_number));
}

export function aggregateCommissionRows(
  rows: CommissionPayoutDetailRow[],
  groupByMonth: boolean,
): { summaries: CommissionSummaryRow[]; totals: CommissionSummaryTotals } {
  const filtered = filterNonTestCommissions(rows);
  const map = new Map<string, CommissionSummaryRow>();

  for (const row of filtered) {
    const role = (row.commission_role ?? "ad").trim().toLowerCase();
    const key = groupByMonth
      ? `${row.sales_partner_id}__${role}__${row.period_month}`
      : `${row.sales_partner_id}__${role}`;

    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        sales_partner_id: row.sales_partner_id,
        ad_name: row.sales_partner_name || "Unbekannt",
        role,
        role_label: formatRoleLabel(role),
        ...(groupByMonth ? { period_month: row.period_month } : {}),
        laufende: 0,
        abschluss: 0,
        nachzahlung: 0,
        storno: 0,
        gesamt: 0,
        ausstehend: 0,
        freigegeben: 0,
        ausgezahlt: 0,
        count: 0,
        items: [],
      };
      map.set(key, entry);
    }

    const amount = Number(row.commission_amount) || 0;
    if (amount < 0) {
      entry.storno = round2(entry.storno + amount);
    } else if (isNachzahlungRow(row)) {
      entry.nachzahlung = round2(entry.nachzahlung + amount);
    } else if (row.payout_trigger === "contract_signup") {
      entry.abschluss = round2(entry.abschluss + amount);
    } else {
      entry.laufende = round2(entry.laufende + amount);
    }

    entry.gesamt = round2(entry.gesamt + amount);
    if (row.status === "pending") entry.ausstehend = round2(entry.ausstehend + amount);
    else if (row.status === "approved") entry.freigegeben = round2(entry.freigegeben + amount);
    else if (row.status === "paid") entry.ausgezahlt = round2(entry.ausgezahlt + amount);

    entry.count += 1;
    entry.items.push(row);
  }

  const summaries = Array.from(map.values()).sort((a, b) => {
    const nameCmp = a.ad_name.localeCompare(b.ad_name, "de");
    if (nameCmp !== 0) return nameCmp;
    return (a.period_month ?? "").localeCompare(b.period_month ?? "");
  });

  const totals: CommissionSummaryTotals = summaries.reduce(
    (acc, s) => ({
      laufende: round2(acc.laufende + s.laufende),
      abschluss: round2(acc.abschluss + s.abschluss),
      nachzahlung: round2(acc.nachzahlung + s.nachzahlung),
      storno: round2(acc.storno + s.storno),
      gesamt: round2(acc.gesamt + s.gesamt),
      ausstehend: round2(acc.ausstehend + s.ausstehend),
      freigegeben: round2(acc.freigegeben + s.freigegeben),
      ausgezahlt: round2(acc.ausgezahlt + s.ausgezahlt),
      count: acc.count + s.count,
    }),
    { laufende: 0, abschluss: 0, nachzahlung: 0, storno: 0, gesamt: 0, ausstehend: 0, freigegeben: 0, ausgezahlt: 0, count: 0 },
  );

  return { summaries, totals };
}

export function fmtGermanDecimal(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  if (s.includes(";") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeGermanCsvWithBom(rows: (string | number | null | undefined)[][]): string {
  return "\uFEFF" + rows.map((r) => r.map(escapeCsvCell).join(";")).join("\r\n");
}

export function buildSummaryCsv(
  summaries: CommissionSummaryRow[],
  totals: CommissionSummaryTotals,
  includeMonth: boolean,
): string {
  const headers = includeMonth
    ? ["AD", "Monat", "Rolle", "Laufende Provision", "Abschlussprovision", "Nachzahlung", "Storno-Rücknahmen", "Gesamt", "Ausstehend", "Freigegeben", "Ausgezahlt"]
    : ["AD", "Rolle", "Laufende Provision", "Abschlussprovision", "Nachzahlung", "Storno-Rücknahmen", "Gesamt", "Ausstehend", "Freigegeben", "Ausgezahlt"];

  const dataRows = summaries.map((s) =>
    includeMonth
      ? [s.ad_name, s.period_month ?? "", s.role_label, fmtGermanDecimal(s.laufende), fmtGermanDecimal(s.abschluss), fmtGermanDecimal(s.nachzahlung), fmtGermanDecimal(s.storno), fmtGermanDecimal(s.gesamt), fmtGermanDecimal(s.ausstehend), fmtGermanDecimal(s.freigegeben), fmtGermanDecimal(s.ausgezahlt)]
      : [s.ad_name, s.role_label, fmtGermanDecimal(s.laufende), fmtGermanDecimal(s.abschluss), fmtGermanDecimal(s.nachzahlung), fmtGermanDecimal(s.storno), fmtGermanDecimal(s.gesamt), fmtGermanDecimal(s.ausstehend), fmtGermanDecimal(s.freigegeben), fmtGermanDecimal(s.ausgezahlt)],
  );

  const totalRow = includeMonth
    ? ["Gesamt", "", "", fmtGermanDecimal(totals.laufende), fmtGermanDecimal(totals.abschluss), fmtGermanDecimal(totals.nachzahlung), fmtGermanDecimal(totals.storno), fmtGermanDecimal(totals.gesamt), fmtGermanDecimal(totals.ausstehend), fmtGermanDecimal(totals.freigegeben), fmtGermanDecimal(totals.ausgezahlt)]
    : ["Gesamt", "", fmtGermanDecimal(totals.laufende), fmtGermanDecimal(totals.abschluss), fmtGermanDecimal(totals.nachzahlung), fmtGermanDecimal(totals.storno), fmtGermanDecimal(totals.gesamt), fmtGermanDecimal(totals.ausstehend), fmtGermanDecimal(totals.freigegeben), fmtGermanDecimal(totals.ausgezahlt)];

  return serializeGermanCsvWithBom([headers, ...dataRows, totalRow]);
}

export function buildDetailsCsv(items: CommissionPayoutDetailRow[]): string {
  const filtered = filterNonTestCommissions(items);
  const headers = [
    "Monat", "AD", "Rolle", "Kunde", "HFX-Nummer", "Rechnung", "Produkt",
    "Auslöser", "Regelversion", "Basis (EUR)", "Satz", "Betrag (EUR)", "Status",
  ];
  const rows = filtered.map((p) => [
    p.period_month,
    p.sales_partner_name,
    formatRoleLabel(p.commission_role),
    p.customer_name ?? "",
    p.customer_number ?? "",
    p.invoice_number ?? "",
    p.product_name,
    formatTriggerLabel(p.payout_trigger),
    p.commission_rule_version ?? "",
    p.commission_base_amount != null ? fmtGermanDecimal(Number(p.commission_base_amount)) : "",
    p.commission_type === "prozent" ? `${fmtGermanDecimal(Number(p.commission_rate))}%` : fmtGermanDecimal(Number(p.commission_rate)),
    fmtGermanDecimal(Number(p.commission_amount)),
    formatStatusLabel(p.status),
  ]);
  return serializeGermanCsvWithBom([headers, ...rows]);
}