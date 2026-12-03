import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { Resend } from "npm:resend@4.0.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireActiveRole } from "../_shared/auth.ts";
import {
  createContractLifecycleSweepHandler,
  parseQodiaAutoCancelEnabled,
  type CancelInvokeResult,
} from "./handler.ts";

// Once daily at 12:00 UTC. On the 1st this MUST follow auto-invoice (06:00 UTC),
// otherwise the final month can disappear from billing. Six hours is only a
// buffer, NOT a check that billing succeeded; revisit before a paid cancellation.
const handler = createContractLifecycleSweepHandler({
  corsHeaders,
  // Fail closed: only the exact opt-in value enables real provider cancellations.
  isQodiaAutoCancelEnabled: () => parseQodiaAutoCancelEnabled(Deno.env.get("QODIA_AUTO_CANCEL_ENABLED")),
  authenticateCron: authenticateCronRequest,
  isServiceRole: (req) => {
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    return key !== "" && (req.headers.get("Authorization") ?? "") === `Bearer ${key}`;
  },
  requireAdmin: (req) => requireActiveRole(req, ["admin"], corsHeaders),
  createAdminClient: () => {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Server configuration error");
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  },
  invokeCancelSubscription: async ({ contractId, dryRun }): Promise<CancelInvokeResult> => {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Server configuration error");
    const res = await fetch(`${url}/functions/v1/qodia-cancel-subscription`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(dryRun ? { contractId, dryRun: true } : { contractId }),
    });
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    return {
      ok: res.ok,
      httpStatus: res.status,
      status: typeof body.status === "string" ? body.status : undefined,
      detail: typeof body.detail === "string" ? body.detail : undefined,
      error: typeof body.error === "string" ? body.error : undefined,
      email: typeof body.email === "string" ? body.email : null,
      endDate: typeof body.endDate === "string" ? body.endDate : null,
      mapping: typeof body.mapping === "string" ? body.mapping : undefined,
      statusWrite: body.statusWrite === true,
      providerCalled: body.providerCalled === true,
    };
  },
  sendAlertMail: async ({ to, subject, html }) => {
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) throw new Error("RESEND_API_KEY ist nicht konfiguriert.");
    const resend = new Resend(resendApiKey);
    const { error } = await resend.emails.send({
      from: "HFX Sales Portal <noreply@hfx-honorarfuchs.de>",
      to,
      subject,
      html,
    });
    if (error) throw new Error(error.message || "E-Mail-Versand fehlgeschlagen");
  },
});

Deno.serve(handler);