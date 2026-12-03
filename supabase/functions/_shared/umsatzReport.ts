export interface UmsatzOverviewRow {
  sales_partner_id: string | null;
  ad_name: string;
  rolle: string;
  regional_lead_id: string | null;
  regional_lead_name: string | null;
  monat: string;
  umsatz_netto: number;
  umsatz_brutto: number;
  davon_grundgebuehr_netto: number;
  davon_nutzung_netto: number;
  davon_sonstige_netto: number;
  storno_netto: number;
  vereinnahmt_brutto: number;
  erstattet_brutto: number;
  offen_brutto: number;
  vertraege_aktiv: number;
  vertraege_neu: number;
  vertraege_gekuendigt: number;
  anz_rechnungen: number;
  prov_angelegt: number;
  prov_ausstehend: number;
  prov_freigegeben: number;
  prov_ausgezahlt: number;
  provisionsquote: number;
}

export interface UmsatzInvoiceRow {
  invoice_id: string | null;
  rechnungsnr: string;
  datum: string;
  kundennr: string | null;
  kunde: string;
  produkt: string | null;
  sales_partner_id: string | null;
  ad_name: string;
  typ: string;
  status: string;
  grundgebuehr_netto: number;
  nutzung_netto: number;
  netto: number;
  brutto: number;
  bezahlt_am: string | null;
  erstattet_am: string | null;
  provision_angelegt: number;
}

export interface UmsatzTotals {
  umsatz_netto: number;
  umsatz_brutto: number;
  davon_grundgebuehr_netto: number;
  davon_nutzung_netto: number;
  davon_sonstige_netto: number;
  storno_netto: number;
  vereinnahmt_brutto: number;
  erstattet_brutto: number;
  offen_brutto: number;
  vertraege_aktiv: number;
  vertraege_neu: number;
  vertraege_gekuendigt: number;
  anz_rechnungen: number;
  prov_angelegt: number;
  prov_ausstehend: number;
  prov_freigegeben: number;
  prov_ausgezahlt: number;
  provisionsquote: number;
}

export interface UmsatzSummaryRow extends UmsatzTotals {
  key: string;
  label: string;
  subtitle: string;
  sales_partner_id: string | null;
  regional_lead_id: string | null;
  memberIds: string[];
  unassigned: boolean;
}

export interface UmsatzMonthRow {
  monat: string;
  grundgebuehr: number;
  nutzung: number;
  sonstige: number;
  umsatz_netto: number;
  vereinnahmt: number;
}

export type UmsatzCellType = "text" | "currency" | "integer" | "percent" | "date" | "datetime";
export type UmsatzCellValue = string | number | Date | null;

export interface UmsatzReportColumn {
  key: string;
  header: string;
  type: UmsatzCellType;
  width?: number;
}

export interface UmsatzReportSheet {
  name: "Übersicht" | "Rechnungen";
  columns: UmsatzReportColumn[];
  rows: Record<string, UmsatzCellValue>[];
}

export interface UmsatzReportDefinition {
  sheets: UmsatzReportSheet[];
  totals: UmsatzTotals;
}

const numberFields = [
  "umsatz_netto", "umsatz_brutto", "davon_grundgebuehr_netto", "davon_nutzung_netto",
  "davon_sonstige_netto", "storno_netto", "vereinnahmt_brutto", "erstattet_brutto",
  "offen_brutto", "vertraege_aktiv", "vertraege_neu", "vertraege_gekuendigt",
  "anz_rechnungen", "prov_angelegt", "prov_ausstehend", "prov_freigegeben", "prov_ausgezahlt",
] as const;

type SumField = typeof numberFields[number];
type NumericTotals = Omit<UmsatzTotals, "provisionsquote">;

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const asNumber = (value: unknown) => Number(value) || 0;

export function normalizeUmsatzOverviewRow(row: Record<string, unknown>): UmsatzOverviewRow {
  const normalized = { ...row } as unknown as UmsatzOverviewRow;
  for (const key of [...numberFields, "provisionsquote"] as const) {
    normalized[key] = asNumber(row[key]);
  }
  return normalized;
}

export function normalizeUmsatzInvoiceRow(row: Record<string, unknown>): UmsatzInvoiceRow {
  return {
    ...(row as unknown as UmsatzInvoiceRow),
    grundgebuehr_netto: asNumber(row.grundgebuehr_netto),
    nutzung_netto: asNumber(row.nutzung_netto),
    netto: asNumber(row.netto),
    brutto: asNumber(row.brutto),
    provision_angelegt: asNumber(row.provision_angelegt),
  };
}

function emptyNumericTotals(): NumericTotals {
  return {
    umsatz_netto: 0,
    umsatz_brutto: 0,
    davon_grundgebuehr_netto: 0,
    davon_nutzung_netto: 0,
    davon_sonstige_netto: 0,
    storno_netto: 0,
    vereinnahmt_brutto: 0,
    erstattet_brutto: 0,
    offen_brutto: 0,
    vertraege_aktiv: 0,
    vertraege_neu: 0,
    vertraege_gekuendigt: 0,
    anz_rechnungen: 0,
    prov_angelegt: 0,
    prov_ausstehend: 0,
    prov_freigegeben: 0,
    prov_ausgezahlt: 0,
  };
}

export function summarizeUmsatzRows(rows: UmsatzOverviewRow[]): UmsatzTotals {
  const totals = emptyNumericTotals();
  const latestMonth = rows.reduce((latest, row) => row.monat > latest ? row.monat : latest, "");

  for (const row of rows) {
    for (const key of numberFields) {
      if (key === "vertraege_aktiv") continue;
      totals[key] += asNumber(row[key]);
    }
    if (row.monat === latestMonth) totals.vertraege_aktiv += asNumber(row.vertraege_aktiv);
  }

  for (const key of numberFields) {
    totals[key] = key.startsWith("vertraege_") || key === "anz_rechnungen"
      ? Math.round(totals[key])
      : round2(totals[key]);
  }

  return {
    ...totals,
    provisionsquote: totals.umsatz_netto === 0 ? 0 : totals.prov_angelegt / totals.umsatz_netto,
  };
}

export function aggregateUmsatzRows(
  rows: UmsatzOverviewRow[],
  mode: "ad" | "team",
): UmsatzSummaryRow[] {
  const groups = new Map<string, UmsatzOverviewRow[]>();

  for (const row of rows) {
    const key = mode === "ad"
      ? `${row.sales_partner_id ?? "ohne"}:${row.rolle}`
      : row.regional_lead_id ?? (row.sales_partner_id === null ? "ohne" : `einzeln:${row.sales_partner_id}:${row.rolle}`);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  return Array.from(groups.entries()).map(([key, groupRows]) => {
    const first = groupRows[0];
    const unassigned = mode === "ad"
      ? first.sales_partner_id === null
      : first.regional_lead_id === null && first.sales_partner_id === null;
    const label = mode === "ad"
      ? first.ad_name || "ohne Zuordnung"
      : first.regional_lead_name || (unassigned ? "ohne Zuordnung" : "ohne Team");
    const memberIds = Array.from(new Set(
      groupRows.map((row) => row.sales_partner_id).filter((id): id is string => Boolean(id)),
    ));

    return {
      key,
      label,
      subtitle: mode === "ad" ? first.rolle : `${memberIds.length} zugeordnete AD`,
      sales_partner_id: mode === "ad" ? first.sales_partner_id : null,
      regional_lead_id: first.regional_lead_id,
      memberIds,
      unassigned,
      ...summarizeUmsatzRows(groupRows),
    };
  }).sort((a, b) => a.label.localeCompare(b.label, "de") || a.subtitle.localeCompare(b.subtitle, "de"));
}

export function buildUmsatzMonthlyRows(rows: UmsatzOverviewRow[]): UmsatzMonthRow[] {
  const months = new Map<string, UmsatzMonthRow>();
  for (const row of rows) {
    const month = months.get(row.monat) ?? {
      monat: row.monat,
      grundgebuehr: 0,
      nutzung: 0,
      sonstige: 0,
      umsatz_netto: 0,
      vereinnahmt: 0,
    };
    month.grundgebuehr += asNumber(row.davon_grundgebuehr_netto);
    month.nutzung += asNumber(row.davon_nutzung_netto);
    month.sonstige += asNumber(row.davon_sonstige_netto);
    month.umsatz_netto += asNumber(row.umsatz_netto);
    month.vereinnahmt += asNumber(row.vereinnahmt_brutto);
    months.set(row.monat, month);
  }
  return Array.from(months.values()).sort((a, b) => a.monat.localeCompare(b.monat)).map((row) => ({
    ...row,
    grundgebuehr: round2(row.grundgebuehr),
    nutzung: round2(row.nutzung),
    sonstige: round2(row.sonstige),
    umsatz_netto: round2(row.umsatz_netto),
    vereinnahmt: round2(row.vereinnahmt),
  }));
}

const overviewColumns: UmsatzReportColumn[] = [
  { key: "ad", header: "AD", type: "text", width: 26 },
  { key: "rolle", header: "Rolle", type: "text", width: 18 },
  { key: "team", header: "Regionalleiter-Team", type: "text", width: 26 },
  { key: "monat", header: "Monat", type: "text", width: 12 },
  { key: "umsatz_netto", header: "Umsatz netto", type: "currency", width: 17 },
  { key: "umsatz_brutto", header: "Umsatz brutto", type: "currency", width: 17 },
  { key: "davon_grundgebuehr_netto", header: "Grundgebühr netto", type: "currency", width: 19 },
  { key: "davon_nutzung_netto", header: "Nutzung netto", type: "currency", width: 17 },
  { key: "davon_sonstige_netto", header: "Sonstige netto", type: "currency", width: 17 },
  { key: "storno_netto", header: "davon Stornos netto", type: "currency", width: 20 },
  { key: "vereinnahmt_brutto", header: "Vereinnahmt brutto", type: "currency", width: 20 },
  { key: "offen_brutto", header: "Offen brutto", type: "currency", width: 17 },
  { key: "erstattet_brutto", header: "Erstattet brutto", type: "currency", width: 17 },
  { key: "vertraege_aktiv", header: "Verträge aktiv (Monatsende)", type: "integer", width: 25 },
  { key: "vertraege_neu", header: "Verträge neu", type: "integer", width: 15 },
  { key: "vertraege_gekuendigt", header: "Verträge gekündigt", type: "integer", width: 20 },
  { key: "anz_rechnungen", header: "Anzahl Rechnungen", type: "integer", width: 20 },
  { key: "prov_angelegt", header: "Provision angelegt", type: "currency", width: 19 },
  { key: "prov_ausstehend", header: "Provision ausstehend", type: "currency", width: 20 },
  { key: "prov_freigegeben", header: "Provision freigegeben", type: "currency", width: 21 },
  { key: "prov_ausgezahlt", header: "Provision ausgezahlt", type: "currency", width: 20 },
  { key: "provisionsquote", header: "Provisionsquote", type: "percent", width: 18 },
];

const invoiceColumns: UmsatzReportColumn[] = [
  { key: "invoice_id", header: "Rechnungs-ID", type: "text", width: 38 },
  { key: "rechnungsnr", header: "Rechnungsnr.", type: "text", width: 20 },
  { key: "datum", header: "Datum", type: "date", width: 14 },
  { key: "kundennr", header: "Kundennr.", type: "text", width: 20 },
  { key: "kunde", header: "Kunde", type: "text", width: 30 },
  { key: "produkt", header: "Produkt", type: "text", width: 24 },
  { key: "sales_partner_id", header: "AD-ID", type: "text", width: 38 },
  { key: "ad_name", header: "AD", type: "text", width: 26 },
  { key: "typ", header: "Typ", type: "text", width: 16 },
  { key: "status", header: "Status", type: "text", width: 20 },
  { key: "grundgebuehr_netto", header: "Grundgebühr netto", type: "currency", width: 19 },
  { key: "nutzung_netto", header: "Nutzung netto", type: "currency", width: 17 },
  { key: "netto", header: "Netto", type: "currency", width: 17 },
  { key: "brutto", header: "Brutto", type: "currency", width: 17 },
  { key: "bezahlt_am", header: "Bezahlt am", type: "datetime", width: 20 },
  { key: "erstattet_am", header: "Erstattet am", type: "datetime", width: 20 },
  { key: "provision_angelegt", header: "Provision angelegt", type: "currency", width: 19 },
];

function dateValue(value: string | null, dateOnly = false): Date | null {
  if (!value) return null;
  const date = new Date(dateOnly && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function buildUmsatzReport(
  overviewRows: UmsatzOverviewRow[],
  invoiceRows: UmsatzInvoiceRow[],
): UmsatzReportDefinition {
  const totals = summarizeUmsatzRows(overviewRows);
  const overviewData = overviewRows.map((row) => ({
    ad: row.ad_name,
    rolle: row.rolle,
    team: row.regional_lead_name,
    monat: row.monat,
    ...Object.fromEntries(numberFields.map((key) => [key, asNumber(row[key])])),
    provisionsquote: asNumber(row.provisionsquote),
  }));
  const totalRow: Record<string, UmsatzCellValue> = {
    ad: "Gesamt",
    rolle: null,
    team: null,
    monat: null,
    ...Object.fromEntries(numberFields.map((key) => [key, totals[key]])),
    provisionsquote: totals.provisionsquote,
  };

  const invoiceData = invoiceRows.map((row) => ({
    ...row,
    datum: dateValue(row.datum, true),
    bezahlt_am: dateValue(row.bezahlt_am),
    erstattet_am: dateValue(row.erstattet_am),
  }));

  return {
    totals,
    sheets: [
      { name: "Übersicht", columns: overviewColumns, rows: [...overviewData, totalRow] },
      { name: "Rechnungen", columns: invoiceColumns, rows: invoiceData },
    ],
  };
}

export type UmsatzPeriodMode = "month" | "quarter" | "year" | "custom";

export function getBerlinCalendarDate(now: Date = new Date()): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
  };
}

export function getUmsatzPeriodRange(
  mode: Exclude<UmsatzPeriodMode, "custom">,
  now: Date = new Date(),
): { from: string; to: string } {
  const { year, month } = getBerlinCalendarDate(now);
  const firstMonth = mode === "year" ? 1 : mode === "quarter" ? Math.floor((month - 1) / 3) * 3 + 1 : month;
  const lastMonth = mode === "year" ? 12 : mode === "quarter" ? firstMonth + 2 : month;
  const lastDay = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
  return {
    from: `${year}-${String(firstMonth).padStart(2, "0")}-01`,
    to: `${year}-${String(lastMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  };
}
