import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { Resend } from "npm:resend@4.0.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireActiveRole } from "../_shared/auth.ts";
import { createCommissionMonthlyReportHandler } from "./handler.ts";

const handler = createCommissionMonthlyReportHandler({
  corsHeaders,
  authenticateCron: authenticateCronRequest,
  requireAdmin: (req) => requireActiveRole(req, ["admin"], corsHeaders),
  createAdminClient: () => {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Server configuration error");
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  },
  sendMail: async (mailParams) => {
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) throw new Error("RESEND_API_KEY ist nicht konfiguriert.");
    const resend = new Resend(resendApiKey);
    const { error: mailErr } = await resend.emails.send({
      from: "HFX Sales Portal <noreply@hfx-honorarfuchs.de>",
      to: mailParams.to,
      subject: mailParams.subject,
      html: mailParams.html,
      attachments: mailParams.attachments,
    });
    if (mailErr) throw new Error(mailErr.message || "E-Mail-Versand fehlgeschlagen");
  },
});

Deno.serve(handler);