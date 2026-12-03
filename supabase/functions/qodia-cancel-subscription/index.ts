/**
 * qodia-cancel-subscription — Kündigungsmanagement Phase B, Schritt B.
 *
 * Eigenständiger, admin-/service-role-geschützter Einzelaufruf. Der Sweep wird
 * bewusst nicht angedockt. Die Konto-Mail kommt ausschließlich aus einem
 * vollständigen /external/users-Lookup mit exaktem name = hfx_customer_number.
 * contracts.email wird weder gelesen noch als Fallback verwendet.
 *
 * POST { contractId }                 — Anbieteraufruf + Statusschreibung
 * POST { contractId, dryRun: true }   — Vorschau, kein Call, kein Write
 * POST { contractId, verify: true }   — echter Call, kein Write
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { requireActiveRole } from "../_shared/auth.ts";

const PROVIDER = "qodia";
const QODIA_USERS_URL = "https://auth.qodia.de/api/external/users";
const QODIA_CANCEL_URL = "https://auth.qodia.de/api/external/cancel-subscription";
const PAGE_LIMIT = 50;
const MAX_PAGES = 200;
const TIMEOUT_MS = 10_000;

const BodySchema = z.object({
  contractId: z.string().uuid(),
  dryRun: z.boolean().optional().default(false),
  verify: z.boolean().optional().default(false),
}).strict().refine((body) => !(body.dryRun && body.verify), {
  message: "dryRun und verify dürfen nicht gemeinsam gesetzt sein",
});

type DeactivationResult = "sent" | "failed" | "not_applicable";
type CallResult = {
  status: Exclude<DeactivationResult, "not_applicable">;
  detail: string;
  mapping: string;
};

interface ContractRow {
  id: string;
  hfx_customer_number: string | null;
  effective_end_date: string | null;
}

interface QodiaUser {
  name?: unknown;
  email?: unknown;
}

interface QodiaUsersPage {
  users: QodiaUser[];
  pagination: { page: number; total: number; totalPages: number };
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Kurzer, einzeiliger Fehlertext ohne Steuerzeichen oder Credentials. */
function cleanDetail(value: unknown): string {
  const cleaned = String(value ?? "Unbekannter Fehler")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "Unbekannter Fehler").slice(0, 500);
}

function responseDetail(raw: string, parsed: Record<string, unknown> | null): string {
  return cleanDetail(parsed?.error ?? parsed?.message ?? raw);
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error &&
    (error as { name?: unknown }).name === "AbortError";
}

/** Eine Seite des Partner-Lookups; fehlerhafte Metadaten sind kein Teilergebnis. */
async function fetchUsersPage(page: number, apiKey: string): Promise<QodiaUsersPage> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  let raw: string;
  try {
    res = await fetch(QODIA_USERS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ page, limit: PAGE_LIMIT }),
      signal: controller.signal,
    });
    raw = await res.text();
  } catch (error) {
    const aborted = isAbortError(error);
    throw new Error(aborted ? `Lookup-Timeout nach ${TIMEOUT_MS / 1000}s` : `Lookup-Netzwerkfehler: ${cleanDetail(error)}`);
  } finally {
    clearTimeout(timer);
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    throw new Error(`Lookup HTTP ${res.status}: ${responseDetail(raw, parsed)}`);
  }

  const users = parsed?.users;
  const pagination = parsed?.pagination as Record<string, unknown> | undefined;
  const reportedPage = pagination?.page;
  const total = pagination?.total;
  const totalPages = pagination?.totalPages;
  if (!Array.isArray(users) || !Number.isInteger(reportedPage) || reportedPage !== page ||
    !Number.isInteger(total) || (total as number) < 0 ||
    !Number.isInteger(totalPages) || (totalPages as number) < 1) {
    throw new Error(`Lookup-Seite ${page} ohne verlässliche Pagination`);
  }
  return {
    users: users as QodiaUser[],
    pagination: { page, total: total as number, totalPages: totalPages as number },
  };
}

/** Volllast mit exaktem HFX-Match; niemals per E-Mail deduplizieren. */
async function loadExactHfxMatches(apiKey: string, hfx: string) {
  const matches: QodiaUser[] = [];
  let page = 1;
  let totalPages = 1;
  let total = 0;
  let loadedUsers = 0;
  let pages = 0;

  do {
    if (page > MAX_PAGES) throw new Error(`Lookup unvollständig: mehr als ${MAX_PAGES} Seiten`);
    const data = await fetchUsersPage(page, apiKey);
    pages++;
    loadedUsers += data.users.length;
    totalPages = data.pagination.totalPages;
    total = data.pagination.total;
    for (const user of data.users) {
      if (user.name === hfx) matches.push(user);
    }
    page++;
  } while (page <= totalPages);

  if (pages !== totalPages || loadedUsers !== total) {
    throw new Error(`Lookup unvollständig: ${pages}/${totalPages} Seiten, ${loadedUsers}/${total} Konten`);
  }
  return { matches, pages, total };
}

/** Ein Cancel-Aufruf ohne Retry; HTTP-Status und Body werden getrennt bewertet. */
async function callQodiaCancel(email: string, endDate: string, apiKey: string): Promise<CallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  let raw: string;
  try {
    res = await fetch(QODIA_CANCEL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ email, endDate }),
      signal: controller.signal,
    });
    raw = await res.text();
  } catch (error) {
    const aborted = isAbortError(error);
    return {
      status: "failed",
      mapping: aborted ? "timeout" : "network_error",
      detail: aborted ? `Timeout nach ${TIMEOUT_MS / 1000}s` : `Netzwerkfehler: ${cleanDetail(error)}`,
    };
  } finally {
    clearTimeout(timer);
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const detail = responseDetail(raw, parsed);

  if (res.status === 404 && /no active subscription found/i.test(detail)) {
    return { status: "sent", mapping: "already_inactive", detail };
  }
  if (res.status === 404 && /user not found/i.test(detail)) {
    return { status: "failed", mapping: "user_not_found", detail };
  }
  if (res.status === 200 && parsed?.success === true) {
    return { status: "sent", mapping: "success", detail: detail || "Qodia-Abmeldung bestätigt" };
  }
  return {
    status: "failed",
    mapping: res.status === 200 ? "unsuccessful_body" : `http_${res.status}`,
    detail: `HTTP ${res.status}: ${detail}`,
  };
}

async function persistResult(
  supabase: ReturnType<typeof createClient>,
  contractId: string,
  status: DeactivationResult,
  detail: string | null,
  attemptedAt: string | null,
) {
  const { error: upsertError } = await supabase
    .from("contract_provider_status")
    .upsert(
      { contract_id: contractId, provider: PROVIDER },
      { onConflict: "contract_id,provider", ignoreDuplicates: true },
    );
  if (upsertError) throw upsertError;

  const update: Record<string, unknown> = {
    qodia_deactivation_status: status,
    qodia_deactivation_error: status === "failed" ? cleanDetail(detail) : null,
  };
  if (attemptedAt) update.qodia_deactivation_attempted_at = attemptedAt;
  if (status === "sent") update.qodia_deactivated_at = new Date().toISOString();

  const { error: updateError } = await supabase
    .from("contract_provider_status")
    .update(update)
    .eq("contract_id", contractId)
    .eq("provider", PROVIDER);
  if (updateError) throw updateError;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { success: false, error: "Method not allowed" });

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const authHeader = req.headers.get("Authorization") ?? "";
  const internal = serviceKey !== "" && authHeader === `Bearer ${serviceKey}`;
  if (!internal) {
    const guard = await requireActiveRole(req, ["admin"], corsHeaders);
    if (guard instanceof Response) return guard;
  }

  let body: z.infer<typeof BodySchema>;
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return json(400, { success: false, error: parsed.error.flatten().fieldErrors });
    }
    body = parsed.data;
  } catch {
    return json(400, { success: false, error: "Ungültiger JSON-Body" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  if (!supabaseUrl || !serviceKey) return json(500, { success: false, error: "Serverkonfiguration unvollständig" });
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { contractId, dryRun, verify } = body;
  const writeStatus = !dryRun && !verify;
  const base = {
    contractId,
    dryRun,
    verify,
    gate: { provider: PROVIDER, applicable: false } as { provider: string; applicable: boolean },
    email: null as string | null,
    endDate: null as string | null,
    providerCalled: false,
    statusWrite: false,
  };

  try {
    const { data: contract, error: contractError } = await supabase
      .from("contracts")
      .select("id, hfx_customer_number, effective_end_date")
      .eq("id", contractId)
      .maybeSingle();
    if (contractError) throw contractError;
    if (!contract) return json(404, { success: false, error: "Vertrag nicht gefunden" });
    const row = contract as ContractRow;
    const endDate = typeof row.effective_end_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.effective_end_date)
      ? row.effective_end_date
      : null;
    base.endDate = endDate;

    const { data: usesQodia, error: gateError } = await supabase.rpc("contract_uses_provider", {
      _contract_id: contractId,
      _provider: PROVIDER,
    });
    if (gateError) throw gateError;
    base.gate.applicable = usesQodia === true;

    if (!base.gate.applicable) {
      if (writeStatus) {
        await persistResult(supabase, contractId, "not_applicable", null, null);
        base.statusWrite = true;
      }
      return json(200, {
        ...base,
        success: true,
        status: "not_applicable",
        detail: "Vertrag nutzt Qodia nicht; kein Lookup und kein Anbieteraufruf.",
      });
    }

    const apiKey = Deno.env.get("QODIA_API_KEY") ?? "";
    if (!apiKey) return json(500, { success: false, error: "QODIA_API_KEY nicht konfiguriert" });

    const attemptedAt = new Date().toISOString();
    const hfx = typeof row.hfx_customer_number === "string" && row.hfx_customer_number.length > 0
      ? row.hfx_customer_number
      : null;
    if (!hfx || !endDate) {
      const detail = !hfx ? "hfx_customer_number fehlt; kein Kontolookup möglich." : "effective_end_date fehlt oder ist ungültig.";
      if (writeStatus) {
        await persistResult(supabase, contractId, "failed", detail, attemptedAt);
        base.statusWrite = true;
      }
      return json(200, { ...base, success: false, status: "failed", detail });
    }

    let email: string;
    let lookup: { pages: number; total: number; matches: number };
    try {
      const result = await loadExactHfxMatches(apiKey, hfx);
      lookup = { pages: result.pages, total: result.total, matches: result.matches.length };
      if (result.matches.length !== 1) {
        throw new Error(`Erwartet genau einen Qodia-Kontotreffer für ${hfx}, gefunden: ${result.matches.length}`);
      }
      email = typeof result.matches[0]?.email === "string" ? result.matches[0].email.trim() : "";
      if (!email) throw new Error(`Der eindeutige Qodia-Kontotreffer für ${hfx} hat keine E-Mail-Adresse`);
      base.email = email;
    } catch (error) {
      const detail = cleanDetail(error);
      if (writeStatus) {
        await persistResult(supabase, contractId, "failed", detail, attemptedAt);
        base.statusWrite = true;
      }
      return json(200, { ...base, success: false, status: "failed", detail });
    }

    if (dryRun) {
      return json(200, {
        ...base,
        success: true,
        status: "ready",
        detail: "Dry-Run: eindeutiger Kontotreffer; kein Anbieteraufruf und keine Statusschreibung.",
        lookup,
      });
    }

    base.providerCalled = true;
    const result = await callQodiaCancel(email, endDate, apiKey);
    if (writeStatus) {
      await persistResult(supabase, contractId, result.status, result.detail, attemptedAt);
      base.statusWrite = true;
    }
    return json(200, {
      ...base,
      success: result.status === "sent",
      status: result.status,
      mapping: result.mapping,
      detail: result.detail,
      lookup,
    });
  } catch (error) {
    const detail = cleanDetail(error);
    console.error(`[qodia-cancel-subscription] contract_id=${contractId}: ${detail}`);
    return json(500, {
      ...base,
      success: false,
      error: detail,
      statusWrite: false,
    });
  }
});
