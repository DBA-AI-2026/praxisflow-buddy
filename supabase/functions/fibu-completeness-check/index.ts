import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { Resend } from "npm:resend@4.0.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";

interface CompletenessResult {
  invoices_without_revenue_event: number;
  paid_invoices_without_payment_event: number;
  storno_without_original: number;
  missing_revenue_invoice_numbers: string[];
  missing_payment_invoice_numbers: string[];
  missing_original_storno_numbers: string[];
  checked_at: string;
}

const esc = (s: string) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Runs on the 1st of every month at 07:00 UTC (1 hour after auto-invoice at 06:00 UTC).
// Sends an email to active admins ONLY when at least one completeness counter is > 0.
Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const denied = authenticateCronRequest(req);
  if (denied) {
    return new Response(denied.body, {
      status: denied.status,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  try {
    const text = await req.text();
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length) {
      return json({ error: "Expected an empty JSON object" }, 400);
    }
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "Server configuration error" }, 500);

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { data, error } = await db.rpc("get_fibu_completeness_check");
    if (error || !data) {
      console.error("[fibu-completeness-check] rpc failed:", error?.message ?? "empty result");
      return json({ error: "Completeness check failed" }, 500);
    }

    const result = data as CompletenessResult;
    const totalDeviations =
      Number(result.invoices_without_revenue_event || 0) +
      Number(result.paid_invoices_without_payment_event || 0) +
      Number(result.storno_without_original || 0);

    if (totalDeviations === 0) {
      console.log("[fibu-completeness-check] OK – all 3 counters at 0, no email sent.");
      return json({ ok: true, mail_sent: false, result });
    }

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      console.error("[fibu-completeness-check] Deviation detected but RESEND_API_KEY missing");
      return json({ ok: false, mail_sent: false, error: "Email not configured", result }, 500);
    }

    const { data: adminRoles, error: rolesError } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "admin")
      .eq("is_active", true);
    if (rolesError) throw rolesError;

    const adminUserIds = (adminRoles || []).map((r: { user_id: string }) => r.user_id);
    const recipients = new Set<string>();
    if (adminUserIds.length > 0) {
      const { data: profiles, error: profilesError } = await db
        .from("profiles")
        .select("email")
        .in("user_id", adminUserIds);
      if (profilesError) throw profilesError;
      for (const p of profiles || []) {
        const email = typeof p.email === "string" ? p.email.trim() : "";
        if (email) recipients.add(email);
      }
    }

    const toList = Array.from(recipients);
    if (toList.length === 0) {
      console.error("[fibu-completeness-check] Deviation detected but no active admin emails found");
      return json({ ok: false, mail_sent: false, error: "No admin recipients", result }, 500);
    }

    const formatRefs = (items: string[] | undefined) =>
      items && items.length > 0 ? `<br><span style="font-size:12px;color:#666;">Betroffen: ${esc(items.join(", "))}</span>` : "";

    const resend = new Resend(resendApiKey);
    const sendRes = await resend.emails.send({
      from: "HFX Sales Portal <noreply@hfx-honorarfuchs.de>",
      reply_to: "info@hfx-honorarfuchs.de",
      to: toList,
      subject: `[FiBu-Vollständigkeit] Abweichung erkannt (${totalDeviations} offen)`,
      html: `
        <p>Die monatliche FiBu-Vollständigkeitsprüfung hat mindestens eine Abweichung festgestellt (Soll: überall 0):</p>
        <ul>
          <li><strong>Rechnungen ohne Erlös-Vorfall:</strong> ${Number(result.invoices_without_revenue_event || 0)} (Soll: 0)${formatRefs(result.missing_revenue_invoice_numbers)}</li>
          <li><strong>Bezahlte Rechnungen ohne Zahlungsvorfall:</strong> ${Number(result.paid_invoices_without_payment_event || 0)} (Soll: 0)${formatRefs(result.missing_payment_invoice_numbers)}</li>
          <li><strong>Storno-Gegenbuchungen ohne Original:</strong> ${Number(result.storno_without_original || 0)} (Soll: 0)${formatRefs(result.missing_original_storno_numbers)}</li>
        </ul>
        <p style="font-size:12px;color:#666;">Prüfzeitpunkt (UTC): ${esc(result.checked_at || new Date().toISOString())}. Details sind in der Buchhaltung im Reiter „Geschäftsvorfälle“ im Bereich „Vollständigkeit“ einsehbar.</p>
      `,
    });

    if ((sendRes as any)?.error) {
      console.error("[fibu-completeness-check] Resend error:", (sendRes as any).error);
      return json({ ok: false, mail_sent: false, error: "Email delivery failed", result }, 500);
    }

    console.log(`[fibu-completeness-check] Deviation mail sent to ${toList.length} admin(s).`);
    return json({ ok: true, mail_sent: true, recipients_count: toList.length, result });
  } catch (err) {
    console.error("[fibu-completeness-check] fatal:", err);
    return json({ error: "Completeness check failed" }, 500);
  }
});