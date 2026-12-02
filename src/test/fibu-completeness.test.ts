// @vitest-environment node
// Executes the real C3 completeness migration (0029) in isolated PGlite and the real
// fibu-completeness-check edge function handler offline with mocked DB & mail.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import ts from "typescript";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const ADMIN = "10000000-0000-0000-0000-000000000001";
const FIBU = "10000000-0000-0000-0000-000000000002";
const SALES_LEAD = "10000000-0000-0000-0000-000000000003";

const INV_PAID = "20000000-0000-0000-0000-000000000001";
const INV_ZERO = "20000000-0000-0000-0000-000000000002";
const INV_STORNO_ORIG = "20000000-0000-0000-0000-000000000003";
const INV_STORNO_DOC = "20000000-0000-0000-0000-000000000004";
const EV_STORNO_ORIG = "30000000-0000-0000-0000-000000000003";

const db = new PGlite();

async function asUser(userId: string) {
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
}

describe("C3 Phase 2 – get_fibu_completeness_check RPC (PGlite)", () => {
  beforeAll(async () => {
    await db.exec(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
      CREATE TYPE public.app_role AS ENUM
        ('admin', 'sales_partner', 'user', 'sales_lead', 'vertragsabteilung', 'regional_lead', 'tippgeber', 'fibu');
      CREATE TABLE public.user_roles (user_id uuid, role public.app_role, is_active boolean);
      CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role AND is_active = true
        )
      $$;
      INSERT INTO public.user_roles VALUES
        ('${ADMIN}', 'admin', true),
        ('${FIBU}', 'fibu', true),
        ('${SALES_LEAD}', 'sales_lead', true);

      CREATE TABLE public.invoices (
        id uuid PRIMARY KEY,
        invoice_number text NOT NULL,
        document_type text NOT NULL DEFAULT 'rechnung',
        invoice_date date NOT NULL,
        status text NOT NULL DEFAULT 'versendet',
        stripe_invoice_id text,
        refunded_at timestamptz
      );
      CREATE TABLE public.fibu_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text NOT NULL,
        source_module text NOT NULL,
        source_reference_id text,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        correction_of_event_id uuid,
        metadata jsonb
      );
    `);

    const migrationSql = readFileSync(
      `${process.cwd()}/drizzle/migrations/0029_create_fibu_completeness_check_rpc.sql`,
      "utf8",
    );
    await db.exec(migrationSql);

    // Clean baseline: 3 invoices + 1 storno doc, all matched, plus 1 unmatched 0-€ Stripe draft
    await db.exec(`
      INSERT INTO public.invoices (id, invoice_number, document_type, invoice_date, status, stripe_invoice_id) VALUES
        ('${INV_PAID}', 'RE-2026-0001', 'rechnung', '2026-06-01', 'bezahlt', 'in_paid_1'),
        ('${INV_ZERO}', 'RE-2026-0002', 'rechnung', '2026-06-01', 'versendet', NULL),
        ('${INV_STORNO_ORIG}', 'RE-2026-0003', 'rechnung', '2026-07-01', 'storniert', NULL),
        ('${INV_STORNO_DOC}', 'RE-2026-0096', 'stornorechnung', '2026-12-01', 'storniert', NULL);

      INSERT INTO public.fibu_events (id, event_type, source_module, source_reference_id, occurred_at, correction_of_event_id, metadata) VALUES
        (gen_random_uuid(), 'invoice_usage_created', 'invoices', '${INV_PAID}:usage', '2026-06-01T00:00:00Z', NULL, '{"invoice_id":"${INV_PAID}"}'::jsonb),
        (gen_random_uuid(), 'payment_received_reference', 'stripe', 'in_paid_1', '2026-06-01T00:00:00Z', NULL, '{"hfx_invoice_number":"RE-2026-0001","unmatched":false}'::jsonb),
        (gen_random_uuid(), 'payment_received_reference', 'stripe', 'in_1TYk8r_unmatched', '2026-05-19T00:00:00Z', NULL, '{"unmatched":true}'::jsonb),
        (gen_random_uuid(), 'invoice_base_fee_created', 'invoices', '${INV_ZERO}', '2026-06-01T00:00:00Z', NULL, '{"invoice_id":"${INV_ZERO}"}'::jsonb),
        ('${EV_STORNO_ORIG}', 'invoice_usage_created', 'invoices', '${INV_STORNO_ORIG}:usage', '2026-07-01T00:00:00Z', NULL, '{"invoice_id":"${INV_STORNO_ORIG}"}'::jsonb),
        (gen_random_uuid(), 'invoice_usage_created', 'invoices', '${INV_STORNO_DOC}:storno', '2026-12-01T00:00:00Z', '${EV_STORNO_ORIG}', '{"original_missing":false,"storno_invoice_number":"RE-2026-0096"}'::jsonb);
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it("returns 0/0/0 for admin and fibu on a complete dataset (ignoring unmatched 0-€ Stripe draft)", async () => {
    for (const userId of [ADMIN, FIBU]) {
      await asUser(userId);
      const res = await db.query<{ result: Record<string, unknown> }>(
        `SELECT public.get_fibu_completeness_check() AS result`,
      );
      const r = res.rows[0]?.result;
      expect(r?.invoices_without_revenue_event).toBe(0);
      expect(r?.paid_invoices_without_payment_event).toBe(0);
      expect(r?.storno_without_original).toBe(0);
    }
  });

  it("rejects non-admin/non-fibu roles with 42501", async () => {
    await asUser(SALES_LEAD);
    await expect(db.query(`SELECT public.get_fibu_completeness_check()`)).rejects.toThrow(/Zugriff verweigert/);
  });

  it("detects missing revenue event, missing payment event, and unlinked storno", async () => {
    await asUser(ADMIN);
    await db.exec(`
      INSERT INTO public.invoices (id, invoice_number, document_type, invoice_date, status, stripe_invoice_id) VALUES
        ('20000000-0000-0000-0000-000000000099', 'RE-2026-9999', 'rechnung', '2026-12-01', 'bezahlt', 'in_missing_pay');
      INSERT INTO public.fibu_events (event_type, source_module, source_reference_id, correction_of_event_id, metadata) VALUES
        ('invoice_usage_created', 'invoices', 'storno-orphan:storno', NULL, '{"original_missing":true,"storno_invoice_number":"RE-2026-9998"}'::jsonb);
    `);

    const res = await db.query<{ result: Record<string, unknown> }>(
      `SELECT public.get_fibu_completeness_check() AS result`,
    );
    const r = res.rows[0]?.result;
    expect(r?.invoices_without_revenue_event).toBe(1);
    expect(r?.missing_revenue_invoice_numbers).toEqual(["RE-2026-9999"]);
    expect(r?.paid_invoices_without_payment_event).toBe(1);
    expect(r?.missing_payment_invoice_numbers).toEqual(["RE-2026-9999"]);
    expect(r?.storno_without_original).toBe(1);
    expect(r?.missing_original_storno_numbers).toEqual(["RE-2026-9998"]);
  });
});

// ── Edge Function handler offline tests ──────────────────────────────────────
const SECRET = "offline-completeness-cron-secret";
const ROOT = `${process.cwd()}/supabase/functions/`;
const transpile = (path: string) =>
  ts.transpileModule(
    readFileSync(path, "utf8").replace(/^import .*;?\s*$/gm, "").replace(/^export /gm, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;

function buildHandlerFixture(rpcResult: Record<string, unknown>) {
  const sentEmails: Record<string, unknown>[] = [];
  const env: Record<string, string> = {
    LOVABLE_CRON_SECRET: SECRET,
    SUPABASE_URL: "https://offline.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "offline-key",
    RESEND_API_KEY: "offline-resend-key",
  };
  const dbMock = {
    rpc: vi.fn(async () => ({ data: rpcResult, error: null })),
    from: vi.fn((table: string) => {
      if (table === "user_roles") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({ data: [{ user_id: "u1" }, { user_id: "u2" }], error: null }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            in: async () => ({
              data: [{ email: "admin1@example.invalid" }, { email: "admin2@example.invalid" }],
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  class FakeResend {
    emails = {
      send: async (payload: Record<string, unknown>) => {
        sentEmails.push(payload);
        return { data: { id: "offline-mail-id" }, error: null };
      },
    };
  }

  let handler: ((req: Request) => Promise<Response>) | null = null;
  const deno = {
    env: { get: (k: string) => env[k] },
    serve: (fn: (req: Request) => Promise<Response>) => {
      handler = fn;
    },
  };

  const authFn = new Function("Deno", "createHash", "timingSafeEqual", `${transpile(`${ROOT}_shared/cron-auth.ts`)}\nreturn authenticateCronRequest;`)(
    deno,
    createHash,
    timingSafeEqual,
  );
  new Function("Deno", "createClient", "corsHeaders", "Resend", "authenticateCronRequest", transpile(`${ROOT}fibu-completeness-check/index.ts`))(
    deno,
    () => dbMock,
    { "Access-Control-Allow-Origin": "*" },
    FakeResend,
    authFn,
  );

  return { handler: handler!, sentEmails };
}

describe("C3 Phase 2 – fibu-completeness-check edge function (offline)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("rejects unauthorized requests with 401", async () => {
    const { handler, sentEmails } = buildHandlerFixture({
      invoices_without_revenue_event: 0,
      paid_invoices_without_payment_event: 0,
      storno_without_original: 0,
    });
    const res = await handler(new Request("https://offline.invalid", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(sentEmails).toHaveLength(0);
  });

  it("sends NO email when all 3 counters are 0", async () => {
    const { handler, sentEmails } = buildHandlerFixture({
      invoices_without_revenue_event: 0,
      paid_invoices_without_payment_event: 0,
      storno_without_original: 0,
      missing_revenue_invoice_numbers: [],
      missing_payment_invoice_numbers: [],
      missing_original_storno_numbers: [],
      checked_at: "2026-12-01T07:00:00Z",
    });
    const res = await handler(
      new Request("https://offline.invalid", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}` },
        body: "{}",
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.mail_sent).toBe(false);
    expect(sentEmails).toHaveLength(0);
  });

  it("sends notification email to active admins when any counter > 0", async () => {
    const { handler, sentEmails } = buildHandlerFixture({
      invoices_without_revenue_event: 2,
      paid_invoices_without_payment_event: 0,
      storno_without_original: 1,
      missing_revenue_invoice_numbers: ["RE-2026-0110", "RE-2026-0111"],
      missing_payment_invoice_numbers: [],
      missing_original_storno_numbers: ["RE-2026-0112"],
      checked_at: "2027-01-01T07:00:00Z",
    });
    const res = await handler(
      new Request("https://offline.invalid", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}` },
        body: "{}",
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.mail_sent).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toEqual(["admin1@example.invalid", "admin2@example.invalid"]);
    expect(String(sentEmails[0]?.html)).toContain("RE-2026-0110");
    expect(String(sentEmails[0]?.html)).toContain("RE-2026-0112");
  });
});