// Execute the actual handler and generated authentication helper offline.
// No deployed function, real contracts, mail, provider calls or credentials.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import ts from "typescript";

type Row = Record<string, any>;
type Handler = (request: Request) => Promise<Response>;
const SECRET = "offline-managed-cron-secret";
const ROOT = `${process.cwd()}/supabase/functions/`;
const transpile = (path: string) => ts.transpileModule(
  readFileSync(path, "utf8").replace(/^import .*;?\s*$/gm, "").replace(/^export /gm, ""),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText;

function contract(id = "001", end: string | null = "2026-11-29", status = "aktiv"): Row {
  return {
    id, status, effective_end_date: end, customer_id: "offline-customer",
    product_name: "HFX GOÄ", praxis: "Offline-Praxis", customer_name: "Offline",
    contract_number: `OFFLINE-${id}`, hfx_customer_number: `OFFLINE-${id}`,
  };
}

function fixture(rows: Row[] = [contract()], options: { secret?: string; race?: boolean } = {}) {
  const tables: Record<string, Row[]> = { contracts: rows, fibu_events: [], customer_events: [] };
  const writes: { table: string; action: string; value: Row }[] = [];
  let fail: string | undefined;
  let race = options.race ?? false;
  const db = { from: (table: string) => {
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
        tables[table].push({ ...value, id: `${table}-${tables[table].length}`, correction_of_event_id: null });
        return { data: null, error: null };
      }
      if (action === "update") {
        writes.push({ table, action, value });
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
  let handler: Handler | undefined;
  const Deno = {
    serve: (fn: Handler) => { handler = fn; },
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
  new Function("Deno", "createClient", "corsHeaders", "authenticateCronRequest", "console",
    transpile(`${ROOT}contract-lifecycle-sweep/index.ts`),
  )(Deno, createClient, { "Access-Control-Allow-Origin": "*" }, authenticateCronRequest, logs);
  if (!handler) throw new Error("Handler not registered");
  return { handler, tables, writes, createClient, logs, failNext: (stage: string) => { fail = stage; } };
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
  it("writes exact existing FiBu and customer fields, then only updates status", async () => {
    clock(); const f = fixture(); await f.handler(request());
    expect(f.writes.map(write => write.table)).toEqual(["fibu_events", "customer_events", "contracts"]);
    expect(f.writes[0]?.value).toEqual({
      event_type: "cancellation_created", source_module: "contracts", source_reference_id: "001", contract_id: "001",
      customer_id: "offline-customer", product_name: "HFX GOÄ", amount_net: 0, tax_amount: 0, amount_gross: 0,
      currency: "EUR", status: "draft", export_status: "open", occurred_at: "2026-11-30T23:30:00.000Z",
      description: "Vertrag beendet – Offline-Praxis – HFX GOÄ (OFFLINE-001)", created_by: null,
      metadata: { contract_id: "001", contract_number: "OFFLINE-001", product_name: "HFX GOÄ", hfx_customer_number: "OFFLINE-001", new_status: "beendet", changed_by: null },
    });
    expect(f.writes[1]?.value).toEqual({
      event_type: "CONTRACT_STATUS_CHANGED", entity_type: "contract", entity_id: "001", contract_id: "001",
      hfx_customer_number: "OFFLINE-001", lead_id: null, created_by: null,
      event_data: { old_status: "aktiv", new_status: "beendet", source: "contract_lifecycle_sweep" },
    });
    expect(f.writes[2]?.value).toEqual({ status: "beendet" });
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