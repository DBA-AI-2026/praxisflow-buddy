import {
  normalizeUmsatzInvoiceRow,
  normalizeUmsatzOverviewRow,
  summarizeUmsatzRows,
  type UmsatzInvoiceRow,
  type UmsatzOverviewRow,
  type UmsatzTotals,
} from "../_shared/umsatzReport.ts";

export const DEFAULT_UMSATZ_REPORT_RECIPIENTS = [
  "wierskeiser@carecapital.de",
  "herffs@carecapital.de",
  "clement@carecapital.de",
  "dbarth@carecapital.de",
] as const;

const GERMAN_MONTHS = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface UmsatzMailAttachment {
  filename: string;
  content: string;
}

export interface UmsatzMonthlyReportDeps {
  corsHeaders?: Record<string, string>;
  authenticateCron: (req: Request) => Response | null;
  requireAdmin: (req: Request) => Promise<{ userId: string; email: string | null; admin: any } | Response>;
  createAdminClient: () => any;
  buildExcel: (
    overviewRows: UmsatzOverviewRow[],
    invoiceRows: UmsatzInvoiceRow[],
  ) => Promise<ArrayBuffer | Uint8Array>;
  sendMail: (params: {
    to: string[];
    subject: string;
    text: string;
    attachments: UmsatzMailAttachment[];
  }) => Promise<void>;
  now?: () => Date;
}

export interface UmsatzReportPeriod {
  periodKey: string;
  monthLabel: string;
  ytdFrom: string;
  prevMonthFrom: string;
  prevMonthTo: string;
  lastDayGerman: string;
  attachmentFilename: string;
}

export function parseUmsatzRecipients(input: unknown): string[] {
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v ?? ""))
    : typeof input === "string"
      ? input.split(/[,;\n]+/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function getBerlinDateTimeParts(now: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

export function isAutoSendWindow(now: Date): boolean {
  const { day, hour } = getBerlinDateTimeParts(now);
  return day === 5 && hour === 7;
}

export function getPreviousMonthReportPeriod(now: Date): UmsatzReportPeriod {
  const { year, month } = getBerlinDateTimeParts(now);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const mm = String(prevMonth).padStart(2, "0");
  const dd = String(lastDay).padStart(2, "0");
  const periodKey = `${prevYear}-${mm}`;
  const monthName = GERMAN_MONTHS[prevMonth - 1] ?? mm;
  const ytdFrom = `${prevYear}-01-01`;
  const prevMonthFrom = `${prevYear}-${mm}-01`;
  const prevMonthTo = `${prevYear}-${mm}-${dd}`;
  return {
    periodKey,
    monthLabel: `${monthName} ${prevYear}`,
    ytdFrom,
    prevMonthFrom,
    prevMonthTo,
    lastDayGerman: `${dd}.${mm}.${prevYear}`,
    attachmentFilename: `HFX_Umsaetze_${ytdFrom}_${prevMonthTo}.xlsx`,
  };
}

const fmtEurDe = (n: number) =>
  `${(Number(n) || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const fmtIntDe = (n: number) => Math.round(Number(n) || 0).toLocaleString("de-DE");

export function buildUmsatzMonthlyMail(params: {
  monthLabel: string;
  lastDayGerman: string;
  monthTotals: UmsatzTotals;
  ytdTotals: UmsatzTotals;
}): { subject: string; text: string } {
  const { monthLabel, lastDayGerman, monthTotals, ytdTotals } = params;
  const subject = `HFX Umsätze ${monthLabel} – Monatsbericht`;
  const text = [
    "Guten Tag,",
    "",
    `anbei der Umsatzbericht für ${monthLabel}.`,
    "",
    monthLabel,
    `Umsatz netto: ${fmtEurDe(monthTotals.umsatz_netto)}`,
    `Vereinnahmt: ${fmtEurDe(monthTotals.vereinnahmt_brutto)}`,
    `Offen: ${fmtEurDe(monthTotals.offen_brutto)}`,
    `Provision angelegt: ${fmtEurDe(monthTotals.prov_angelegt)} · ausgezahlt: ${fmtEurDe(monthTotals.prov_ausgezahlt)}`,
    `Verträge aktiv: ${fmtIntDe(monthTotals.vertraege_aktiv)} · neu: ${fmtIntDe(monthTotals.vertraege_neu)} · gekündigt: ${fmtIntDe(monthTotals.vertraege_gekuendigt)}`,
    "",
    `Laufendes Jahr (01.01.–${lastDayGerman})`,
    `Umsatz netto: ${fmtEurDe(ytdTotals.umsatz_netto)}`,
    `Vereinnahmt: ${fmtEurDe(ytdTotals.vereinnahmt_brutto)}`,
    `Provision angelegt: ${fmtEurDe(ytdTotals.prov_angelegt)} · ausgezahlt: ${fmtEurDe(ytdTotals.prov_ausgezahlt)}`,
    "",
    "Details je AD und Monat stehen in der Excel-Datei im Anhang und live im HFX-Dashboard unter „Umsätze“:",
    "https://sales.hfx-honorarfuchs.de/umsaetze",
    "",
    "Diese Mail wird automatisch am 5. jedes Monats versendet.",
  ].join("\n");
  return { subject, text };
}

function bytesToBase64(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (String(e.code ?? "") === "23505") return true;
  return /duplicate key|unique constraint/i.test(String(e.message ?? ""));
}

export function createUmsatzMonthlyReportHandler(deps: UmsatzMonthlyReportDeps) {
  const headers = deps.corsHeaders ?? {};

  return async (req: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, "Content-Type": "application/json" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const now = (deps.now ?? (() => new Date()))();
    const isCron = deps.authenticateCron(req) === null;

    let db: any;
    let mode: "auto" | "preview";
    let triggeredBy: string | null = null;
    let recipients: string[] = [];

    if (isCron) {
      if (!isAutoSendWindow(now)) {
        return json({
          ok: true,
          skipped: true,
          reason: "outside_schedule_window",
        });
      }
      mode = "auto";
      db = deps.createAdminClient();
    } else {
      const adminAuth = await deps.requireAdmin(req);
      if (adminAuth instanceof Response) return adminAuth;
      mode = "preview";
      db = adminAuth.admin;
      triggeredBy = adminAuth.userId;

      recipients = parseUmsatzRecipients(adminAuth.email);
      if (recipients.length === 0) {
        const { data: profile } = await db
          .from("profiles")
          .select("email")
          .eq("user_id", adminAuth.userId)
          .maybeSingle();
        recipients = parseUmsatzRecipients(profile?.email);
      }
      if (recipients.length === 0) {
        return json({ error: "Keine gültige E-Mail-Adresse für den angemeldeten Admin gefunden." }, 400);
      }
      recipients = [recipients[0]];
    }

    const period = getPreviousMonthReportPeriod(now);

    if (mode === "auto") {
      const { data: settingRow, error: settingErr } = await db
        .from("app_settings")
        .select("value")
        .eq("key", "umsatz_report_settings")
        .maybeSingle();
      if (settingErr) {
        return json({ error: settingErr.message || "Empfänger konnten nicht geladen werden." }, 500);
      }
      const configured = parseUmsatzRecipients((settingRow?.value as Record<string, unknown> | null)?.recipients);
      recipients = configured.length > 0 ? configured : [...DEFAULT_UMSATZ_REPORT_RECIPIENTS];
    }

    const { data: dispatchRow, error: reserveErr } = await db
      .from("umsatz_report_dispatches")
      .insert({
        period_key: period.periodKey,
        mode,
        recipients,
        status: "reserved",
        triggered_by: triggeredBy,
      })
      .select("id")
      .single();

    if (reserveErr) {
      if (mode === "auto" && isUniqueViolation(reserveErr)) {
        return json({
          ok: true,
          skipped: true,
          reason: "already_reserved",
          period_key: period.periodKey,
        });
      }
      return json({ error: reserveErr.message || "Versand konnte nicht reserviert werden." }, 500);
    }

    const dispatchId = dispatchRow.id as string;

    try {
      const [overviewRes, invoicesRes] = await Promise.all([
        db.rpc("get_umsatz_uebersicht_system", {
          p_from: period.ytdFrom,
          p_to: period.prevMonthTo,
        }),
        db.rpc("get_umsatz_rechnungen_system", {
          p_from: period.ytdFrom,
          p_to: period.prevMonthTo,
        }),
      ]);
      if (overviewRes.error) throw new Error(overviewRes.error.message || "Umsatzübersicht konnte nicht geladen werden.");
      if (invoicesRes.error) throw new Error(invoicesRes.error.message || "Rechnungen konnten nicht geladen werden.");

      const ytdOverview = ((overviewRes.data ?? []) as Record<string, unknown>[]).map(normalizeUmsatzOverviewRow);
      const ytdInvoices = ((invoicesRes.data ?? []) as Record<string, unknown>[]).map(normalizeUmsatzInvoiceRow);
      const monthOverview = ytdOverview.filter((row) => row.monat === period.periodKey);

      const monthTotals = summarizeUmsatzRows(monthOverview);
      const ytdTotals = summarizeUmsatzRows(ytdOverview);

      const excelBuffer = await deps.buildExcel(ytdOverview, ytdInvoices);
      const mail = buildUmsatzMonthlyMail({
        monthLabel: period.monthLabel,
        lastDayGerman: period.lastDayGerman,
        monthTotals,
        ytdTotals,
      });

      await deps.sendMail({
        to: recipients,
        subject: mail.subject,
        text: mail.text,
        attachments: [
          {
            filename: period.attachmentFilename,
            content: bytesToBase64(excelBuffer),
          },
        ],
      });

      const { error: sentErr } = await db
        .from("umsatz_report_dispatches")
        .update({
          status: "sent",
          sent_at: now.toISOString(),
          error: null,
        })
        .eq("id", dispatchId);
      if (sentErr) {
        console.error("[umsatz-monthly-report] failed to mark sent:", sentErr);
      }

      return json({
        ok: true,
        mode,
        period_key: period.periodKey,
        month_label: period.monthLabel,
        recipients,
        filename: period.attachmentFilename,
        month_totals: monthTotals,
        ytd_totals: ytdTotals,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      try {
        await db
          .from("umsatz_report_dispatches")
          .update({
            status: "failed",
            error: errMsg,
          })
          .eq("id", dispatchId);
      } catch (updateErr) {
        console.error("[umsatz-monthly-report] failed to mark failed:", updateErr);
      }
      console.error("[umsatz-monthly-report] error:", errMsg);
      return json({ error: errMsg }, 500);
    }
  };
}