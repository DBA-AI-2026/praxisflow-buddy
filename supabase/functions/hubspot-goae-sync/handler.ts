import {
  evaluateCaptureLeadResponse,
  evaluateThrottle,
  isExpiredForRetry,
  MAX_CALLS_PER_RUN,
  RUN_TIME_BUDGET_MS,
  STUCK_IN_ARBEIT_MS,
  STUCK_RETRY_DELAY_MS,
  THROTTLE_WINDOW_24H_MS,
  type CaptureLeadCallOutcome,
  type SyncLogStatus,
} from "./evaluator.ts";
import {
  HUBSPOT_GOAE_FORM_ID,
  mapHubSpotSubmission,
  type CaptureLeadPayload,
  type HubSpotSubmission,
} from "./mapper.ts";

export const MAX_HUBSPOT_PAGES = 5;
export const SEND_NOW_ALLOWED_STATUSES: SyncLogStatus[] = [
  "vorgemerkt",
  "abgelehnt",
  "aufgegeben",
  "dublette",
];

export interface SyncSettingsRow {
  id: number;
  mode: "testlauf" | "aktiv";
  sync_start_at: string | null;
  last_run_at: string | null;
  last_run_ok: boolean | null;
  last_run_error: string | null;
}

export interface SyncLogRow {
  conversion_id: string;
  form_id: string;
  submitted_at: string;
  page_url: string | null;
  email: string | null;
  praxis_name: string | null;
  payload: CaptureLeadPayload;
  status: SyncLogStatus;
  attempts: number;
  next_attempt_at: string | null;
  last_attempt_at: string | null;
  last_http_status: number | null;
  last_error: string | null;
  hfx_customer_number: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

// Minimal SupabaseClient interface needed by handler (supports real client and test doubles)
// deno-lint-ignore no-explicit-any
export type AdminDbClient = any;

export interface HubspotGoaeSyncDeps {
  corsHeaders: Record<string, string>;
  authenticateCron: (req: Request) => Response | null;
  requireAdmin: (req: Request) => Promise<{ userId: string; admin: AdminDbClient } | Response>;
  createAdminClient: () => AdminDbClient;
  getHubspotServiceKey: () => string | null;
  fetchHubspot: (url: string, init?: RequestInit) => Promise<Response>;
  callCaptureLead: (payload: CaptureLeadPayload) => Promise<CaptureLeadCallOutcome>;
  waitUntil: (promise: Promise<unknown>) => void;
  now?: () => number;
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function formatBerlinTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

async function loadThrottleState(admin: AdminDbClient, nowMs: number) {
  const cutoff24hIso = new Date(nowMs - THROTTLE_WINDOW_24H_MS).toISOString();
  const { data, error } = await admin
    .from("hubspot_sync_calls")
    .select("called_at")
    .gt("called_at", cutoff24hIso)
    .order("called_at", { ascending: true });
  if (error) {
    throw new Error(`Drosselungsprüfung fehlgeschlagen: ${error.message}`);
  }
  const timestamps = ((data ?? []) as Array<{ called_at: string }>).map((r) => r.called_at);
  return evaluateThrottle(timestamps, nowMs);
}

async function hasRecentEmailDuplicate(
  admin: AdminDbClient,
  conversionId: string,
  email: string | null,
  nowMs: number,
): Promise<boolean> {
  const normalized = (email ?? "").trim().toLowerCase();
  if (!normalized) return false;
  const cutoff24hIso = new Date(nowMs - THROTTLE_WINDOW_24H_MS).toISOString();
  const { data, error } = await admin
    .from("hubspot_sync_log")
    .select("conversion_id, email")
    .in("status", ["gesendet", "in_arbeit"])
    .neq("conversion_id", conversionId)
    .gte("updated_at", cutoff24hIso);
  if (error) {
    throw new Error(`Dublettenprüfung fehlgeschlagen: ${error.message}`);
  }
  return ((data ?? []) as Array<{ conversion_id: string; email: string | null }>).some(
    (row) => (row.email ?? "").trim().toLowerCase() === normalized,
  );
}

async function recoverStuckInArbeitRows(
  admin: AdminDbClient,
  nowMs: number,
): Promise<number> {
  const stuckCutoffIso = new Date(nowMs - STUCK_IN_ARBEIT_MS).toISOString();
  const { data: stuckRows, error } = await admin
    .from("hubspot_sync_log")
    .select("conversion_id, attempts, created_at")
    .eq("status", "in_arbeit")
    .lt("last_attempt_at", stuckCutoffIso);

  if (error) {
    throw new Error(`Prüfung hängender Zeilen fehlgeschlagen: ${error.message}`);
  }

  let recovered = 0;
  for (const row of (stuckRows ?? []) as Array<{ conversion_id: string; attempts: number; created_at: string }>) {
    const nextAttempts = row.attempts + 1;
    const expired = isExpiredForRetry(nextAttempts, row.created_at, nowMs);
    const nextStatus: SyncLogStatus = expired ? "aufgegeben" : "wartet";
    const { data: updated } = await admin
      .from("hubspot_sync_log")
      .update({
        status: nextStatus,
        attempts: nextAttempts,
        next_attempt_at: expired ? null : new Date(nowMs + STUCK_RETRY_DELAY_MS).toISOString(),
        last_error: "Ergebnis unbekannt, wird wiederholt",
      })
      .eq("conversion_id", row.conversion_id)
      .eq("status", "in_arbeit")
      .select("conversion_id");

    if (Array.isArray(updated) && updated.length === 1) {
      recovered++;
      console.log("[hubspot-goae-sync] recovered_stuck", {
        conversion_id: row.conversion_id,
        status: nextStatus,
      });
    }
  }
  return recovered;
}

async function fetchNewHubSpotSubmissions(
  deps: HubspotGoaeSyncDeps,
  admin: AdminDbClient,
  settings: SyncSettingsRow,
  logWasEmpty: boolean,
): Promise<{ ok: true; submissions: HubSpotSubmission[] } | { ok: false; error: string }> {
  const serviceKey = deps.getHubspotServiceKey();
  if (!serviceKey) {
    return { ok: false, error: "HUBSPOT_SERVICE_KEY ist nicht konfiguriert" };
  }

  const syncStartMs = settings.sync_start_at ? Date.parse(settings.sync_start_at) : null;
  const collected: HubSpotSubmission[] = [];
  let after: string | undefined;

  for (let page = 0; page < MAX_HUBSPOT_PAGES; page++) {
    const params = new URLSearchParams({ limit: "50" });
    if (after) params.set("after", after);
    const url = `https://api.hubapi.com/form-integrations/v1/submissions/forms/${HUBSPOT_GOAE_FORM_ID}?${params.toString()}`;

    let res: Response;
    try {
      res = await deps.fetchHubspot(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${serviceKey}` },
      });
    } catch (err) {
      const msg = `HubSpot-Netzwerkfehler: ${err instanceof Error ? err.message : String(err)}`;
      console.error("[hubspot-goae-sync] hubspot_fetch_error", { http_status: null });
      return { ok: false, error: msg.slice(0, 500) };
    }

    if (!res.ok) {
      console.error("[hubspot-goae-sync] hubspot_fetch_error", { http_status: res.status });
      return { ok: false, error: `HubSpot-Abruf fehlgeschlagen (HTTP ${res.status})` };
    }

    let body: { results?: HubSpotSubmission[]; paging?: { next?: { after?: string } } };
    try {
      body = await res.json();
    } catch {
      return { ok: false, error: "HubSpot-Antwort war kein gültiges JSON" };
    }

    const pageResults = Array.isArray(body?.results) ? body.results : [];
    if (pageResults.length === 0) break;

    const pageIds = pageResults.map((r) => String(r.conversionId));
    const { data: existingRows, error: existingErr } = await admin
      .from("hubspot_sync_log")
      .select("conversion_id")
      .in("conversion_id", pageIds);
    if (existingErr) {
      return { ok: false, error: `Datenbankprüfung bekannter IDs fehlgeschlagen: ${existingErr.message}` };
    }
    const knownIds = new Set(((existingRows ?? []) as Array<{ conversion_id: string }>).map((r) => r.conversion_id));

    let hitKnownOrCutoff = false;
    for (const item of pageResults) {
      const id = String(item.conversionId);
      if (knownIds.has(id)) {
        hitKnownOrCutoff = true;
        break;
      }
      if (settings.mode === "aktiv" && syncStartMs !== null && Number.isFinite(syncStartMs) && item.submittedAt <= syncStartMs) {
        hitKnownOrCutoff = true;
        break;
      }
      collected.push(item);
    }

    if (logWasEmpty && settings.mode === "testlauf") break;
    if (hitKnownOrCutoff) break;

    const nextAfter = body?.paging?.next?.after;
    if (!nextAfter) break;
    after = nextAfter;
  }

  return { ok: true, submissions: collected };
}

async function reserveAndSendRow(
  deps: HubspotGoaeSyncDeps,
  admin: AdminDbClient,
  conversionId: string,
  allowedStatuses: SyncLogStatus[],
): Promise<{ reserved: false } | { reserved: true; status: SyncLogStatus; httpStatus: number | null; hfxCustomerNumber: string | null; error: string | null }> {
  const nowFn = deps.now ?? Date.now;
  const reserveIso = new Date(nowFn()).toISOString();

  // Atomare Reservierung: nur wenn exakt 1 Zeile auf in_arbeit wechselt, wird gesendet
  const { data: reservedRows, error: reserveErr } = await admin
    .from("hubspot_sync_log")
    .update({ status: "in_arbeit", last_attempt_at: reserveIso })
    .eq("conversion_id", conversionId)
    .in("status", allowedStatuses)
    .select("*");

  if (reserveErr) {
    throw new Error(`Reservierung fehlgeschlagen: ${reserveErr.message}`);
  }
  if (!Array.isArray(reservedRows) || reservedRows.length !== 1) {
    return { reserved: false };
  }

  const reserved = reservedRows[0] as SyncLogRow;

  // Erst nach erfolgreicher Reservierung Aufruf in hubspot_sync_calls protokollieren
  const { error: callLogErr } = await admin
    .from("hubspot_sync_calls")
    .insert({ conversion_id: reserved.conversion_id, called_at: reserveIso });
  if (callLogErr) {
    console.error("[hubspot-goae-sync] call_log_insert_failed", {
      conversion_id: reserved.conversion_id,
      status: "in_arbeit",
    });
  }

  const outcome = await deps.callCaptureLead(reserved.payload);
  const evalNowMs = nowFn();
  const evaluated = evaluateCaptureLeadResponse(
    outcome,
    reserved.attempts,
    reserved.created_at,
    evalNowMs,
  );

  const updatePayload: Record<string, unknown> = {
    status: evaluated.status,
    attempts: evaluated.attempts,
    next_attempt_at: evaluated.next_attempt_at,
    last_http_status: evaluated.last_http_status,
    last_error: evaluated.last_error,
  };
  if (evaluated.hfx_customer_number !== undefined) {
    updatePayload.hfx_customer_number = evaluated.hfx_customer_number;
  }
  if (evaluated.sent_at !== undefined) {
    updatePayload.sent_at = evaluated.sent_at;
  }

  await admin
    .from("hubspot_sync_log")
    .update(updatePayload)
    .eq("conversion_id", reserved.conversion_id)
    .eq("status", "in_arbeit");

  console.log("[hubspot-goae-sync] send_result", {
    conversion_id: reserved.conversion_id,
    status: evaluated.status,
    http_status: evaluated.last_http_status,
  });

  return {
    reserved: true,
    status: evaluated.status,
    httpStatus: evaluated.last_http_status,
    hfxCustomerNumber: evaluated.hfx_customer_number ?? null,
    error: evaluated.last_error,
  };
}

export async function executeSyncRun(
  deps: HubspotGoaeSyncDeps,
  trigger: "cron" | "portal",
  existingAdmin?: AdminDbClient,
): Promise<Record<string, unknown>> {
  const nowFn = deps.now ?? Date.now;
  const runStartedAt = nowFn();
  const admin = existingAdmin ?? deps.createAdminClient();

  try {
  // 1. Einstellungen lesen
  const { data: settings, error: settingsErr } = await admin
    .from("hubspot_sync_settings")
    .select("*")
    .eq("id", 1)
    .single();

  if (settingsErr || !settings) {
    throw new Error(`Einstellungen konnten nicht geladen werden: ${settingsErr?.message ?? "leer"}`);
  }
  const typedSettings = settings as SyncSettingsRow;

  // 2. Hängende in_arbeit-Zeilen (> 5 Min.) erholen
  const recoveredStuck = await recoverStuckInArbeitRows(admin, nowFn());

  // Prüfen, ob Log leer ist (für Testlauf-Erstbefüllung max. 10)
  const { data: anyLogRow } = await admin
    .from("hubspot_sync_log")
    .select("conversion_id")
    .limit(1);
  const logWasEmpty = !Array.isArray(anyLogRow) || anyLogRow.length === 0;

  // 3 & 4. HubSpot abfragen; bei Fehler nichts verarbeiten
  const fetchResult = await fetchNewHubSpotSubmissions(deps, admin, typedSettings, logWasEmpty);
  if (fetchResult.ok === false) {
    await admin
      .from("hubspot_sync_settings")
      .update({
        last_run_at: new Date(nowFn()).toISOString(),
        last_run_ok: false,
        last_run_error: fetchResult.error,
      })
      .eq("id", 1);
    return {
      ok: false,
      trigger,
      mode: typedSettings.mode,
      recovered_stuck: recoveredStuck,
      error: fetchResult.error,
    };
  }

  let insertedCount = 0;
  let skippedCount = 0;
  let sentCallsCount = 0;
  let duplicateCount = 0;
  let throttledCount = 0;

  // 5 & 6. Modus testlauf: nie senden
  if (typedSettings.mode === "testlauf") {
    const toStore = logWasEmpty ? fetchResult.submissions.slice(0, 10) : fetchResult.submissions;
    for (const sub of toStore) {
      const mapped = mapHubSpotSubmission(sub);
      const missing = mapped.missingRequiredFields;
      const status: SyncLogStatus = missing.length > 0 ? "uebersprungen" : "vorgemerkt";
      const { data: inserted } = await admin
        .from("hubspot_sync_log")
        .upsert(
          {
            conversion_id: mapped.conversionId,
            form_id: mapped.formId,
            submitted_at: mapped.submittedAtIso,
            page_url: mapped.pageUrl,
            email: mapped.email,
            praxis_name: mapped.praxisName,
            payload: mapped.payload,
            status,
            last_error: missing.length > 0 ? `Fehlende Pflichtfelder: ${missing.join(", ")}` : null,
          },
          { onConflict: "conversion_id", ignoreDuplicates: true },
        )
        .select("conversion_id");
      if (Array.isArray(inserted) && inserted.length === 1) {
        insertedCount++;
        if (status === "uebersprungen") skippedCount++;
        console.log("[hubspot-goae-sync] stored_testlauf", {
          conversion_id: mapped.conversionId,
          status,
        });
      }
    }
  } else {
    // 7. Modus aktiv: nur submitted_at > sync_start_at, älteste zuerst
    const syncStartMs = typedSettings.sync_start_at ? Date.parse(typedSettings.sync_start_at) : null;
    const eligible =
      syncStartMs !== null && Number.isFinite(syncStartMs)
        ? fetchResult.submissions
            .filter((sub) => sub.submittedAt > syncStartMs)
            .sort((a, b) => a.submittedAt - b.submittedAt)
        : [];

    const insertNowIso = new Date(nowFn()).toISOString();
    for (const sub of eligible) {
      const mapped = mapHubSpotSubmission(sub);
      const missing = mapped.missingRequiredFields;
      const status: SyncLogStatus = missing.length > 0 ? "uebersprungen" : "wartet";
      const { data: inserted } = await admin
        .from("hubspot_sync_log")
        .upsert(
          {
            conversion_id: mapped.conversionId,
            form_id: mapped.formId,
            submitted_at: mapped.submittedAtIso,
            page_url: mapped.pageUrl,
            email: mapped.email,
            praxis_name: mapped.praxisName,
            payload: mapped.payload,
            status,
            next_attempt_at: status === "wartet" ? insertNowIso : null,
            last_error: missing.length > 0 ? `Fehlende Pflichtfelder: ${missing.join(", ")}` : null,
          },
          { onConflict: "conversion_id", ignoreDuplicates: true },
        )
        .select("conversion_id");
      if (Array.isArray(inserted) && inserted.length === 1) {
        insertedCount++;
        if (status === "uebersprungen") skippedCount++;
      }
    }

    // 8 & 9. Fällige wartet-Zeilen, älteste zuerst, max 3 Aufrufe & < 60s Zeitbudget
    const dueNowIso = new Date(nowFn()).toISOString();
    const { data: dueRows, error: dueErr } = await admin
      .from("hubspot_sync_log")
      .select("conversion_id, email, attempts, created_at, submitted_at")
      .eq("status", "wartet")
      .lte("next_attempt_at", dueNowIso)
      .order("submitted_at", { ascending: true })
      .order("created_at", { ascending: true });

    if (dueErr) {
      throw new Error(`Laden fälliger Zeilen fehlgeschlagen: ${dueErr.message}`);
    }

    for (const row of (dueRows ?? []) as Array<{
      conversion_id: string;
      email: string | null;
      attempts: number;
      created_at: string;
    }>) {
      // Zeitbudget & Max-Aufrufe je Durchlauf prüfen
      if (sentCallsCount >= MAX_CALLS_PER_RUN) break;
      if (nowFn() - runStartedAt >= RUN_TIME_BUDGET_MS) break;

      // Ablauf vor erneutem Versand prüfen (12 Versuche / 7 Tage)
      if (isExpiredForRetry(row.attempts, row.created_at, nowFn())) {
        await admin
          .from("hubspot_sync_log")
          .update({ status: "aufgegeben", next_attempt_at: null })
          .eq("conversion_id", row.conversion_id)
          .eq("status", "wartet");
        console.log("[hubspot-goae-sync] expired", {
          conversion_id: row.conversion_id,
          status: "aufgegeben",
        });
        continue;
      }

      // 24h-E-Mail-Dublette prüfen (nicht für send_now)
      if (await hasRecentEmailDuplicate(admin, row.conversion_id, row.email, nowFn())) {
        await admin
          .from("hubspot_sync_log")
          .update({
            status: "dublette",
            next_attempt_at: null,
            last_error: "Dublette innerhalb von 24 Stunden",
          })
          .eq("conversion_id", row.conversion_id)
          .eq("status", "wartet");
        duplicateCount++;
        console.log("[hubspot-goae-sync] duplicate_24h", {
          conversion_id: row.conversion_id,
          status: "dublette",
        });
        continue;
      }

      // Drosselung prüfen (4 / 60 Min., 18 / 24 Std.) – attempts nicht erhöhen
      const throttle = await loadThrottleState(admin, nowFn());
      if (!throttle.allowed && throttle.nextAvailableAt) {
        await admin
          .from("hubspot_sync_log")
          .update({ next_attempt_at: throttle.nextAvailableAt })
          .eq("conversion_id", row.conversion_id)
          .eq("status", "wartet");
        throttledCount++;
        console.log("[hubspot-goae-sync] throttled", {
          conversion_id: row.conversion_id,
          status: "wartet",
        });
        break;
      }

      const sendResult = await reserveAndSendRow(deps, admin, row.conversion_id, ["wartet"]);
      if (sendResult.reserved) {
        sentCallsCount++;
      }
    }
  }

  // 10. last_run_at / last_run_ok setzen
  await admin
    .from("hubspot_sync_settings")
    .update({
      last_run_at: new Date(nowFn()).toISOString(),
      last_run_ok: true,
      last_run_error: null,
    })
    .eq("id", 1);

  return {
    ok: true,
    trigger,
    mode: typedSettings.mode,
    recovered_stuck: recoveredStuck,
    inserted: insertedCount,
    skipped: skippedCount,
    sent_calls: sentCallsCount,
    duplicates: duplicateCount,
    throttled: throttledCount,
  };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Unbekannter Fehler beim Durchlauf";
    const safeError = rawMsg
      .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[redacted]")
      .slice(0, 500);
    try {
      await admin
        .from("hubspot_sync_settings")
        .update({
          last_run_at: new Date(nowFn()).toISOString(),
          last_run_ok: false,
          last_run_error: safeError,
        })
        .eq("id", 1);
    } catch {
      console.error("[hubspot-goae-sync] settings_error_update_failed", {
        trigger,
        status: "error",
      });
    }
    console.error("[hubspot-goae-sync] sync_run_failed", {
      trigger,
      status: "error",
    });
    throw err;
  }
}

async function executeSendNow(
  deps: HubspotGoaeSyncDeps,
  admin: AdminDbClient,
  conversionId: string,
): Promise<Response> {
  const nowFn = deps.now ?? Date.now;

  const { data: row, error: fetchErr } = await admin
    .from("hubspot_sync_log")
    .select("conversion_id, status")
    .eq("conversion_id", conversionId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(500, { ok: false, error: "Datenbankfehler beim Laden der Zeile." }, deps.corsHeaders);
  }
  if (!row) {
    return jsonResponse(404, { ok: false, error: "Einsendung nicht gefunden." }, deps.corsHeaders);
  }
  if (!SEND_NOW_ALLOWED_STATUSES.includes(row.status as SyncLogStatus)) {
    return jsonResponse(
      409,
      { ok: false, error: `Zeile im Status '${row.status}' kann nicht manuell gesendet werden.` },
      deps.corsHeaders,
    );
  }

  // Drosselung vor Reservierung prüfen (attempts nicht erhöhen)
  const throttle = await loadThrottleState(admin, nowFn());
  if (!throttle.allowed && throttle.nextAvailableAt) {
    const formatted = formatBerlinTimestamp(throttle.nextAvailableAt);
    return jsonResponse(
      429,
      {
        ok: false,
        throttled: true,
        next_attempt_at: throttle.nextAvailableAt,
        error: `Grenze erreicht, nächster Versand möglich ab ${formatted}`,
      },
      deps.corsHeaders,
    );
  }

  const sendResult = await reserveAndSendRow(deps, admin, conversionId, SEND_NOW_ALLOWED_STATUSES);
  if (!sendResult.reserved) {
    return jsonResponse(
      409,
      { ok: false, error: "Zeile wird bereits verarbeitet oder ihr Status hat sich geändert." },
      deps.corsHeaders,
    );
  }

  return jsonResponse(
    200,
    {
      ok: sendResult.status === "gesendet",
      conversion_id: conversionId,
      status: sendResult.status,
      http_status: sendResult.httpStatus,
      hfx_customer_number: sendResult.hfxCustomerNumber,
      error: sendResult.error,
    },
    deps.corsHeaders,
  );
}

export function createHubspotGoaeSyncHandler(deps: HubspotGoaeSyncDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: deps.corsHeaders });
    }
    if (req.method !== "POST") {
      return jsonResponse(405, { error: "Method not allowed" }, deps.corsHeaders);
    }

    // Auth-Reihenfolge: 1) Cron-Schlüssel prüfen; bei Fehlschlag NICHT abbrechen,
    // sondern 2) Portal-Admin-JWT über requireActiveRole(['admin']) prüfen.
    const cronAuthFailure = deps.authenticateCron(req);
    if (cronAuthFailure === null) {
      deps.waitUntil(
        executeSyncRun(deps, "cron").catch(() => {
          console.error("[hubspot-goae-sync] cron_run_unhandled", {
            status: "error",
          });
        }),
      );
      return jsonResponse(202, { accepted: true, trigger: "cron" }, deps.corsHeaders);
    }

    const adminResult = await deps.requireAdmin(req);
    if (adminResult instanceof Response) {
      return adminResult;
    }

    let body: { action?: unknown; conversion_id?: unknown } = {};
    try {
      body = (await req.json()) as { action?: unknown; conversion_id?: unknown };
    } catch {
      return jsonResponse(400, { error: "Ungültiger JSON-Body" }, deps.corsHeaders);
    }

    const action = typeof body.action === "string" ? body.action : "";
    const nowFn = deps.now ?? Date.now;

    try {
      if (action === "run") {
        const result = await executeSyncRun(deps, "portal", adminResult.admin);
        return jsonResponse(200, result, deps.corsHeaders);
      }

      if (action === "activate") {
        const { data, error } = await adminResult.admin
          .from("hubspot_sync_settings")
          .update({ mode: "aktiv", sync_start_at: new Date(nowFn()).toISOString() })
          .eq("id", 1)
          .select("*")
          .single();
        if (error) {
          return jsonResponse(500, { error: error.message }, deps.corsHeaders);
        }
        return jsonResponse(200, { ok: true, settings: data }, deps.corsHeaders);
      }

      if (action === "deactivate") {
        const { data, error } = await adminResult.admin
          .from("hubspot_sync_settings")
          .update({ mode: "testlauf" })
          .eq("id", 1)
          .select("*")
          .single();
        if (error) {
          return jsonResponse(500, { error: error.message }, deps.corsHeaders);
        }
        return jsonResponse(200, { ok: true, settings: data }, deps.corsHeaders);
      }

      if (action === "send_now") {
        const conversionId = typeof body.conversion_id === "string" ? body.conversion_id.trim() : "";
        if (!conversionId) {
          return jsonResponse(400, { error: "conversion_id erforderlich" }, deps.corsHeaders);
        }
        return await executeSendNow(deps, adminResult.admin, conversionId);
      }

      return jsonResponse(400, { error: "Unbekannte Aktion" }, deps.corsHeaders);
    } catch (err) {
      console.error("[hubspot-goae-sync] portal_action_error", { status: "error" });
      return jsonResponse(
        500,
        { error: err instanceof Error ? err.message : "Interner Fehler" },
        deps.corsHeaders,
      );
    }
  };
}