// Executes the real handler offline: no deployed functions, live data or provider calls.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import { evaluateQodiaDeactivationGate, QODIA_PROVIDER } from "../../supabase/functions/_shared/qodiaGate";

type Handler = (request: Request) => Promise<Response>;
type Row = {
  id: string;
  hfx_customer_number: string | null;
  effective_end_date: string | null;
  product_name?: string | null;
  status?: string;
};
type ProviderReply = { status?: number; body?: unknown; throw?: Error };

const CONTRACT_ID = "bb838227-d725-41f0-80f0-9386a28e4c2a";
const HFX = "HFX-I01130";
const PROVIDER_EMAIL = "real-konto@example.test";
const END_DATE = "2026-11-30";
const USERS_URL = "https://auth.qodia.de/api/external/users";
const CANCEL_URL = "https://auth.qodia.de/api/external/cancel-subscription";
const DEFAULT_PRODUCTS = [
  { name: "HFX GOÄ - die KI für ihre Privatabrechnung", provider_flags: { qodia: true } },
  { name: "HFX GOÄ/GOZ Live-Check", provider_flags: { qodia: true } },
  { name: "HFX EBM", provider_flags: { honorarplus: true } },
  { name: "HFX Doku", provider_flags: {} },
];

function usersPage(users: unknown[] = [{ name: HFX, email: PROVIDER_EMAIL }], page = 1, totalPages = 1, total = users.length) {
  return { body: { success: true, users, pagination: { page, limit: 50, total, totalPages } } };
}

function fixture(options: {
  contract?: Row | null;
  contracts?: Row[];
  providerRows?: Array<{ contract_id: string; provider: string }>;
  products?: Array<{ name: string; provider_flags: Record<string, unknown> }>;
  apiKey?: string;
  users?: Array<ProviderReply | Error>;
  cancel?: ProviderReply | Error;
  role?: string;
  persistError?: boolean;
} = {}) {
  const contract = options.contract === undefined
    ? { id: CONTRACT_ID, hfx_customer_number: HFX, effective_end_date: END_DATE, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" }
    : options.contract;
  const contractRows = options.contracts ?? (contract ? [contract] : []);
  const providerRows = options.providerRows ?? contractRows.map((row) => ({ contract_id: row.id, provider: "qodia" }));
  const products = options.products ?? DEFAULT_PRODUCTS;
  const writes: Record<string, unknown>[] = [];
  const upserts: Record<string, unknown>[] = [];
  const rpc = vi.fn(async (name: string) => {
    throw new Error(`Unexpected rpc: ${name}`);
  });
  const selectedContractFields: string[] = [];
  const db = {
    rpc,
    from(table: string) {
      if (table === "contracts") {
        let id: string | undefined;
        let status: string | undefined;
        const q: any = {
          select: (fields: string) => { selectedContractFields.push(fields); return q; },
          eq: (key: string, value: string) => {
            if (key === "id") id = value;
            if (key === "status") status = value;
            return q;
          },
          order: () => q,
          maybeSingle: async () => ({ data: contractRows.find(row => row.id === id) ?? null, error: null }),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({
            data: contractRows
              .filter(row => !status || (row.status ?? "aktiv") === status)
              .sort((a, b) => String(a.hfx_customer_number).localeCompare(String(b.hfx_customer_number))),
            error: null,
          }).then(resolve),
        };
        return q;
      }
      if (table === "contract_provider_status") {
        let cid: string | undefined;
        let prov: string | undefined;
        let mode: "select" | "update" = "select";
        const q: any = {
          select: () => { mode = "select"; return q; },
          upsert: async (value: Record<string, unknown>) => {
            upserts.push(value);
            return { error: options.persistError ? { message: "offline upsert failure" } : null };
          },
          update: (value: Record<string, unknown>) => { mode = "update"; writes.push(value); return q; },
          eq: (key: string, value: string) => {
            if (key === "contract_id") cid = value;
            if (key === "provider") prov = value;
            return q;
          },
          maybeSingle: async () => ({
            data: providerRows.find((r) => r.contract_id === cid && r.provider === prov) ?? null,
            error: null,
          }),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({
            data: mode === "update" && options.persistError ? null : [{}],
            error: mode === "update" && options.persistError ? { message: "offline update failure" } : null,
          }).then(resolve),
        };
        return q;
      }
      if (table === "products") {
        let name: string | undefined;
        const q: any = {
          select: () => q,
          eq: (key: string, value: string) => {
            if (key === "name") name = value;
            return q;
          },
          maybeSingle: async () => ({
            data: products.find((p) => p.name === name) ?? null,
            error: null,
          }),
        };
        return q;
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };

  const userReplies: Array<ProviderReply | Error> = options.users ?? [usersPage()];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === USERS_URL) {
      const page = JSON.parse(String(init?.body)).page as number;
      const reply = userReplies[page - 1] ?? new Error(`Unexpected users page ${page}`);
      if (reply instanceof Error) throw reply;
      if (reply.throw) throw reply.throw;
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    }
    if (url === CANCEL_URL) {
      const reply = options.cancel ?? { body: { success: true } };
      if (reply instanceof Error) throw reply;
      if (reply.throw) throw reply.throw;
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    }
    throw new Error(`Unexpected URL ${url}`);
  });

  const admin = db;
  const requireActiveRole = vi.fn(async (_req: Request, roles: string[]) =>
    roles.includes(options.role ?? "admin")
      ? { userId: "offline-admin", email: null, roles: [options.role ?? "admin"], admin }
      : new Response("Forbidden", { status: 403 }));
  let handler: Handler | undefined;
  const source = readFileSync("supabase/functions/qodia-cancel-subscription/index.ts", "utf8")
    .replace(/^import[^\n]+\n/gm, "");
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const Deno = {
    serve: (fn: Handler) => { handler = fn; },
    env: { get: (key: string) => {
      if (key === "QODIA_API_KEY") return options.apiKey === undefined ? "offline-partner-key" : options.apiKey;
      if (key === "SUPABASE_SERVICE_ROLE_KEY") return "offline-service-key";
      if (key === "SUPABASE_URL") return "https://offline.invalid";
      return undefined;
    } },
  };
  new Function(
    "Deno", "createClient", "corsHeaders", "z", "requireActiveRole",
    "evaluateQodiaDeactivationGate", "QODIA_PROVIDER", "fetch", "console", code,
  )(
    Deno,
    () => db,
    { "Access-Control-Allow-Origin": "*" },
    z,
    requireActiveRole,
    evaluateQodiaDeactivationGate,
    QODIA_PROVIDER,
    fetchMock,
    { error: vi.fn(), log: vi.fn() },
  );
  if (!handler) throw new Error("Handler missing");

  const run = (body: unknown = { contractId: CONTRACT_ID }, headers: Record<string, string> = {
    Authorization: "Bearer offline-service-key",
  }) => handler!(new Request("http://offline.test", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }));
  return { run, handler, fetchMock, writes, upserts, rpc, requireActiveRole, selectedContractFields };
}

afterEach(() => vi.useRealTimers());

describe("qodia-cancel-subscription access and input", () => {
  it("allows service role without role lookup and admin through the existing guard", async () => {
    const internal = fixture();
    expect((await internal.run({ contractId: CONTRACT_ID, dryRun: true })).status).toBe(200);
    expect(internal.requireActiveRole).not.toHaveBeenCalled();
    const admin = fixture({ role: "admin" });
    expect((await admin.run({ contractId: CONTRACT_ID, dryRun: true }, { Authorization: "Bearer admin-jwt" })).status).toBe(200);
    expect(admin.requireActiveRole.mock.calls[0]?.[1]).toEqual(["admin"]);
  });
  it("rejects non-admin roles before contract reads or provider calls", async () => {
    const f = fixture({ role: "sales_lead" });
    expect((await f.run(undefined, { Authorization: "Bearer user-jwt" })).status).toBe(403);
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.fetchMock).not.toHaveBeenCalled();
  });
  it("rejects malformed, unknown and ambiguous modes", async () => {
    const f = fixture();
    for (const body of [{}, { contractId: "not-a-uuid" }, { contractId: CONTRACT_ID, unexpected: true }, { contractId: CONTRACT_ID, dryRun: true, verify: true }]) {
      expect((await f.run(body)).status).toBe(400);
    }
    expect(f.fetchMock).not.toHaveBeenCalled();
  });
  it("OPTIONS is non-mutating and other methods are rejected", async () => {
    const f = fixture();
    const options = await f.handler!(new Request("http://offline.test", { method: "OPTIONS" }));
    expect(options.status).toBe(200);
    expect(options.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect((await f.handler!(new Request("http://offline.test"))).status).toBe(405);
    expect(f.fetchMock).not.toHaveBeenCalled();
  });
});

describe("provider gate and exact account resolution", () => {
  it("treats neither provider row nor Qodia product flag as not_applicable without lookup, call or status row", async () => {
    const f = fixture({
      contract: { id: CONTRACT_ID, hfx_customer_number: HFX, effective_end_date: END_DATE, product_name: "HFX EBM" },
      providerRows: [],
    });
    const body = await (await f.run()).json();
    expect(body).toMatchObject({
      success: true, status: "not_applicable",
      gate: { provider: "qodia", applicable: false, hasProviderRow: false, hasQodiaProductFlag: false },
      providerCalled: false, statusWrite: false,
    });
    expect(f.fetchMock).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it("accepts mixed-product carrier I01070 with qodia provider row as candidate without RPC", async () => {
    const carrier = {
      id: CONTRACT_ID,
      hfx_customer_number: "HFX-I01070",
      effective_end_date: END_DATE,
      product_name: "HFX GOÄ - die KI für ihre Privatabrechnung, HFX EBM",
    };
    const f = fixture({
      contract: carrier,
      providerRows: [{ contract_id: CONTRACT_ID, provider: "qodia" }],
      users: [usersPage([{ name: "HFX-I01070", email: PROVIDER_EMAIL }])],
    });
    const dryBody = await (await f.run({ contractId: CONTRACT_ID, dryRun: true })).json();
    expect(dryBody).toMatchObject({
      success: true, status: "ready", email: PROVIDER_EMAIL,
      gate: { provider: "qodia", applicable: true, hasProviderRow: true },
      providerCalled: false, statusWrite: false,
    });
    const liveBody = await (await f.run({ contractId: CONTRACT_ID })).json();
    expect(liveBody).toMatchObject({
      success: true, status: "sent", email: PROVIDER_EMAIL, providerCalled: true, statusWrite: true,
    });
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it("treats Qodia product flag without provider row as failed/clarification, never silently not_applicable", async () => {
    const unsynced = {
      id: CONTRACT_ID,
      hfx_customer_number: HFX,
      effective_end_date: END_DATE,
      product_name: "HFX GOÄ - die KI für ihre Privatabrechnung",
    };
    const live = fixture({ contract: unsynced, providerRows: [] });
    const liveBody = await (await live.run()).json();
    expect(liveBody).toMatchObject({
      success: false, status: "failed", mapping: "missing_provider_row",
      gate: { provider: "qodia", applicable: true, hasProviderRow: false, hasQodiaProductFlag: true },
      providerCalled: false, statusWrite: true,
    });
    expect(live.fetchMock).not.toHaveBeenCalled();
    expect(live.writes[0]).toMatchObject({
      qodia_deactivation_status: "failed",
      qodia_deactivation_error: expect.stringContaining("ohne Provider-Zeile"),
      qodia_deactivation_attempted_at: expect.any(String),
    });

    const dry = fixture({ contract: unsynced, providerRows: [] });
    const dryBody = await (await dry.run({ contractId: CONTRACT_ID, dryRun: true })).json();
    expect(dryBody).toMatchObject({
      success: false, status: "failed", mapping: "missing_provider_row",
      providerCalled: false, statusWrite: false,
    });
    expect(dry.writes).toHaveLength(0);
    expect(dry.upserts).toHaveLength(0);
    expect(dry.fetchMock).not.toHaveBeenCalled();
  });
  it("dryRun returns the provider account mail and exact date without reading contracts.email or writing", async () => {
    const f = fixture();
    const body = await (await f.run({ contractId: CONTRACT_ID, dryRun: true })).json();
    expect(body).toMatchObject({
      success: true, status: "ready", email: PROVIDER_EMAIL, endDate: END_DATE,
      gate: { applicable: true }, providerCalled: false, statusWrite: false,
      lookup: { matches: 1, pages: 1, total: 1 },
    });
    expect(f.selectedContractFields[0]).not.toContain("email");
    expect(f.fetchMock).toHaveBeenCalledTimes(1);
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
  });
  it("single dryRun fills a missing end date with the neutral placeholder", async () => {
    const f = fixture({ contract: { id: CONTRACT_ID, hfx_customer_number: HFX, effective_end_date: null } });
    const body = await (await f.run({ contractId: CONTRACT_ID, dryRun: true })).json();
    expect(body).toMatchObject({
      success: true, status: "ready", endDate: "2026-12-31", endDatePlaceholder: true,
      providerCalled: false, statusWrite: false,
    });
    expect(f.writes).toHaveLength(0);
  });
  it("matches a complete location number exactly and never its main number", async () => {
    const location = { id: CONTRACT_ID, hfx_customer_number: `${HFX}-02`, effective_end_date: END_DATE };
    const f = fixture({ contract: location, users: [usersPage([
      { name: HFX, email: "wrong-main@example.test" },
      { name: `${HFX}-02`, email: PROVIDER_EMAIL },
    ], 1, 1, 2)] });
    const body = await (await f.run({ contractId: CONTRACT_ID, dryRun: true })).json();
    expect(body).toMatchObject({ success: true, email: PROVIDER_EMAIL, lookup: { matches: 1 } });
  });
  for (const [label, users] of [
    ["zero", []],
    ["multiple", [{ name: HFX, email: PROVIDER_EMAIL }, { name: HFX, email: PROVIDER_EMAIL }]],
    ["missing email", [{ name: HFX, email: " " }]],
  ] as const) {
    it(`${label} exact matches fail without cancel and persist an attempt`, async () => {
      const f = fixture({ users: [usersPage([...users])] });
      const body = await (await f.run()).json();
      expect(body).toMatchObject({ success: false, status: "failed", providerCalled: false, statusWrite: true });
      expect(f.fetchMock).toHaveBeenCalledTimes(1);
      expect(f.writes[0]).toMatchObject({ qodia_deactivation_status: "failed" });
      expect(f.writes[0]?.qodia_deactivation_attempted_at).toEqual(expect.any(String));
    });
  }
  it("incomplete or aborted pagination fails closed instead of using a partial match", async () => {
    const f = fixture({ users: [usersPage([{ name: HFX, email: PROVIDER_EMAIL }], 1, 2, 2), new Error("offline aborted page")] });
    const body = await (await f.run()).json();
    expect(body).toMatchObject({ success: false, status: "failed", providerCalled: false });
    expect(body.detail).toContain("offline aborted page");
    expect(f.fetchMock).toHaveBeenCalledTimes(2);
    expect(f.fetchMock.mock.calls.some(call => call[0] === CANCEL_URL)).toBe(false);
  });
  it("unreliable pagination metadata and loaded/total drift fail closed", async () => {
    for (const reply of [
      { body: { users: [{ name: HFX, email: PROVIDER_EMAIL }] } },
      usersPage([{ name: HFX, email: PROVIDER_EMAIL }], 1, 1, 2),
    ]) {
      const f = fixture({ users: [reply] });
      expect((await (await f.run()).json()).status).toBe("failed");
      expect(f.fetchMock.mock.calls.some(call => call[0] === CANCEL_URL)).toBe(false);
    }
  });
  for (const contract of [
    { id: CONTRACT_ID, hfx_customer_number: null, effective_end_date: END_DATE },
    { id: CONTRACT_ID, hfx_customer_number: HFX, effective_end_date: null },
  ]) {
    it("missing HFX or end date fails before lookup", async () => {
      const f = fixture({ contract });
      const body = await (await f.run()).json();
      expect(body).toMatchObject({ success: false, status: "failed", providerCalled: false });
      expect(f.fetchMock).not.toHaveBeenCalled();
      expect(f.writes[0]?.qodia_deactivation_status).toBe("failed");
    });
  }
  it("missing partner key aborts without lookup, cancel or status write", async () => {
    const f = fixture({ apiKey: "" });
    expect((await f.run()).status).toBe(500);
    expect(f.fetchMock).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
  });
});

describe("batch dryRun over active Qodia contracts", () => {
  const ids = [
    "00000000-0000-0000-0000-000000000001",
    "00000000-0000-0000-0000-000000000002",
    "00000000-0000-0000-0000-000000000003",
    "00000000-0000-0000-0000-000000000004",
    "00000000-0000-0000-0000-000000000005",
    "00000000-0000-0000-0000-000000000006",
  ];
  const batchContracts: Row[] = [
    { id: ids[0]!, hfx_customer_number: "HFX-A", effective_end_date: null, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung, HFX EBM" },
    { id: ids[1]!, hfx_customer_number: "HFX-B", effective_end_date: END_DATE, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" },
    { id: ids[2]!, hfx_customer_number: "HFX-C", effective_end_date: null, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" },
    { id: ids[3]!, hfx_customer_number: "HFX-D", effective_end_date: null, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" },
    { id: ids[4]!, hfx_customer_number: "HFX-INACTIVE", effective_end_date: null, status: "beendet", product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" },
    { id: ids[5]!, hfx_customer_number: "HFX-NON-QODIA", effective_end_date: null, product_name: "HFX EBM" },
  ];

  it("reports exact resolution per contract with one lookup, placeholder dates and no calls or writes", async () => {
    const f = fixture({
      contracts: batchContracts,
      providerRows: [
        { contract_id: ids[0]!, provider: "qodia" },
        { contract_id: ids[1]!, provider: "qodia" },
        { contract_id: ids[2]!, provider: "qodia" },
        { contract_id: ids[3]!, provider: "qodia" },
        { contract_id: ids[4]!, provider: "qodia" },
      ],
      users: [usersPage([
        { name: "HFX-A", email: "a@example.test" },
        { name: "HFX-B", email: "b@example.test" },
        { name: "HFX-C", email: "c1@example.test" },
        { name: "HFX-C", email: "c2@example.test" },
        { name: "HFX-INACTIVE", email: "inactive@example.test" },
        { name: "HFX-NON-QODIA", email: "other@example.test" },
      ], 1, 1, 6)],
    });
    const body = await (await f.run({ dryRun: true })).json();
    expect(body).toMatchObject({
      success: true, status: "completed", batch: true, dryRun: true,
      providerCalled: false, statusWrite: false, dryRunEndDatePlaceholder: "2026-12-31",
      lookup: { complete: true, pages: 1, total: 6 },
      summary: { contracts: 4, resolved: 2, failed: 2 },
    });
    expect(body.contracts).toHaveLength(4);
    expect(body.contracts[0]).toMatchObject({ hfxCustomerNumber: "HFX-A", status: "ready", email: "a@example.test", endDate: "2026-12-31", endDatePlaceholder: true, matches: 1 });
    expect(body.contracts[1]).toMatchObject({ hfxCustomerNumber: "HFX-B", status: "ready", email: "b@example.test", endDate: END_DATE, endDatePlaceholder: false, matches: 1 });
    expect(body.contracts[2]).toMatchObject({ hfxCustomerNumber: "HFX-C", status: "failed", matches: 2 });
    expect(body.contracts[3]).toMatchObject({ hfxCustomerNumber: "HFX-D", status: "failed", matches: 0 });
    expect(f.fetchMock).toHaveBeenCalledTimes(1);
    expect(f.fetchMock.mock.calls.some(call => call[0] === CANCEL_URL)).toBe(false);
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
  });

  it("batch dryRun flags Qodia product without provider row as missing_provider_row while excluding non-Qodia", async () => {
    const unsyncedId = "00000000-0000-0000-0000-000000000099";
    const f = fixture({
      contracts: [
        batchContracts[0]!,
        { id: unsyncedId, hfx_customer_number: "HFX-UNSYNCED", effective_end_date: null, product_name: "HFX GOÄ - die KI für ihre Privatabrechnung" },
        batchContracts[5]!,
      ],
      providerRows: [{ contract_id: ids[0]!, provider: "qodia" }],
      users: [usersPage([{ name: "HFX-A", email: "a@example.test" }], 1, 1, 1)],
    });
    const body = await (await f.run({ dryRun: true })).json();
    expect(body).toMatchObject({
      success: true, status: "completed", batch: true, dryRun: true,
      summary: { contracts: 2, resolved: 1, failed: 1 },
    });
    expect(body.contracts).toEqual(expect.arrayContaining([
      expect.objectContaining({ hfxCustomerNumber: "HFX-A", status: "ready", email: "a@example.test" }),
      expect.objectContaining({
        hfxCustomerNumber: "HFX-UNSYNCED",
        status: "failed",
        mapping: "missing_provider_row",
        gate: { provider: "qodia", applicable: true, hasProviderRow: false, hasQodiaProductFlag: true },
      }),
    ]));
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it("marks every selected contract failed when the shared pagination is incomplete", async () => {
    const f = fixture({
      contracts: batchContracts.slice(0, 2),
      users: [usersPage([{ name: "HFX-A", email: "a@example.test" }], 1, 2, 2), new Error("offline batch page aborted")],
    });
    const body = await (await f.run({ dryRun: true })).json();
    expect(body).toMatchObject({ success: false, status: "failed", lookup: { complete: false }, summary: { contracts: 2, resolved: 0, failed: 2 } });
    expect(body.contracts.every((row: Record<string, unknown>) => row.status === "failed")).toBe(true);
    expect(f.fetchMock.mock.calls.some(call => call[0] === CANCEL_URL)).toBe(false);
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
  });
});

describe("cancel call mapping and write modes", () => {
  it("verify performs the exact real call but never writes manual or other status", async () => {
    const f = fixture();
    const body = await (await f.run({ contractId: CONTRACT_ID, verify: true })).json();
    expect(body).toMatchObject({ success: true, status: "sent", providerCalled: true, statusWrite: false });
    expect(f.writes).toHaveLength(0);
    expect(f.upserts).toHaveLength(0);
    const call = f.fetchMock.mock.calls.find(entry => entry[0] === CANCEL_URL);
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ email: PROVIDER_EMAIL, endDate: END_DATE });
    expect(call?.[1]?.headers).toMatchObject({ "x-api-key": "offline-partner-key" });
    expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
  it("200 success:true writes sent, attempt, deactivation time and no error", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T09:30:00.000Z"));
    const f = fixture();
    const body = await (await f.run()).json();
    expect(body).toMatchObject({ success: true, status: "sent", mapping: "success", statusWrite: true });
    expect(f.writes[0]).toEqual({
      qodia_deactivation_status: "sent",
      qodia_deactivation_error: null,
      qodia_deactivation_attempted_at: "2026-12-03T09:30:00.000Z",
      qodia_deactivated_at: "2026-12-03T09:30:00.000Z",
    });
  });
  it("404 no active subscription maps to sent; 404 user not found maps to failed", async () => {
    const inactive = fixture({ cancel: { status: 404, body: { success: false, message: "No active subscription found" } } });
    expect(await (await inactive.run()).json()).toMatchObject({ status: "sent", mapping: "already_inactive" });
    expect(inactive.writes[0]).toMatchObject({ qodia_deactivation_status: "sent", qodia_deactivated_at: expect.any(String) });
    const missing = fixture({ cancel: { status: 404, body: { success: false, message: "User not found" } } });
    expect(await (await missing.run()).json()).toMatchObject({ status: "failed", mapping: "user_not_found" });
    expect(missing.writes[0]).toMatchObject({ qodia_deactivation_status: "failed", qodia_deactivation_error: expect.stringContaining("User not found") });
  });
  for (const [label, cancel] of [
    ["200 without success:true", { status: 200, body: { success: false, error: "Rejected" } }],
    ["400", { status: 400, body: { message: "Bad request" } }],
    ["401", { status: 401, body: { message: "Unauthorized" } }],
    ["429", { status: 429, body: { message: "Rate limited" } }],
    ["500", { status: 500, body: { message: "Provider failure" } }],
    ["network", new Error("offline network")],
  ] as const) {
    it(`${label} maps to failed with one call and a sanitized stored reason`, async () => {
      const f = fixture({ cancel: cancel as ProviderReply | Error });
      const body = await (await f.run()).json();
      expect(body).toMatchObject({ success: false, status: "failed", providerCalled: true, statusWrite: true });
      expect(f.fetchMock.mock.calls.filter(call => call[0] === CANCEL_URL)).toHaveLength(1);
      expect(f.writes[0]).toMatchObject({ qodia_deactivation_status: "failed", qodia_deactivation_error: expect.any(String) });
    });
  }
  it("aborts a hanging cancel after ten seconds without retry", async () => {
    vi.useFakeTimers();
    const pending = new Error("unused");
    const f = fixture({ cancel: pending });
    f.fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === USERS_URL) return new Response(JSON.stringify(usersPage().body));
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      });
    });
    const responsePromise = f.run();
    await vi.advanceTimersByTimeAsync(10_000);
    const body = await (await responsePromise).json();
    expect(body).toMatchObject({ status: "failed", mapping: "timeout" });
    expect(f.fetchMock.mock.calls.filter(call => call[0] === CANCEL_URL)).toHaveLength(1);
  });
  it("a status-write failure after a real call is visible and never reported as persisted", async () => {
    const f = fixture({ persistError: true });
    const response = await f.run();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false, providerCalled: true, statusWrite: false });
  });
});
