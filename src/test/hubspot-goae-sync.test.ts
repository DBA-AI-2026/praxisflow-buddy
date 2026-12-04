import { describe, it, expect, vi } from "vitest";
import {
  HUBSPOT_GOAE_FORM_ID,
  mapHubSpotSubmission,
  type HubSpotSubmission,
} from "../../supabase/functions/hubspot-goae-sync/mapper.ts";
import {
  evaluateCaptureLeadResponse,
  evaluateThrottle,
  type CaptureLeadCallOutcome,
} from "../../supabase/functions/hubspot-goae-sync/evaluator.ts";
import {
  createHubspotGoaeSyncHandler,
  type HubspotGoaeSyncDeps,
  type SyncLogRow,
  type SyncSettingsRow,
} from "../../supabase/functions/hubspot-goae-sync/handler.ts";

const CORS = { "Access-Control-Allow-Origin": "*" };

function makeSubmission(overrides: Partial<HubSpotSubmission> & { conversionId: string }): HubSpotSubmission {
  return {
    submittedAt: Date.parse("2026-12-04T10:00:00.000Z"),
    pageUrl: "https://honorarfuchs.de/goae",
    values: [
      { name: "0-2/name", value: "Praxis Muster" },
      { name: "firstname", value: "Max" },
      { name: "lastname", value: "Muster" },
      { name: "email", value: "max@example.de" },
      { name: "zip", value: "50667" },
      { name: "mobilephone", value: "" },
      { name: "abrechnungszentrum", value: "PVS" },
      { name: "message", value: "Testanfrage" },
    ],
    ...overrides,
  };
}

interface InMemoryDb {
  settings: SyncSettingsRow;
  logs: SyncLogRow[];
  calls: Array<{ id: number; conversion_id: string; called_at: string }>;
}

function createMockAdminClient(db: InMemoryDb) {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

  function queryBuilder(table: "hubspot_sync_settings" | "hubspot_sync_log" | "hubspot_sync_calls") {
    let op: "select" | "insert" | "upsert" | "update" = "select";
    // deno-lint-ignore no-explicit-any
    let payload: any = null;
    let ignoreDuplicates = false;
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    const orders: Array<{ col: string; ascending: boolean }> = [];
    let limitCount: number | null = null;
    let wantSingle = false;
    let wantMaybeSingle = false;

    const execute = () => {
      const rows: Array<Record<string, unknown>> =
        table === "hubspot_sync_settings"
          ? [db.settings as unknown as Record<string, unknown>]
          : table === "hubspot_sync_log"
            ? (db.logs as unknown as Array<Record<string, unknown>>)
            : (db.calls as unknown as Array<Record<string, unknown>>);

      const matches = (r: Record<string, unknown>) => filters.every((f) => f(r));

      if (op === "select") {
        let res = rows.filter(matches).map(clone);
        for (const ord of [...orders].reverse()) {
          res.sort((a, b) => {
            const av = String(a[ord.col] ?? "");
            const bv = String(b[ord.col] ?? "");
            return ord.ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (limitCount !== null) res = res.slice(0, limitCount);
        if (wantSingle) return { data: res[0] ?? null, error: res.length === 1 ? null : { message: "Not single" } };
        if (wantMaybeSingle) return { data: res[0] ?? null, error: null };
        return { data: res, error: null };
      }

      if (op === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted: Array<Record<string, unknown>> = [];
        for (const item of items) {
          if (table === "hubspot_sync_calls") {
            const rec = { id: db.calls.length + 1, ...item };
            db.calls.push(rec);
            inserted.push(clone(rec));
          }
        }
        return { data: inserted, error: null };
      }

      if (op === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted: Array<Record<string, unknown>> = [];
        for (const item of items) {
          if (table === "hubspot_sync_log") {
            const exists = db.logs.some((l) => l.conversion_id === item.conversion_id);
            if (exists && ignoreDuplicates) continue;
            const nowIso = new Date().toISOString();
            const rec: SyncLogRow = {
              attempts: 0,
              next_attempt_at: null,
              last_attempt_at: null,
              last_http_status: null,
              last_error: null,
              hfx_customer_number: null,
              created_at: nowIso,
              updated_at: nowIso,
              sent_at: null,
              ...item,
            };
            db.logs.push(rec);
            inserted.push(clone(rec as unknown as Record<string, unknown>));
          }
        }
        return { data: inserted, error: null };
      }

      if (op === "update") {
        const updated: Array<Record<string, unknown>> = [];
        for (const r of rows) {
          if (matches(r)) {
            Object.assign(r, payload);
            if (table === "hubspot_sync_log") {
              r.updated_at = new Date().toISOString();
            }
            updated.push(clone(r));
          }
        }
        if (wantSingle) return { data: updated[0] ?? null, error: updated.length === 1 ? null : { message: "Not single" } };
        return { data: updated, error: null };
      }

      return { data: [], error: null };
    };

    const builder = {
      select: () => builder,
      insert: (v: unknown) => { op = "insert"; payload = v; return builder; },
      upsert: (v: unknown, opts?: { ignoreDuplicates?: boolean }) => {
        op = "upsert";
        payload = v;
        ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
        return builder;
      },
      update: (v: unknown) => { op = "update"; payload = v; return builder; },
      eq: (col: string, val: unknown) => { filters.push((r) => r[col] === val); return builder; },
      neq: (col: string, val: unknown) => { filters.push((r) => r[col] !== val); return builder; },
      in: (col: string, vals: unknown[]) => { filters.push((r) => vals.includes(r[col])); return builder; },
      lt: (col: string, val: string) => { filters.push((r) => r[col] != null && String(r[col]) < val); return builder; },
      lte: (col: string, val: string) => { filters.push((r) => r[col] != null && String(r[col]) <= val); return builder; },
      gt: (col: string, val: string) => { filters.push((r) => r[col] != null && String(r[col]) > val); return builder; },
      gte: (col: string, val: string) => { filters.push((r) => r[col] != null && String(r[col]) >= val); return builder; },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orders.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      limit: (n: number) => { limitCount = n; return builder; },
      single: () => { wantSingle = true; return Promise.resolve(execute()); },
      maybeSingle: () => { wantMaybeSingle = true; return Promise.resolve(execute()); },
      then: (resolve: (val: unknown) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(execute()).then(resolve, reject),
    };
    return builder;
  }

  return { from: queryBuilder };
}

describe("hubspot-goae-sync mapper", () => {
  it("maps 0-2/ prefix, fallback fields, empty mobilnummer to '' and exact 9 keys", () => {
    const mapped = mapHubSpotSubmission(
      makeSubmission({
        conversionId: "conv-1",
        values: [
          { name: "0-2/company", value: "  Praxis Fallback  " },
          { name: "firstname", value: " Anna " },
          { name: "lastname", value: " Beispiel " },
          { name: "email", value: " anna@example.de " },
          { name: "zip", value: " 50667 " },
          { name: "mobilephone", value: "   " },
          { name: "phone", value: "" },
          { name: "abrechnungszentrum", value: "" },
          { name: "message", value: "   " },
        ],
      }),
    );

    expect(mapped.formId).toBe(HUBSPOT_GOAE_FORM_ID);
    expect(mapped.missingRequiredFields).toEqual([]);
    expect(Object.keys(mapped.payload).sort()).toEqual([
      "abrechnungszentrum",
      "email",
      "mobilnummer",
      "mp_nummer",
      "nachname",
      "nachricht",
      "plz",
      "praxis_name",
      "vorname",
    ]);
    expect(mapped.payload).toEqual({
      praxis_name: "Praxis Fallback",
      vorname: "Anna",
      nachname: "Beispiel",
      email: "anna@example.de",
      plz: "50667",
      mobilnummer: "",
      abrechnungszentrum: "nein",
      mp_nummer: null,
      nachricht: null,
    });
  });

  it("detects missing required fields", () => {
    const mapped = mapHubSpotSubmission({
      conversionId: "conv-missing",
      submittedAt: Date.parse("2026-12-04T10:00:00.000Z"),
      values: [{ name: "firstname", value: "Max" }],
    });
    expect(mapped.missingRequiredFields).toEqual(["praxis_name", "nachname", "email", "plz"]);
  });
});

describe("hubspot-goae-sync evaluator (rules 1-5, throttle, expiration)", () => {
  const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
  const createdRecent = "2026-12-04T11:00:00.000Z";

  it("Rule 1: HTTP 200 success+duplicate even without hfx_customer_number -> gesendet", () => {
    const res = evaluateCaptureLeadResponse(
      { httpStatus: 200, bodyText: "{}", bodyJson: { success: true, duplicate: true }, networkOrTimeoutError: null },
      0,
      createdRecent,
      nowMs,
    );
    expect(res.status).toBe("gesendet");
    expect(res.last_error).toBe("Lead existierte bereits");
    expect(res.hfx_customer_number).toBeNull();
    expect(res.sent_at).toBeTruthy();
  });

  it("Rule 2: HTTP 200 success + non-empty hfx_customer_number -> gesendet", () => {
    const res = evaluateCaptureLeadResponse(
      {
        httpStatus: 200,
        bodyText: "{}",
        bodyJson: { success: true, hfx_customer_number: "HFX-I99999" },
        networkOrTimeoutError: null,
      },
      0,
      createdRecent,
      nowMs,
    );
    expect(res.status).toBe("gesendet");
    expect(res.hfx_customer_number).toBe("HFX-I99999");
    expect(res.last_error).toBeNull();
  });

  it("Rule 3: HTTP 200 success without duplicate/hfx_customer_number -> wartet +60m (silent IP limit)", () => {
    const res = evaluateCaptureLeadResponse(
      { httpStatus: 200, bodyText: "{}", bodyJson: { success: true }, networkOrTimeoutError: null },
      0,
      createdRecent,
      nowMs,
    );
    expect(res.status).toBe("wartet");
    expect(res.attempts).toBe(1);
    expect(res.last_error).toBe("IP-Grenze capture-lead vermutet");
    expect(res.next_attempt_at).toBe(new Date(nowMs + 60 * 60 * 1000).toISOString());
  });

  it("Rule 4: HTTP 429 / 5xx / timeout -> wartet with exponential backoff capped at 60m", () => {
    const r1 = evaluateCaptureLeadResponse(
      { httpStatus: 503, bodyText: "down", bodyJson: null, networkOrTimeoutError: null },
      2,
      createdRecent,
      nowMs,
    );
    expect(r1.status).toBe("wartet");
    expect(r1.attempts).toBe(3);
    expect(r1.next_attempt_at).toBe(new Date(nowMs + 8 * 60 * 1000).toISOString());

    const rCap = evaluateCaptureLeadResponse(
      { httpStatus: null, bodyText: "", bodyJson: null, networkOrTimeoutError: "Timeout" },
      6,
      createdRecent,
      nowMs,
    );
    expect(rCap.status).toBe("wartet");
    expect(rCap.attempts).toBe(7);
    expect(rCap.next_attempt_at).toBe(new Date(nowMs + 60 * 60 * 1000).toISOString());
  });

  it("Rule 5: other 4xx / success !== true -> abgelehnt, error truncated to 500 chars", () => {
    const longBody = "X".repeat(700);
    const res = evaluateCaptureLeadResponse(
      { httpStatus: 400, bodyText: longBody, bodyJson: { success: false }, networkOrTimeoutError: null },
      0,
      createdRecent,
      nowMs,
    );
    expect(res.status).toBe("abgelehnt");
    expect(res.next_attempt_at).toBeNull();
    expect(res.last_error?.length).toBe(500);
  });

  it("Expiration: 12 attempts or 7 days -> aufgegeben instead of wartet", () => {
    const byAttempts = evaluateCaptureLeadResponse(
      { httpStatus: 500, bodyText: "err", bodyJson: null, networkOrTimeoutError: null },
      11,
      createdRecent,
      nowMs,
    );
    expect(byAttempts.status).toBe("aufgegeben");
    expect(byAttempts.attempts).toBe(12);
    expect(byAttempts.next_attempt_at).toBeNull();

    const oldCreated = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
    const byAge = evaluateCaptureLeadResponse(
      { httpStatus: 429, bodyText: "rate", bodyJson: null, networkOrTimeoutError: null },
      1,
      oldCreated,
      nowMs,
    );
    expect(byAge.status).toBe("aufgegeben");
    expect(byAge.next_attempt_at).toBeNull();
  });

  it("Throttle: blocks at 4 calls/60m and 18 calls/24h and computes earliest next slot", () => {
    const fourCalls = [
      new Date(nowMs - 50 * 60 * 1000).toISOString(),
      new Date(nowMs - 30 * 60 * 1000).toISOString(),
      new Date(nowMs - 10 * 60 * 1000).toISOString(),
      new Date(nowMs - 5 * 60 * 1000).toISOString(),
    ];
    const t60 = evaluateThrottle(fourCalls, nowMs);
    expect(t60.allowed).toBe(false);
    expect(t60.nextAvailableAt).toBe(new Date(nowMs + 10 * 60 * 1000).toISOString());

    const eighteenCalls = Array.from({ length: 18 }, (_, i) =>
      new Date(nowMs - (23 - i) * 60 * 60 * 1000 - 30 * 60 * 1000).toISOString(),
    );
    const t24 = evaluateThrottle(eighteenCalls, nowMs);
    expect(t24.allowed).toBe(false);
    expect(t24.count24h).toBe(18);
    expect(t24.nextAvailableAt).toBe(
      new Date(Date.parse(eighteenCalls[0]!) + 24 * 60 * 60 * 1000).toISOString(),
    );
  });
});

describe("hubspot-goae-sync handler", () => {
  function setup(overrides?: Partial<HubspotGoaeSyncDeps>, initialDb?: Partial<InMemoryDb>) {
    const db: InMemoryDb = {
      settings: {
        id: 1,
        mode: "testlauf",
        sync_start_at: null,
        last_run_at: null,
        last_run_ok: null,
        last_run_error: null,
      },
      logs: [],
      calls: [],
      ...initialDb,
    };
    const admin = createMockAdminClient(db);
    const waitUntilPromises: Promise<unknown>[] = [];
    const captureSpy = vi.fn(async (): Promise<CaptureLeadCallOutcome> => ({
      httpStatus: 200,
      bodyText: JSON.stringify({ success: true, hfx_customer_number: "HFX-I88888" }),
      bodyJson: { success: true, hfx_customer_number: "HFX-I88888" },
      networkOrTimeoutError: null,
    }));
    const fetchHubspotSpy = vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const requireAdminSpy = vi.fn(async () => ({ userId: "admin-1", admin }));

    const deps: HubspotGoaeSyncDeps = {
      corsHeaders: CORS,
      authenticateCron: () => new Response("Unauthorized", { status: 401 }),
      requireAdmin: requireAdminSpy,
      createAdminClient: () => admin,
      getHubspotServiceKey: () => "hs-test-key",
      fetchHubspot: fetchHubspotSpy,
      callCaptureLead: captureSpy,
      waitUntil: (p) => { waitUntilPromises.push(p); },
      now: () => Date.parse("2026-12-04T12:00:00.000Z"),
      ...overrides,
    };

    return { db, deps, handler: createHubspotGoaeSyncHandler(deps), waitUntilPromises, captureSpy, fetchHubspotSpy, requireAdminSpy };
  }

  it("Auth order: Cron returns 202 + waitUntil; failed cron falls through to Portal admin; unauthorized returns 401/403", async () => {
    const { handler, waitUntilPromises, requireAdminSpy } = setup({
      authenticateCron: () => null,
    });
    const cronRes = await handler(new Request("https://example.test", { method: "POST" }));
    expect(cronRes.status).toBe(202);
    expect(requireAdminSpy).not.toHaveBeenCalled();
    expect(waitUntilPromises).toHaveLength(1);
    await Promise.all(waitUntilPromises);

    const { handler: portalHandler, requireAdminSpy: portalAdminSpy } = setup({
      authenticateCron: () => new Response("Unauthorized", { status: 401 }),
    });
    const portalRes = await portalHandler(
      new Request("https://example.test", {
        method: "POST",
        headers: { Authorization: "Bearer admin-jwt" },
        body: JSON.stringify({ action: "run" }),
      }),
    );
    expect(portalRes.status).toBe(200);
    expect(portalAdminSpy).toHaveBeenCalledTimes(1);

    const { handler: deniedHandler } = setup({
      authenticateCron: () => new Response("Unauthorized", { status: 401 }),
      requireAdmin: async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: CORS }),
    });
    const deniedRes = await deniedHandler(
      new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "run" }) }),
    );
    expect(deniedRes.status).toBe(403);
  });

  it("Testlauf first run caps at 10 newest, never calls capture-lead, leaves hubspot_sync_calls empty", async () => {
    const fifteen = Array.from({ length: 15 }, (_, i) =>
      makeSubmission({
        conversionId: `conv-${i + 1}`,
        submittedAt: Date.parse("2026-12-04T11:00:00.000Z") - i * 60_000,
      }),
    );
    const { db, handler, captureSpy } = setup({
      fetchHubspot: async () => new Response(JSON.stringify({ results: fifteen }), { status: 200 }),
    });

    const res = await handler(
      new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "run" }) }),
    );
    expect(res.status).toBe(200);
    expect(db.logs).toHaveLength(10);
    expect(db.logs.every((r) => r.status === "vorgemerkt")).toBe(true);
    expect(captureSpy).not.toHaveBeenCalled();
    expect(db.calls).toHaveLength(0);
    expect(db.settings.last_run_ok).toBe(true);
  });

  it("Recovers stuck in_arbeit rows older than 5 min to wartet (+15m) or aufgegeben at 12 attempts", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const { db, handler } = setup(
      { now: () => nowMs },
      {
        logs: [
          {
            conversion_id: "stuck-1",
            form_id: HUBSPOT_GOAE_FORM_ID,
            submitted_at: "2026-12-04T11:00:00.000Z",
            page_url: null,
            email: "a@example.de",
            praxis_name: "Praxis A",
            payload: mapHubSpotSubmission(makeSubmission({ conversionId: "stuck-1" })).payload,
            status: "in_arbeit",
            attempts: 2,
            next_attempt_at: null,
            last_attempt_at: new Date(nowMs - 6 * 60 * 1000).toISOString(),
            last_http_status: null,
            last_error: null,
            hfx_customer_number: null,
            created_at: "2026-12-04T11:00:00.000Z",
            updated_at: "2026-12-04T11:54:00.000Z",
            sent_at: null,
          },
          {
            conversion_id: "stuck-expired",
            form_id: HUBSPOT_GOAE_FORM_ID,
            submitted_at: "2026-12-04T11:00:00.000Z",
            page_url: null,
            email: "b@example.de",
            praxis_name: "Praxis B",
            payload: mapHubSpotSubmission(makeSubmission({ conversionId: "stuck-expired" })).payload,
            status: "in_arbeit",
            attempts: 11,
            next_attempt_at: null,
            last_attempt_at: new Date(nowMs - 10 * 60 * 1000).toISOString(),
            last_http_status: null,
            last_error: null,
            hfx_customer_number: null,
            created_at: "2026-12-04T11:00:00.000Z",
            updated_at: "2026-12-04T11:50:00.000Z",
            sent_at: null,
          },
        ],
      },
    );

    await handler(new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "run" }) }));
    const r1 = db.logs.find((r) => r.conversion_id === "stuck-1")!;
    expect(r1.status).toBe("wartet");
    expect(r1.attempts).toBe(3);
    expect(r1.next_attempt_at).toBe(new Date(nowMs + 15 * 60 * 1000).toISOString());
    expect(r1.last_error).toBe("Ergebnis unbekannt, wird wiederholt");

    const r2 = db.logs.find((r) => r.conversion_id === "stuck-expired")!;
    expect(r2.status).toBe("aufgegeben");
    expect(r2.attempts).toBe(12);
  });

  it("Aktiv mode respects sync_start_at, max 3 calls/run, 60s time budget, and 24h email duplicate", async () => {
    let clock = Date.parse("2026-12-04T12:00:00.000Z");
    const subs = [
      makeSubmission({ conversionId: "old-before-start", submittedAt: Date.parse("2026-12-04T09:00:00.000Z") }),
      makeSubmission({
        conversionId: "new-1",
        submittedAt: Date.parse("2026-12-04T10:01:00.000Z"),
        values: [
          { name: "name", value: "Praxis 1" }, { name: "firstname", value: "A" },
          { name: "lastname", value: "B" }, { name: "email", value: "one@example.de" }, { name: "zip", value: "50667" },
        ],
      }),
      makeSubmission({
        conversionId: "new-dup",
        submittedAt: Date.parse("2026-12-04T10:02:00.000Z"),
        values: [
          { name: "name", value: "Praxis 1 Dup" }, { name: "firstname", value: "A" },
          { name: "lastname", value: "B" }, { name: "email", value: " ONE@example.de " }, { name: "zip", value: "50667" },
        ],
      }),
      makeSubmission({
        conversionId: "new-2",
        submittedAt: Date.parse("2026-12-04T10:03:00.000Z"),
        values: [
          { name: "name", value: "Praxis 2" }, { name: "firstname", value: "C" },
          { name: "lastname", value: "D" }, { name: "email", value: "two@example.de" }, { name: "zip", value: "50667" },
        ],
      }),
    ];

    const { db, handler, captureSpy } = setup(
      {
        now: () => clock,
        fetchHubspot: async () => new Response(JSON.stringify({ results: [...subs].reverse() }), { status: 200 }),
        callCaptureLead: async () => {
          clock += 65_000; // exceed 60s time budget after first call
          return {
            httpStatus: 200,
            bodyText: JSON.stringify({ success: true, hfx_customer_number: "HFX-I77777" }),
            bodyJson: { success: true, hfx_customer_number: "HFX-I77777" },
            networkOrTimeoutError: null,
          };
        },
      },
      {
        settings: {
          id: 1,
          mode: "aktiv",
          sync_start_at: "2026-12-04T10:00:00.000Z",
          last_run_at: null,
          last_run_ok: null,
          last_run_error: null,
        },
      },
    );

    await handler(new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "run" }) }));
    expect(db.logs.find((r) => r.conversion_id === "old-before-start")).toBeUndefined();
    expect(db.logs.find((r) => r.conversion_id === "new-1")?.status).toBe("gesendet");
    // Time budget hit after new-1 -> new-dup and new-2 remain wartet for next run
    expect(db.calls).toHaveLength(1);
    expect(captureSpy).not.toHaveBeenCalled(); // custom callCaptureLead used

    // Second run: new-dup becomes dublette, new-2 is sent
    await handler(new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "run" }) }));
    expect(db.logs.find((r) => r.conversion_id === "new-dup")?.status).toBe("dublette");
    expect(db.logs.find((r) => r.conversion_id === "new-2")?.status).toBe("gesendet");
    expect(db.calls).toHaveLength(2);
  });

  it("send_now respects throttle without incrementing attempts and allows sending in testlauf", async () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const { db, handler, captureSpy } = setup(
      { now: () => nowMs },
      {
        logs: [
          {
            conversion_id: "manual-1",
            form_id: HUBSPOT_GOAE_FORM_ID,
            submitted_at: "2026-12-04T11:00:00.000Z",
            page_url: null,
            email: "m@example.de",
            praxis_name: "Praxis M",
            payload: mapHubSpotSubmission(makeSubmission({ conversionId: "manual-1" })).payload,
            status: "vorgemerkt",
            attempts: 0,
            next_attempt_at: null,
            last_attempt_at: null,
            last_http_status: null,
            last_error: null,
            hfx_customer_number: null,
            created_at: "2026-12-04T11:00:00.000Z",
            updated_at: "2026-12-04T11:00:00.000Z",
            sent_at: null,
          },
        ],
        calls: [1, 2, 3, 4].map((i) => ({
          id: i,
          conversion_id: `prev-${i}`,
          called_at: new Date(nowMs - i * 5 * 60 * 1000).toISOString(),
        })),
      },
    );

    const throttledRes = await handler(
      new Request("https://example.test", {
        method: "POST",
        body: JSON.stringify({ action: "send_now", conversion_id: "manual-1" }),
      }),
    );
    expect(throttledRes.status).toBe(429);
    const throttledBody = await throttledRes.json();
    expect(throttledBody.error).toContain("Grenze erreicht, nächster Versand möglich ab");
    expect(db.logs[0]!.attempts).toBe(0);
    expect(db.calls).toHaveLength(4);
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("activate sets sync_start_at and deactivate preserves sync_start_at", async () => {
    const { db, handler } = setup();
    const actRes = await handler(
      new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "activate" }) }),
    );
    expect(actRes.status).toBe(200);
    expect(db.settings.mode).toBe("aktiv");
    expect(db.settings.sync_start_at).toBe("2026-12-04T12:00:00.000Z");

    const deactRes = await handler(
      new Request("https://example.test", { method: "POST", body: JSON.stringify({ action: "deactivate" }) }),
    );
    expect(deactRes.status).toBe(200);
    expect(db.settings.mode).toBe("testlauf");
    expect(db.settings.sync_start_at).toBe("2026-12-04T12:00:00.000Z");
  });

  it("Catch in executeSyncRun writes last_run_at, last_run_ok=false and sanitized 500-char last_run_error (Cron and Portal)", async () => {
    const longErr = `DB-Fehler bei arzt@praxis.de: ${"E".repeat(600)}`;
    const nowMs = Date.parse("2026-12-04T12:30:00.000Z");
    const { db, handler, waitUntilPromises } = setup({
      now: () => nowMs,
      authenticateCron: () => null,
      createAdminClient: () => {
        const realAdmin = createMockAdminClient(db);
        return {
          from: (table: "hubspot_sync_settings" | "hubspot_sync_log" | "hubspot_sync_calls") => {
            if (table === "hubspot_sync_log") {
              return {
                select: () => ({
                  eq: () => ({
                    lt: () => Promise.resolve({ data: null, error: { message: longErr } }),
                  }),
                }),
              };
            }
            return realAdmin.from(table);
          },
        };
      },
    });

    const cronRes = await handler(new Request("https://example.test", { method: "POST" }));
    expect(cronRes.status).toBe(202);
    await Promise.all(waitUntilPromises);

    expect(db.settings.last_run_at).toBe("2026-12-04T12:30:00.000Z");
    expect(db.settings.last_run_ok).toBe(false);
    expect(db.settings.last_run_error?.length).toBeLessThanOrEqual(500);
    expect(db.settings.last_run_error).not.toContain("arzt@praxis.de");
    expect(db.settings.last_run_error).toContain("[redacted]");
  });
});