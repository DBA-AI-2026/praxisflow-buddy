import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { requireActiveRole } from "../_shared/auth.ts";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { createHubspotGoaeSyncHandler } from "./handler.ts";
import type { CaptureLeadPayload } from "./mapper.ts";
import { CAPTURE_LEAD_TIMEOUT_MS, type CaptureLeadCallOutcome } from "./evaluator.ts";

declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void;
} | undefined;

const handler = createHubspotGoaeSyncHandler({
  corsHeaders,
  authenticateCron: authenticateCronRequest,
  requireAdmin: (req) => requireActiveRole(req, ["admin"], corsHeaders),
  createAdminClient: () => {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Server configuration error");
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  },
  getHubspotServiceKey: () => Deno.env.get("HUBSPOT_SERVICE_KEY") ?? null,
  fetchHubspot: (url, init) => fetch(url, init),
  callCaptureLead: async (payload: CaptureLeadPayload): Promise<CaptureLeadCallOutcome> => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    if (!supabaseUrl) {
      return {
        httpStatus: null,
        bodyText: "",
        bodyJson: null,
        networkOrTimeoutError: "SUPABASE_URL nicht konfiguriert",
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CAPTURE_LEAD_TIMEOUT_MS);
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/capture-lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const bodyText = await res.text();
      let bodyJson: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(bodyText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          bodyJson = parsed as Record<string, unknown>;
        }
      } catch {
        bodyJson = null;
      }
      return {
        httpStatus: res.status,
        bodyText,
        bodyJson,
        networkOrTimeoutError: null,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      return {
        httpStatus: null,
        bodyText: "",
        bodyJson: null,
        networkOrTimeoutError: isAbort
          ? "Zeitüberschreitung beim Aufruf von capture-lead (45s)"
          : `Netzwerkfehler: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timer);
    }
  },
  waitUntil: (promise) => {
    if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime?.waitUntil === "function") {
      EdgeRuntime.waitUntil(promise);
    }
  },
});

Deno.serve(handler);