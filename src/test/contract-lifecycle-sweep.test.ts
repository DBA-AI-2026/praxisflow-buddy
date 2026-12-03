// Execute the actual sweep handler and generated authentication helper offline.
// No deployed function, real contracts, mail, provider calls or credentials.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import ts from "typescript";
import {
  createContractLifecycleSweepHandler,
  parseQodiaAutoCancelEnabled,
  ALERT_RECIPIENTS,
  type CancelInvokeParams,
  type CancelInvokeResult,
} from "../../supabase/functions/contract-lifecycle-sweep/handler";
import { hasDeactivationProblem, type ProviderStatusRow } from "../components/pipeline/QodiaStatusBadges";

type Row = Record<string, any>;
type Handler = (request: Request) => Promise<Response>;
const SECRET = "offline-managed-cron-secret";
const SERVICE_KEY = "offline-service-role-key";
const ROOT = `${process.cwd()}/supabase/functions/`;
const transpile = (path: string) => ts.transpileModule(
  readFileSync(path, "utf8").replace(/^import .*;?\s*$/gm, "").replace(/^export /gm, ""),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText;

function contract(
  id = "001",
  end: string | null = "2026-11-29",
  status = "aktiv",
  product = "HFX GOÄ",
): Row {
  return {
    id, status, effective_end_date: end, customer_id: "offline-customer",
    product_name: product, praxis: "Offline-Praxis", customer_name: "Offline",
    contract_number: `OFFLINE-${id}`, hfx_customer_number: `OFFLINE-${id}`,
  };
}

interface FixtureOptions {
  secret?: string;
  autoCancelEnabled?: boolean;
  race?: boolean;
  providerRows?: Row[];
  products?: Row[];
  cancelImpl?: (params: CancelInvokeParams, tables: Record<string, Row[]>) => Promise<CancelInvokeResult>;
  sendMailImpl?: (params: { to: string[]; subject: string; html: string }) => Promise<void>;
  adminAuth?: boolean;
}

const DEFAULT_PRODUCTS: Row[] = [
  { name: "HFX GOÄ", provider_flags: { qodia: true } },
  { name: "HFX GOÄ - die KI für ihre Privatabrechnung", provider_flags: { qodia: true } },
  { name: "HFX GOÄ/GOZ Live-Check", provider_flags: { qodia: true } },
  { name: "HFX EBM", provider_flags: { honorarplus: true } },
  { name: "HFX Doku", provider_flags: {} },
];

function fixture(rows: Row[] = [contract()], options: FixtureOptions = {}) {
  const tables: Record<string, Row[]> = {
    contracts: rows,
    fibu_events: [],
    customer_events: [],
    contract_provider_status: options.providerRows ? [...options.providerRows] : [],
    products: options.products ? [...options.products] : [...DEFAULT_PRODUCTS],
  };
  const writes: { table: string; action: string; value: Row }[] = [];
  const callOrder: string[] = [];
  let fail: string | undefined;
  let race = options.race ?? false;

  const db = {
    rpc: vi.fn(async (name: string) => {
      throw new Error(`Unexpected rpc: ${name}`);
    }),
    from: (table: string) => {
    if (!tables[table]) throw new Error(`Unexpected table: ${table}`);
    const filters: ((row: Row) => boolean)[] = [];
    let action = "select", value: Row = {}, max = Infinity, sort = "";
    const field = (row: Row, key: string) => {
      const [parent, child] = key.split("->>");
      return child ? row[parent]?.[child] : row[key];
    };
    const q: any = {
      select: () => q,
      eq: (key: string, expected: unknown) => { filters.push(row => field(row, key) === expected); return q; },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(field(row, key))); return q; },
      is: (key: string, expected: unknown) => { filters.push(row => (field(row, key) ?? null) === expected); return q; },
      not: (key: string, operator: string, expected: unknown) => {
        expect(operator).toBe("is"); expect(expected).toBe(null);
        filters.push(row => field(row, key) != null); return q;
      },
      lt: (key: string, expected: string) => { filters.push(row => field(row, key) != null && field(row, key) < expected); return q; },
      gt: (key: string, expected: string) => { filters.push(row => field(row, key) > expected); return q; },
      order: (key: string) => { sort = key; return q; },
      limit: (limit: number) => { max = limit; return q; },
      insert: (data: Row) => { action = "insert"; value = data; return q; },
      update: (data: Row) => { action = "update"; value = data; return q; },
      upsert: (data: Row) => { action = "upsert"; value = data; return q; },
    };
    const run = async () => {
      if (fail === `${table}:${action}`) { fail = undefined; return { data: null, error: { code: "OFFLINE_FAILURE" } }; }
      let matches = tables[table].filter(row => filters.every(filter => filter(row)));
      if (sort) matches = [...matches].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])));
      matches = matches.slice(0, max);
      if (action === "insert") {
        if (table === "fibu_events") {
          if (race) {
            race = false;
            tables[table].push({ ...value, id: "race-event", correction_of_event_id: null });
            return { data: null, error: { code: "23505" } };
          }
          if (tables[table].some(row => row.source_reference_id === value.source_reference_id && row.event_type === value.event_type && !row.correction_of_event_id)) {
            return { data: null, error: { code: "23505" } };
          }
        }
        writes.push({ table, action, value });
        callOrder.push(`${table}:insert`);
        tables[table].push({ ...value, id: `${table}-${tables[table].length}`, correction_of_event_id: null });
        return { data: null, error: null };
      }
      if (action === "upsert") {
        writes.push({ table, action, value });
        callOrder.push(`${table}:upsert`);
        const exists = tables[table].some(
          (row) => row.contract_id === value.contract_id && row.provider === value.provider,
        );
        if (!exists) tables[table].push({ ...value });
        return { data: null, error: null };
      }
      if (action === "update") {
        writes.push({ table, action, value });
        callOrder.push(`${table}:update`);
        matches.forEach(row => Object.assign(row, value));
      }
      return { data: matches, error: null };
    };
    q.then = (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject);
    q.maybeSingle = async () => {
      const result = await run();
      return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : null };
    };
    return q;
  } };
  const Deno = {
    env: { get: (key: string) => {
      if (key === "LOVABLE_CRON_SECRET") return options.secret ?? SECRET;
      if (key === "LOVABLE_CRON_SECRET_PREVIOUS") return undefined;
      return "offline-config";
    } },
  };
  const authenticateCronRequest = new Function("Deno", "createHash", "timingSafeEqual",
    `${transpile(`${ROOT}_shared/cron-auth.ts`)}; return authenticateCronRequest;`,
  )(Deno, createHash, timingSafeEqual);
  const createClient = vi.fn(() => db);
  const logs = { log: vi.fn(), error: vi.fn() };
  const invokeCancelSubscription = vi.fn(async (params: CancelInvokeParams): Promise<CancelInvokeResult> => {
    callOrder.push(`qodia-cancel:${params.dryRun ? "dryRun" : "live"}:${params.contractId}`);
    if (options.cancelImpl) return options.cancelImpl(params, tables);
    if (params.dryRun) {
      return {
        ok: true, httpStatus: 200, status: "ready",
        email: `${params.contractId}@praxis.de`, endDate: "2026-11-29",
        detail: "Dry-Run: eindeutiger Kontotreffer", providerCalled: false, statusWrite: false,
      };
    }
    const row = tables.contract_provider_status.find((r) => r.contract_id === params.contractId && r.provider === "qodia");
    if (row) {
      row.qodia_deactivation_status = "sent";
      row.qodia_deactivation_error = null;
      row.qodia_deactivated_at = new Date().toISOString();
    }
    return { ok: true, httpStatus: 200, status: "sent", mapping: "success", detail: "Qodia-Abmeldung bestätigt", statusWrite: true, providerCalled: true };
  });
  const sendAlertMail = vi.fn(async (params: { to: string[]; subject: string; html: string }) => {
    if (options.sendMailImpl) return options.sendMailImpl(params);
  });

  const handler: Handler = createContractLifecycleSweepHandler({
    corsHeaders: { "Access-Control-Allow-Origin": "*" },
    isQodiaAutoCancelEnabled: () => options.autoCancelEnabled ?? false,
    authenticateCron: authenticateCronRequest,
    isServiceRole: (req) => (req.headers.get("Authorization") ?? "") === `Bearer ${SERVICE_KEY}`,
    requireAdmin: async () => options.adminAuth ? { userId: "admin-1" } : new Response("Forbidden", { status: 403 }),
    createAdminClient: createClient,
    invokeCancelSubscription,
    sendAlertMail,
    logger: logs,
  });

  return {
    handler, tables, writes, callOrder, createClient, logs,
    invokeCancelSubscription, sendAlertMail,
    failNext: (stage: string) => { fail = stage; },
  };
}

const request = (headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }, body = "{}") =>
  new Request("http://offline.test", { method: "POST", headers, body });
afterEach(() => vi.useRealTimers());
function clock() { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-30T23:30:00Z")); }

describe("UTC selection and approved side effects", () => {
  it("uses Nov 30 UTC even when Berlin is Dec 1; end day itself stays active", async () => {
    clock();
    const f = fixture([contract("past"), contract("today", "2026-11-30"), contract("future", "2026-12-01"), contract("no-end", null), contract("inactive", "2026-11-29", "beendet")]);
    const result = await (await f.handler(request())).json();
    expect(result).toMatchObject({ today_utc: "2026-11-30", candidates: 1, ended: 1, failed: 0 });
    expect(f.tables.contracts.map(row => row.status)).toEqual(["beendet", "aktiv", "aktiv", "aktiv", "beendet"]);
  });
  it("writes exact existing FiBu and customer fields, then only updates status (non-Qodia gate leaves provider table untouched)", async () => {
    clock(); const f = fixture([contract("001", "2026-11-29", "aktiv", "HFX EBM")]); await f.handler(request());
    expect(f.writes.map(write => write.table)).toEqual(["fibu_events", "customer_events", "contracts"]);
    expect(f.writes[0]?.value).toEqual({
      event_type: "cancellation_created", source_module: "contracts", source_reference_id: "001", contract_id: "001",
      customer_id: "offline-customer", product_name: "HFX EBM", amount_net: 0, tax_amount: 0, amount_gross: 0,
      currency: "EUR", status: "draft", export_status: "open", occurred_at: "2026-11-30T23:30:00.000Z",
      description: "Vertrag beendet – Offline-Praxis – HFX EBM (OFFLINE-001)", created_by: null,
      metadata: { contract_id: "001", contract_number: "OFFLINE-001", product_name: "HFX EBM", hfx_customer_number: "OFFLINE-001", new_status: "beendet", changed_by: null },
    });
    expect(f.writes[1]?.value).toEqual({
      event_type: "CONTRACT_STATUS_CHANGED", entity_type: "contract", entity_id: "001", contract_id: "001",
      hfx_customer_number: "OFFLINE-001", lead_id: null, created_by: null,
      event_data: { old_status: "aktiv", new_status: "beendet", source: "contract_lifecycle_sweep" },
    });
    expect(f.writes[2]?.value).toEqual({ status: "beendet" });
    expect(f.invokeCancelSubscription).not.toHaveBeenCalled();
    expect(f.tables.contract_provider_status).toHaveLength(0);
    await f.handler(request());
    expect(f.writes).toHaveLength(3);
  });
  for (const stage of ["fibu_events:select", "fibu_events:insert", "customer_events:select", "customer_events:insert", "contracts:update"]) {
    it(`keeps active after ${stage} failure; retry finishes without duplicate FiBu/history`, async () => {
      clock(); const f = fixture(); f.failNext(stage);
      const response = await f.handler(request());
      expect(response.status).toBe(207);
      expect(f.tables.contracts[0]?.status).toBe("aktiv");
      expect((await (await f.handler(request())).json()).ended).toBe(1);
      expect(f.tables.contracts[0]?.status).toBe("beendet");
      expect(f.tables.fibu_events).toHaveLength(1);
      expect(f.tables.customer_events).toHaveLength(1);
    });
  }
  it("one failure does not block the next contract", async () => {
    clock(); const f = fixture([contract("001"), contract("002")]); f.failNext("fibu_events:insert");
    expect(await (await f.handler(request())).json()).toMatchObject({ candidates: 2, ended: 1, failed: 1 });
    expect(f.tables.contracts.map(row => row.status)).toEqual(["aktiv", "beendet"]);
  });
  it("handles a concurrent FiBu unique conflict by verifying the persisted event", async () => {
    clock(); const f = fixture([contract()], { race: true });
    expect(await (await f.handler(request())).json()).toMatchObject({ ended: 1, failed: 0, fibu_created: 0 });
    expect(f.tables.fibu_events).toHaveLength(1);
  });
  it("does not modify or accept an existing legacy gekuendigt event", async () => {
    clock(); const f = fixture();
    f.tables.fibu_events.push({ id: "legacy", event_type: "cancellation_created", source_reference_id: "001", metadata: { new_status: "gekuendigt" } });
    const result = await (await f.handler(request())).json();
    expect(result.errors).toEqual([{ contract_id: "001", stage: "fibu", code: "FIBU_STATUS_CONFLICT" }]);
    expect(f.writes).toHaveLength(0);
    expect(f.tables.contracts[0]?.status).toBe("aktiv");
  });
  it("keyset pagination processes 201 contracts without skipping rows after updates", async () => {
    clock(); const f = fixture(Array.from({ length: 201 }, (_, i) => contract(String(i).padStart(4, "0"))));
    expect(await (await f.handler(request())).json()).toMatchObject({ candidates: 201, ended: 201, failed: 0 });
    expect(f.tables.contracts.filter(row => row.status === "aktiv")).toHaveLength(0);
  });
  it("selection failure is visible and makes no changes", async () => {
    clock(); const f = fixture(); f.failNext("contracts:select");
    expect((await f.handler(request())).status).toBe(500);
    expect(f.writes).toHaveLength(0);
  });
});

describe("Managed cron authentication", () => {
  it("rejects missing, wrong and legacy credentials before database access", async () => {
    const f = fixture();
    for (const headers of [{}, { authorization: "Bearer wrong" }, { "x-cron-secret": SECRET }]) {
      expect((await f.handler(request(headers))).status).toBe(401);
    }
    expect(f.createClient).not.toHaveBeenCalled();
  });
  it("missing managed secret fails closed", async () => {
    const f = fixture([], { secret: "" });
    expect((await f.handler(request())).status).toBe(500);
    expect(f.createClient).not.toHaveBeenCalled();
  });
  it("rejects body-controlled date overrides and malformed JSON", async () => {
    const f = fixture();
    for (const body of ['{"today":"2030-01-01"}', "[]", "null", "{"]) {
      expect((await f.handler(request(undefined, body))).status).toBe(400);
    }
    expect(f.createClient).not.toHaveBeenCalled();
  });
  it("OPTIONS and GET do not access data", async () => {
    const f = fixture();
    expect((await f.handler(new Request("http://offline.test", { method: "OPTIONS" }))).status).toBe(200);
    expect((await f.handler(new Request("http://offline.test"))).status).toBe(405);
    expect(f.createClient).not.toHaveBeenCalled();
  });
});

describe("Phase B Step C: Qodia deactivation, retry, gate, alerts and dryRun", () => {
  it("enables live cancellation only for the exact opt-in value", () => {
    expect(parseQodiaAutoCancelEnabled("true")).toBe(true);
    for (const value of [undefined, "", "false", "TRUE", "1", " true "]) {
      expect(parseQodiaAutoCancelEnabled(value)).toBe(false);
    }
  });

  it("keeps FiBu/history/status live with the flag off but makes no Qodia call, status write, retry or alert", async () => {
    clock();
    const f = fixture(
      [
        contract("off-ending", "2026-11-29", "aktiv", "HFX GOÄ"),
        contract("off-retry", "2026-11-20", "beendet", "HFX GOÄ"),
      ],
      {
        providerRows: [
          { contract_id: "off-retry", provider: "qodia", qodia_deactivation_status: "failed" },
        ],
      },
    );
    const res = await f.handler(request());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ended: 1,
      failed: 0,
      fibu_created: 1,
      customer_events_created: 1,
      qodia: { enabled: false, skipped_disabled: 1, attempted: 0, retried: 0, sent: 0, failed: 0, alert_mail_sent: false },
    });
    expect(f.tables.contracts.find((row) => row.id === "off-ending")?.status).toBe("beendet");
    expect(f.invokeCancelSubscription).not.toHaveBeenCalled();
    expect(f.sendAlertMail).not.toHaveBeenCalled();
    expect(f.writes.filter((write) => write.table === "contract_provider_status")).toHaveLength(0);
    expect(f.tables.contract_provider_status[0]?.qodia_deactivation_status).toBe("failed");
  });

  it("calls qodia-cancel-subscription strictly after FiBu -> customer_events -> beendet and sends no alert on success", async () => {
    clock();
    const f = fixture([contract("q1")], {
      autoCancelEnabled: true,
      providerRows: [{ contract_id: "q1", provider: "qodia" }],
    });
    const res = await f.handler(request());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ended: 1, failed: 0, qodia: { enabled: true, attempted: 1, sent: 1, failed: 0, not_applicable: 0, alert_mail_sent: false } });
    expect(f.callOrder).toEqual([
      "fibu_events:insert",
      "customer_events:insert",
      "contracts:update",
      "contract_provider_status:update",
      "qodia-cancel:live:q1",
    ]);
    expect(f.invokeCancelSubscription).toHaveBeenCalledWith({ contractId: "q1", dryRun: false });
    expect(f.sendAlertMail).not.toHaveBeenCalled();
  });

  it("never rolls back beendet when Qodia cancel fails, persists failed on transport error, and sends alert mail", async () => {
    clock();
    const f = fixture([contract("q-fail")], {
      autoCancelEnabled: true,
      providerRows: [{ contract_id: "q-fail", provider: "qodia" }],
      cancelImpl: async () => { throw new Error("Qodia Gateway 502"); },
    });
    const res = await f.handler(request());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(f.tables.contracts[0]?.status).toBe("beendet");
    expect(body.qodia).toMatchObject({ attempted: 1, sent: 0, failed: 1, alert_mail_sent: true });
    expect(f.tables.contract_provider_status[0]).toMatchObject({
      contract_id: "q-fail",
      provider: "qodia",
      qodia_deactivation_status: "failed",
      qodia_deactivation_error: "Error: Qodia Gateway 502",
    });
    expect(f.sendAlertMail).toHaveBeenCalledTimes(1);
    const mail = f.sendAlertMail.mock.calls[0]?.[0];
    expect(mail?.to).toEqual([...ALERT_RECIPIENTS]);
    expect(mail?.html).toContain("OFFLINE-q-fail");
    expect(mail?.html).toContain("Qodia Gateway 502");
  });

  it("retries ended Qodia contracts in pending/failed without touching manual/sent/null or reopening contracts", async () => {
    clock();
    const f = fixture(
      [
        contract("r-pending", "2026-11-20", "beendet"),
        contract("r-failed", "2026-11-21", "beendet"),
        contract("r-manual", "2026-11-30", "beendet"),
        contract("r-sent", "2026-11-22", "beendet"),
        contract("r-legacy-null", null, "beendet"),
        contract("r-active-failed", "2026-12-31", "aktiv"),
      ],
      {
        autoCancelEnabled: true,
        providerRows: [
          { contract_id: "r-pending", provider: "qodia", qodia_deactivation_status: "pending" },
          { contract_id: "r-failed", provider: "qodia", qodia_deactivation_status: "failed", qodia_deactivation_error: "Timeout" },
          { contract_id: "r-manual", provider: "qodia", qodia_deactivation_status: "manual" },
          { contract_id: "r-sent", provider: "qodia", qodia_deactivation_status: "sent" },
          { contract_id: "r-legacy-null", provider: "qodia", qodia_deactivation_status: null },
          { contract_id: "r-active-failed", provider: "qodia", qodia_deactivation_status: "failed" },
        ],
      },
    );
    const body = await (await f.handler(request())).json();
    expect(body).toMatchObject({ candidates: 0, ended: 0, qodia: { attempted: 0, retried: 2, sent: 2, failed: 0, alert_mail_sent: false } });
    expect(f.invokeCancelSubscription.mock.calls.map((c) => c[0]?.contractId)).toEqual(["r-failed", "r-pending"]);
    expect(f.tables.fibu_events).toHaveLength(0);
    expect(f.tables.customer_events).toHaveLength(0);
    expect(f.sendAlertMail).not.toHaveBeenCalled();
  });

  it("does not retry a contract twice in the same sweep when Phase 1 already failed", async () => {
    clock();
    const f = fixture([contract("same-run")], {
      autoCancelEnabled: true,
      providerRows: [{ contract_id: "same-run", provider: "qodia" }],
      cancelImpl: async ({ contractId }, tables) => {
        const row = tables.contract_provider_status.find((r) => r.contract_id === contractId);
        if (row) {
          row.qodia_deactivation_status = "failed";
          row.qodia_deactivation_error = "Lookup 0 Treffer";
        }
        return { ok: true, httpStatus: 200, status: "failed", detail: "Lookup 0 Treffer", statusWrite: true };
      },
    });
    const body = await (await f.handler(request())).json();
    expect(f.invokeCancelSubscription).toHaveBeenCalledTimes(1);
    expect(body.qodia).toMatchObject({ attempted: 1, retried: 0, failed: 1, alert_mail_sent: true });
  });

  it("dryRun previews ending and retry Qodia contracts with resolved emails without writes, live calls or emails", async () => {
    clock();
    const f = fixture(
      [
        contract("due-qodia", "2026-11-29", "aktiv", "HFX GOÄ"),
        contract("due-ebm", "2026-11-29", "aktiv", "HFX EBM"),
        contract("retry-qodia", "2026-11-25", "beendet", "HFX GOÄ"),
      ],
      {
        providerRows: [
          { contract_id: "due-qodia", provider: "qodia" },
          { contract_id: "retry-qodia", provider: "qodia", qodia_deactivation_status: "failed", qodia_deactivation_error: "Timeout" },
        ],
        adminAuth: true,
      },
    );
    const res = await f.handler(request({ authorization: "Bearer admin-jwt" }, JSON.stringify({ dryRun: true })));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      dryRun: true,
      auto_cancel_enabled: false,
      providerCalled: false,
      statusWrite: false,
      alert_mail_sent: false,
      summary: { total: 3, ending: 2, retry: 1, ready: 2, failed: 0, not_applicable: 1 },
    });
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ contractId: "due-qodia", source: "ending", resolvedEmail: "due-qodia@praxis.de", previewStatus: "ready", mappingPreview: "would_cancel_subscription" }),
      expect.objectContaining({ contractId: "due-ebm", source: "ending", resolvedEmail: null, previewStatus: "not_applicable", mappingPreview: "skip_not_applicable" }),
      expect.objectContaining({ contractId: "retry-qodia", source: "retry", resolvedEmail: "retry-qodia@praxis.de", previewStatus: "ready", mappingPreview: "would_cancel_subscription" }),
    ]));
    expect(f.writes).toHaveLength(0);
    expect(f.tables.contracts[0]?.status).toBe("aktiv");
    expect(f.sendAlertMail).not.toHaveBeenCalled();
    expect(f.invokeCancelSubscription).toHaveBeenCalledTimes(2);
    expect(f.invokeCancelSubscription.mock.calls.every((c) => c[0]?.dryRun === true)).toBe(true);
  });

  it("gates identically: mixed-product carrier with row is candidate, Qodia-flag without row is failed/clarification, neither row nor flag is not_applicable", async () => {
    clock();
    const mixedCarrier = {
      ...contract("carrier-i01070", "2026-11-29", "aktiv", "HFX GOÄ - die KI für ihre Privatabrechnung, HFX EBM"),
      hfx_customer_number: "HFX-I01070",
    };
    const qodiaFlagWithoutRow = {
      ...contract("qodia-no-row", "2026-11-29", "aktiv", "HFX GOÄ - die KI für ihre Privatabrechnung"),
      hfx_customer_number: "HFX-I09999",
    };
    const nonQodiaWithoutRow = {
      ...contract("ebm-no-row", "2026-11-29", "aktiv", "HFX EBM"),
      hfx_customer_number: "HFX-I08888",
    };
    const f = fixture([mixedCarrier, qodiaFlagWithoutRow, nonQodiaWithoutRow], {
      autoCancelEnabled: true,
      providerRows: [{ contract_id: "carrier-i01070", provider: "qodia" }],
    });
    const res = await f.handler(request());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ended: 3,
      failed: 0,
      qodia: { enabled: true, attempted: 1, sent: 1, failed: 1, not_applicable: 1, alert_mail_sent: true },
    });
    expect(f.invokeCancelSubscription).toHaveBeenCalledTimes(1);
    expect(f.invokeCancelSubscription).toHaveBeenCalledWith({ contractId: "carrier-i01070", dryRun: false });
    // Qodia-flag without row -> persisted as failed (dashboard indicator) + alert mail, never silently not_applicable
    expect(f.tables.contract_provider_status.find((r) => r.contract_id === "qodia-no-row")).toMatchObject({
      contract_id: "qodia-no-row",
      provider: "qodia",
      qodia_deactivation_status: "failed",
      qodia_deactivation_error: expect.stringContaining("ohne Provider-Zeile"),
    });
    expect(f.sendAlertMail).toHaveBeenCalledTimes(1);
    expect(f.sendAlertMail.mock.calls[0]?.[0]?.html).toContain("HFX-I09999");
    // Neither row nor Qodia-flag -> not_applicable, no row written
    expect(f.tables.contract_provider_status.some((r) => r.contract_id === "ebm-no-row")).toBe(false);
  });

  it("dryRun gates identically: mixed-product carrier with row is ready, Qodia-flag without row is failed/missing_provider_row, non-Qodia is not_applicable", async () => {
    clock();
    const mixedCarrier = {
      ...contract("carrier-i01070", "2026-11-29", "aktiv", "HFX GOÄ - die KI für ihre Privatabrechnung, HFX EBM"),
      hfx_customer_number: "HFX-I01070",
    };
    const qodiaFlagWithoutRow = {
      ...contract("qodia-no-row", "2026-11-29", "aktiv", "HFX GOÄ - die KI für ihre Privatabrechnung"),
      hfx_customer_number: "HFX-I09999",
    };
    const nonQodiaWithoutRow = {
      ...contract("ebm-no-row", "2026-11-29", "aktiv", "HFX EBM"),
      hfx_customer_number: "HFX-I08888",
    };
    const f = fixture([mixedCarrier, qodiaFlagWithoutRow, nonQodiaWithoutRow], {
      providerRows: [{ contract_id: "carrier-i01070", provider: "qodia" }],
      adminAuth: true,
    });
    const res = await f.handler(request({ authorization: "Bearer admin-jwt" }, JSON.stringify({ dryRun: true })));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.summary).toMatchObject({ total: 3, ending: 3, ready: 1, failed: 1, not_applicable: 1 });
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        contractId: "carrier-i01070",
        gate: { provider: "qodia", applicable: true, hasProviderRow: true, hasQodiaProductFlag: null },
        previewStatus: "ready",
      }),
      expect.objectContaining({
        contractId: "qodia-no-row",
        gate: { provider: "qodia", applicable: true, hasProviderRow: false, hasQodiaProductFlag: true },
        previewStatus: "failed",
        mappingPreview: "missing_provider_row",
      }),
      expect.objectContaining({
        contractId: "ebm-no-row",
        gate: { provider: "qodia", applicable: false, hasProviderRow: false, hasQodiaProductFlag: false },
        previewStatus: "not_applicable",
      }),
    ]));
    expect(f.invokeCancelSubscription).toHaveBeenCalledTimes(1);
    expect(f.invokeCancelSubscription).toHaveBeenCalledWith({ contractId: "carrier-i01070", dryRun: true });
    expect(f.writes).toHaveLength(0);
    expect(f.sendAlertMail).not.toHaveBeenCalled();
  });

  it("hasDeactivationProblem flags only failed and pending rows for admin visibility", () => {
    const base = { provider: "qodia" } as ProviderStatusRow;
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: "failed" })).toBe(true);
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: "pending" })).toBe(true);
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: "sent" })).toBe(false);
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: "manual" })).toBe(false);
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: "not_applicable" })).toBe(false);
    expect(hasDeactivationProblem({ ...base, qodia_deactivation_status: null })).toBe(false);
    expect(hasDeactivationProblem(null)).toBe(false);
  });
});