import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { Resend } from "npm:resend@4.0.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireActiveRole } from "../_shared/auth.ts";
import {
  berlinMidnightToUtcIso,
  buildFibuCsvRows,
  findUncontieredEventTypes,
  formatGermanDate,
  getPreviousMonthPeriod,
  isCarryoverEvent,
  isExportableFibuEvent,
  nextDayIso,
  resolveBaseReferenceId,
  serializeCsvWithBom,
  type FibuEventRow,
  type InvoiceMetaRow,
} from "../_shared/fibuExport.ts";

const DEFAULT_RECIPIENT = "peters@carecapital.de";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface FibuMailExportDeps {
  authenticateCron?: (req: Request) => Response | null;
  requireAdmin?: (req: Request) => Promise<{ userId: string; admin: any } | Response>;
  createAdminClient?: () => any;
  sendMail?: (params: {
    to: string;
    subject: string;
    html: string;
    filename: string;
    csvContent: string;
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

export function createFibuMonthlyExportHandler(deps: FibuMailExportDeps = {}) {
  return async (req: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const authCron = deps.authenticateCron ?? authenticateCronRequest;
    const cronFailure = authCron(req);
    const isCron = cronFailure === null;

    let db: any;
    let changedBy: string | null = null;
    const trigger: "cron" | "manual" = isCron ? "cron" : "manual";

    if (isCron) {
      if (deps.createAdminClient) {
        db = deps.createAdminClient();
      } else {
        const url = Deno.env.get("SUPABASE_URL");
        const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (!url || !key) return json({ error: "Server configuration error" }, 500);
        db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      }
    } else {
      const adminAuth = deps.requireAdmin
        ? await deps.requireAdmin(req)
        : await requireActiveRole(req, ["admin"], corsHeaders);
      if (adminAuth instanceof Response) return adminAuth;
      db = adminAuth.admin;
      changedBy = adminAuth.userId;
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

    const now = (deps.now ?? (() => new Date()))();
    let periodFrom: string;
    let periodTo: string;
    let periodLabel: string;
    let startUtc: string;
    let endExclusiveUtc: string;

    if (isCron) {
      const prev = getPreviousMonthPeriod(now);
      periodFrom = prev.periodFrom;
      periodTo = prev.periodTo;
      periodLabel = prev.periodLabel;
      startUtc = prev.startUtc;
      endExclusiveUtc = prev.endExclusiveUtc;
    } else {
      const rawFrom = typeof body.period_from === "string" ? body.period_from.trim() : "";
      const rawTo = typeof body.period_to === "string" ? body.period_to.trim() : "";
      if (!DATE_RE.test(rawFrom) || !DATE_RE.test(rawTo) || rawFrom > rawTo) {
        return json({ error: "Ungültiger Zeitraum (period_from / period_to erforderlich, YYYY-MM-DD)." }, 400);
      }
      periodFrom = rawFrom;
      periodTo = rawTo;
      periodLabel =
        typeof body.period_label === "string" && body.period_label.trim()
          ? body.period_label.trim()
          : `${formatGermanDate(periodFrom)} – ${formatGermanDate(periodTo)}`;
      startUtc = berlinMidnightToUtcIso(periodFrom);
      endExclusiveUtc = berlinMidnightToUtcIso(nextDayIso(periodTo));
    }

    try {
      // Idempotency guard for automatic monthly cron: max 1 automatic send per period
      if (isCron) {
        const { data: existingLogs, error: logCheckErr } = await db
          .from("fibu_audit_log")
          .select("id, new_value_json")
          .eq("entity_type", "fibu_mail_export")
          .eq("action_type", "mail_sent")
          .order("changed_at", { ascending: false })
          .limit(50);
        if (logCheckErr) throw logCheckErr;

        const alreadySent = (existingLogs ?? []).some((row: { new_value_json?: Record<string, unknown> | null }) => {
          const v = row.new_value_json;
          return v?.trigger === "cron" && v?.period_from === periodFrom && v?.period_to === periodTo;
        });
        if (alreadySent) {
          return json({
            ok: true,
            skipped: true,
            reason: "already_sent_for_period",
            period_from: periodFrom,
            period_to: periodTo,
          });
        }
      }

      // Load Admin settings from app_settings
      const { data: settingRow, error: settingErr } = await db
        .from("app_settings")
        .select("value")
        .eq("key", "fibu_export_settings")
        .maybeSingle();
      if (settingErr) throw settingErr;

      const settingVal = (settingRow?.value ?? {}) as Record<string, unknown>;
      const recipientEmail =
        typeof settingVal.recipient_email === "string" && settingVal.recipient_email.trim().includes("@")
          ? settingVal.recipient_email.trim()
          : DEFAULT_RECIPIENT;
      const lockingEnabled = settingVal.locking_enabled === true;

      // Load approved, open events:
      // - Automatic monthly cron: ALL open approved events with occurred_at < endExclusiveUtc (includes Nachzügler from earlier months)
      // - Manual send: events within [startUtc, endExclusiveUtc) in Europe/Berlin time
      let eventsQuery = db
        .from("fibu_events")
        .select("*")
        .lt("occurred_at", endExclusiveUtc)
        .eq("status", "approved")
        .eq("export_status", "open")
        .order("occurred_at", { ascending: true });
      if (!isCron) {
        eventsQuery = eventsQuery.gte("occurred_at", startUtc);
      }
      const { data: rawEvents, error: eventsErr } = await eventsQuery;
      if (eventsErr) throw eventsErr;

      const exportableEvents = ((rawEvents ?? []) as FibuEventRow[]).filter(isExportableFibuEvent);

      const uncontiered = findUncontieredEventTypes(exportableEvents);
      if (uncontiered.length > 0) {
        return json({
          error: `Export abgebrochen: Unkontierte Vorgangstypen (${uncontiered.join(", ")}).`,
        }, 400);
      }

      const netTotal = Math.round(exportableEvents.reduce((s, e) => s + Number(e.amount_net), 0) * 100) / 100;
      const taxTotal = Math.round(exportableEvents.reduce((s, e) => s + Number(e.tax_amount), 0) * 100) / 100;
      const grossTotal = Math.round(exportableEvents.reduce((s, e) => s + Number(e.amount_gross), 0) * 100) / 100;

      const carryoverEvents = exportableEvents.filter((e) => isCarryoverEvent(e, startUtc));
      const carryoverNetTotal = Math.round(carryoverEvents.reduce((s, e) => s + Number(e.amount_net), 0) * 100) / 100;
      const carryoverTaxTotal = Math.round(carryoverEvents.reduce((s, e) => s + Number(e.tax_amount), 0) * 100) / 100;
      const carryoverGrossTotal = Math.round(carryoverEvents.reduce((s, e) => s + Number(e.amount_gross), 0) * 100) / 100;

      // Enrich with invoice metadata
      const invoiceIds = Array.from(
        new Set(
          exportableEvents
            .map((e) => resolveBaseReferenceId(e.source_reference_id))
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const invoiceLookup: Record<string, InvoiceMetaRow> = {};
      if (invoiceIds.length > 0) {
        const { data: invRows, error: invErr } = await db
          .from("invoices")
          .select("id, invoice_number, invoice_date, customer_number, customer_name")
          .in("id", invoiceIds);
        if (invErr) throw invErr;
        for (const inv of (invRows ?? []) as InvoiceMetaRow[]) {
          invoiceLookup[inv.id] = inv;
        }
      }

      let batchId: string | null = null;
      let batchRef = "VORSCHAU";

      if (lockingEnabled && exportableEvents.length > 0) {
        const year = now.getUTCFullYear();
        let seqNum = String(now.getTime()).slice(-6);
        try {
          const { data: seqData } = await db
            .from("fibu_export_batch_seq_view")
            .select("nextval")
            .limit(1)
            .maybeSingle();
          if (seqData?.nextval) seqNum = String(seqData.nextval).padStart(4, "0");
        } catch {
          // fallback timestamp suffix
        }
        batchRef = `HFX-EXP-${year}-${seqNum}`;

        const { data: batchRow, error: batchErr } = await db
          .from("fibu_export_batches")
          .insert({
            batch_reference: batchRef,
            export_type: "all",
            period_from: periodFrom,
            period_to: periodTo,
            exported_by: changedBy,
            record_count: exportableEvents.length,
            amount_net_total: netTotal,
            amount_gross_total: grossTotal,
            status: "pending",
          })
          .select("id")
          .single();
        if (batchErr) throw batchErr;
        batchId = batchRow.id;

        const eventIds = exportableEvents.map((e) => e.id);
        const { error: updateErr } = await db
          .from("fibu_events")
          .update({
            export_status: "exported",
            export_batch_id: batchId,
            exported_at: now.toISOString(),
          })
          .in("id", eventIds);
        if (updateErr) throw updateErr;

        const { error: completeErr } = await db
          .from("fibu_export_batches")
          .update({ status: "completed" })
          .eq("id", batchId);
        if (completeErr) throw completeErr;
      }

      const csvRows = buildFibuCsvRows(exportableEvents, batchRef, invoiceLookup, { periodStartUtc: startUtc });
      const csvContent = serializeCsvWithBom(csvRows);
      const safePeriodSlug = `${periodFrom}_${periodTo}`;
      const filename = lockingEnabled && batchId
        ? `${batchRef}_FiBu_${safePeriodSlug}.csv`
        : `VORSCHAU_FiBu_${safePeriodSlug}.csv`;

      const subject = lockingEnabled && batchId
        ? `HFX FiBu-Export ${periodLabel} (festgeschrieben, Nr. ${batchRef})`
        : `HFX FiBu-Export (Vorschau) ${periodLabel}`;

      const modeLabel = lockingEnabled && batchId
        ? `Festgeschrieben (Exportnummer ${esc(batchRef)})`
        : "Vorschau (ohne Festschreibung)";

      const carryoverHtml = carryoverEvents.length > 0
        ? `
          <h3 style="margin: 16px 0 6px; font-size: 14px;">Davon Nachträge aus früheren Monaten</h3>
          <table style="border-collapse: collapse; width: 100%; margin-bottom: 16px; background: #fffbeb;">
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #fde68a;"><strong>Anzahl Nachträge</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #fde68a;">${carryoverEvents.length}</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #fde68a;"><strong>Nachträge Netto / USt / Brutto</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #fde68a;">${esc(fmtEurDe(carryoverNetTotal))} / ${esc(fmtEurDe(carryoverTaxTotal))} / <strong>${esc(fmtEurDe(carryoverGrossTotal))}</strong></td></tr>
          </table>
        `
        : `<p style="font-size: 13px; color: #4b5563; margin: 0 0 16px;">Nachträge aus früheren Monaten: 0 (0,00 €)</p>`;

      const html = `
        <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 640px;">
          <h2 style="margin-bottom: 8px;">${esc(subject)}</h2>
          <p style="margin: 0 0 16px;">Anbei erhalten Sie den FiBu-Export als CSV-Datei (Semikolon-getrennt, UTF-8 mit BOM, Komma als Dezimaltrennzeichen).</p>
          <table style="border-collapse: collapse; width: 100%; margin-bottom: 16px;">
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Zeitraum</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;">${esc(periodLabel)} (${esc(formatGermanDate(periodFrom))} – ${esc(formatGermanDate(periodTo))})</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Modus</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;">${modeLabel}</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Anzahl Vorfälle</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;">${exportableEvents.length}</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Summe Netto</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;">${esc(fmtEurDe(netTotal))}</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Summe Umsatzsteuer</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;">${esc(fmtEurDe(taxTotal))}</td></tr>
            <tr><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>Summe Brutto</strong></td><td style="padding: 6px 8px; border-bottom: 1px solid #e5e7eb;"><strong>${esc(fmtEurDe(grossTotal))}</strong></td></tr>
          </table>
          ${carryoverHtml}
          <p style="font-size: 12px; color: #6b7280;">Dateiname: ${esc(filename)}</p>
        </div>
      `;

      const sendMail = deps.sendMail ?? (async (params) => {
        const resendApiKey = Deno.env.get("RESEND_API_KEY");
        if (!resendApiKey) throw new Error("RESEND_API_KEY ist nicht konfiguriert.");
        const resend = new Resend(resendApiKey);
        const { error: mailErr } = await resend.emails.send({
          from: "HFX Sales Portal <noreply@hfx-honorarfuchs.de>",
          to: [params.to],
          subject: params.subject,
          html: params.html,
          attachments: [
            {
              filename: params.filename,
              content: toBase64Utf8(params.csvContent),
            },
          ],
        });
        if (mailErr) throw new Error(mailErr.message || "E-Mail-Versand fehlgeschlagen");
      });

      await sendMail({ to: recipientEmail, subject, html, filename, csvContent });

      const auditPayload = {
        period_from: periodFrom,
        period_to: periodTo,
        period_label: periodLabel,
        recipient: recipientEmail,
        record_count: exportableEvents.length,
        net_total: netTotal,
        tax_total: taxTotal,
        gross_total: grossTotal,
        carryover_count: carryoverEvents.length,
        carryover_net_total: carryoverNetTotal,
        carryover_tax_total: carryoverTaxTotal,
        carryover_gross_total: carryoverGrossTotal,
        mode: lockingEnabled && batchId ? "locked" : "preview",
        trigger,
        batch_reference: batchId ? batchRef : null,
      };

      const { error: auditErr } = await db.from("fibu_audit_log").insert({
        entity_type: "fibu_mail_export",
        entity_id: batchId ?? crypto.randomUUID(),
        action_type: "mail_sent",
        new_value_json: auditPayload,
        changed_by: changedBy,
        reason: subject,
      });
      if (auditErr) {
        console.error("[fibu-monthly-export] audit log insert failed:", auditErr.message);
      }

      return json({
        ok: true,
        skipped: false,
        ...auditPayload,
        filename,
        subject,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[fibu-monthly-export] failed:", msg);
      return json({ error: msg }, 500);
    }
  };
}

if (import.meta.main) {
  Deno.serve(createFibuMonthlyExportHandler());
}