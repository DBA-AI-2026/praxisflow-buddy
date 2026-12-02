import {
  aggregateCommissionRows,
  buildDetailsCsv,
  buildSummaryCsv,
  DEFAULT_COMMISSION_REPORT_RECIPIENT,
  filterNonTestCommissions,
  formatGermanMonthLabel,
  getPreviousBerlinMonth,
  parseRecipients,
  type CommissionPayoutDetailRow,
  type CommissionSummaryRow,
  type CommissionSummaryTotals,
} from "../_shared/commissionReport.ts";

const MONTH_RE = /^\d{4}-\d{2}$/;

export interface CommissionReportMailAttachment {
  filename: string;
  content: string;
}

export interface CommissionMonthlyReportDeps {
  corsHeaders?: Record<string, string>;
  authenticateCron: (req: Request) => Response | null;
  requireAdmin: (req: Request) => Promise<{ userId: string; admin: any } | Response>;
  createAdminClient: () => any;
  sendMail: (params: {
    to: string[];
    subject: string;
    html: string;
    attachments: CommissionReportMailAttachment[];
  }) => Promise<void>;
  now?: () => Date;
}

const esc = (s: string) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmtEurDe = (n: number) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function buildHtmlBody(params: {
  monthLabel: string;
  periodMonth: string;
  mode: "scheduled" | "test" | "manual";
  reason?: string | null;
  summaries: CommissionSummaryRow[];
  totals: CommissionSummaryTotals;
}): string {
  const { monthLabel, mode, reason, summaries, totals } = params;
  const rowsHtml = summaries.length === 0
    ? `<tr><td colspan="10" style="padding:10px 8px;text-align:center;color:#6b7280;border-bottom:1px solid #e5e7eb;">Keine Provisionen im Zeitraum ${esc(monthLabel)}.</td></tr>`
    : summaries.map((s) => `
      <tr>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${esc(s.ad_name)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${esc(s.role_label)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.laufende))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.abschluss))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.nachzahlung))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.storno))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:bold;">${esc(fmtEurDe(s.gesamt))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.ausstehend))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.freigegeben))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;">${esc(fmtEurDe(s.ausgezahlt))}</td>
      </tr>
    `).join("");

  const banner = mode === "test"
    ? `<p style="padding:8px 12px;background:#fef3c7;border:1px solid #f59e0b;border-radius:4px;font-size:13px;"><strong>Testversand:</strong> Diese Nachricht wurde manuell als Testbericht ausgelöst.</p>`
    : mode === "manual"
      ? `<p style="padding:8px 12px;background:#eff6ff;border:1px solid #93c5fd;border-radius:4px;font-size:13px;"><strong>Erneuter Versand:</strong> Grund: ${esc(reason || "–")}</p>`
      : "";

  return `
    <div style="font-family:Arial,sans-serif;color:#1f2937;max-width:960px;">
      <h2 style="margin-bottom:8px;">HFX-Provisionen ${esc(monthLabel)}: Summen je AD</h2>
      ${banner}
      <p style="margin:0 0 14px;font-size:14px;">Anbei erhalten Sie die Provisionsübersicht für <strong>${esc(monthLabel)}</strong> (${totals.count} Positionen, Gesamtsumme <strong>${esc(fmtEurDe(totals.gesamt))}</strong>) inklusive der CSV-Dateien „Summen je AD“ und „Einzelpositionen“.</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;margin-bottom:16px;">
        <thead>
          <tr style="background:#f3f4f6;">
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">AD</th>
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">Rolle</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Laufende Provision</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Abschlussprovision</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Nachzahlung</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Storno-Rücknahmen</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Gesamt</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Ausstehend</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Freigegeben</th>
            <th style="padding:8px;text-align:right;border-bottom:2px solid #d1d5db;">Ausgezahlt</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr style="background:#f9fafb;font-weight:bold;">
            <td style="padding:8px;border-top:2px solid #9ca3af;" colspan="2">Gesamt</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.laufende))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.abschluss))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.nachzahlung))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.storno))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.gesamt))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.ausstehend))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.freigegeben))}</td>
            <td style="padding:8px;border-top:2px solid #9ca3af;text-align:right;">${esc(fmtEurDe(totals.ausgezahlt))}</td>
          </tr>
        </tfoot>
      </table>
      <p style="font-size:13px;color:#4b5563;">Aktuelle Übersicht: HFX-Dashboard → Buchhaltung → Provisionen</p>
    </div>
  `;
}

export function createCommissionMonthlyReportHandler(deps: CommissionMonthlyReportDeps) {
  const headers = deps.corsHeaders ?? {};
  return async (req: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, "Content-Type": "application/json" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const isCron = deps.authenticateCron(req) === null;
    let db: any;
    let triggeredBy: string | null = null;

    if (isCron) {
      db = deps.createAdminClient();
    } else {
      const adminAuth = await deps.requireAdmin(req);
      if (adminAuth instanceof Response) return adminAuth;
      db = adminAuth.admin;
      triggeredBy = adminAuth.userId;
    }

    let body: Record<string, unknown> = {};
    try {
      const text = await req.text();
      if (text) {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return json({ error: "Invalid JSON body" }, 400);
        }
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }

    const mode: "scheduled" | "test" | "manual" = isCron
      ? "scheduled"
      : body.mode === "test"
        ? "test"
        : "manual";

    const now = (deps.now ?? (() => new Date()))();
    const prev = getPreviousBerlinMonth(now);
    const periodMonth = isCron
      ? prev.periodMonth
      : typeof body.period_month === "string" && MONTH_RE.test(body.period_month.trim())
        ? body.period_month.trim()
        : prev.periodMonth;
    const monthLabel = formatGermanMonthLabel(periodMonth);
    const reason = typeof body.reason === "string" ? body.reason.trim() : null;

    if (mode === "manual" && !reason) {
      return json({ error: "Für den erneuten Versand ist ein Grund erforderlich." }, 400);
    }

    try {
      if (mode === "scheduled") {
        const { data: existing, error: checkErr } = await db
          .from("commission_report_log")
          .select("id")
          .eq("period_month", periodMonth)
          .eq("mode", "scheduled")
          .eq("status", "sent")
          .limit(1);
        if (checkErr) throw checkErr;
        if ((existing ?? []).length > 0) {
          return json({ ok: true, skipped: true, reason: "already_sent_for_month", period_month: periodMonth });
        }
      }

      let recipients: string[] = [];
      if (mode === "test") {
        const explicit = parseRecipients(body.recipient_email);
        if (explicit.length > 0) {
          recipients = explicit;
        } else if (triggeredBy) {
          const { data: prof } = await db
            .from("profiles")
            .select("email")
            .eq("user_id", triggeredBy)
            .maybeSingle();
          recipients = parseRecipients(prof?.email);
        }
        if (recipients.length === 0) {
          return json({ error: "Keine gültige Ziel-E-Mail-Adresse für den Testversand gefunden." }, 400);
        }
      } else {
        const { data: settingRow, error: settingErr } = await db
          .from("app_settings")
          .select("value")
          .eq("key", "commission_report_settings")
          .maybeSingle();
        if (settingErr) throw settingErr;
        const parsed = parseRecipients((settingRow?.value as Record<string, unknown> | null)?.recipients);
        recipients = parsed.length > 0 ? parsed : [DEFAULT_COMMISSION_REPORT_RECIPIENT];
      }

      const { data: rawPayouts, error: payoutsErr } = await db
        .from("commission_payouts")
        .select("*")
        .eq("period_month", periodMonth)
        .order("sales_partner_name", { ascending: true });
      if (payoutsErr) throw payoutsErr;

      const payoutsList = (rawPayouts ?? []) as CommissionPayoutDetailRow[];
      const invoiceIds = Array.from(new Set(payoutsList.map((p) => p.invoice_id).filter(Boolean))) as string[];
      const contractIds = Array.from(new Set(payoutsList.map((p) => p.contract_id).filter(Boolean))) as string[];

      const invoiceMap: Record<string, { invoice_number: string | null; customer_number: string | null; customer_name: string | null }> = {};
      if (invoiceIds.length > 0) {
        const { data: invs, error: invErr } = await db
          .from("invoices")
          .select("id, invoice_number, customer_number, customer_name")
          .in("id", invoiceIds);
        if (invErr) throw invErr;
        for (const inv of invs ?? []) invoiceMap[inv.id] = inv;
      }

      const contractMap: Record<string, { hfx_customer_number: string | null; customer_name: string | null }> = {};
      if (contractIds.length > 0) {
        const { data: cts, error: ctErr } = await db
          .from("contracts")
          .select("id, hfx_customer_number, customer_name")
          .in("id", contractIds);
        if (ctErr) throw ctErr;
        for (const ct of cts ?? []) contractMap[ct.id] = ct;
      }

      const enriched: CommissionPayoutDetailRow[] = payoutsList.map((p) => {
        const inv = p.invoice_id ? invoiceMap[p.invoice_id] : undefined;
        const ct = p.contract_id ? contractMap[p.contract_id] : undefined;
        return {
          ...p,
          invoice_number: inv?.invoice_number ?? null,
          customer_number: inv?.customer_number ?? ct?.hfx_customer_number ?? null,
          customer_name: inv?.customer_name ?? ct?.customer_name ?? null,
        };
      });

      const nonTest = filterNonTestCommissions(enriched);
      const { summaries, totals } = aggregateCommissionRows(nonTest, false);

      const summaryCsv = buildSummaryCsv(summaries, totals, false);
      const detailsCsv = buildDetailsCsv(nonTest);
      const subject = `HFX-Provisionen ${monthLabel}: Summen je AD`;
      const html = buildHtmlBody({ monthLabel, periodMonth, mode, reason, summaries, totals });

      const attachments: CommissionReportMailAttachment[] = [
        { filename: `HFX_Provisionen_Summen_je_AD_${periodMonth}.csv`, content: toBase64Utf8(summaryCsv) },
        { filename: `HFX_Provisionen_Einzelpositionen_${periodMonth}.csv`, content: toBase64Utf8(detailsCsv) },
      ];

      try {
        await deps.sendMail({ to: recipients, subject, html, attachments });
      } catch (mailEx) {
        const errMsg = mailEx instanceof Error ? mailEx.message : String(mailEx);
        await db.from("commission_report_log").insert({
          period_month: periodMonth,
          mode,
          recipients,
          total_amount: totals.gesamt,
          row_count: totals.count,
          status: "error",
          reason,
          error_message: errMsg,
          triggered_by: triggeredBy,
          sent_at: now.toISOString(),
        });
        return json({ error: errMsg }, 500);
      }

      await db.from("commission_report_log").insert({
        period_month: periodMonth,
        mode,
        recipients,
        total_amount: totals.gesamt,
        row_count: totals.count,
        status: "sent",
        reason,
        error_message: null,
        triggered_by: triggeredBy,
        sent_at: now.toISOString(),
      });

      return json({
        ok: true,
        mode,
        period_month: periodMonth,
        month_label: monthLabel,
        recipients,
        row_count: totals.count,
        total_amount: totals.gesamt,
        summaries: summaries.map(({ items: _items, ...rest }) => rest),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[commission-monthly-report] error:", msg);
      return json({ error: msg }, 500);
    }
  };
}