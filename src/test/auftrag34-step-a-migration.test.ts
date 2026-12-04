// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ADMIN = id(1);
const INACTIVE_ADMIN = id(2);
const USER = id(3);
const FIBU = id(4);
const TEAM = id(5);
const OTHER = id(6);
const TIP = id(7);

const sum = (rows: Record<string, unknown>[], key: string) =>
  Math.round(rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0) * 100) / 100;

async function setActor(uid: string | null) {
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ""]);
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE TYPE app_role AS ENUM(
      'admin','sales_lead','fibu','regional_lead','user','sales_partner','tippgeber','vertragsabteilung'
    );
    CREATE TABLE user_roles(user_id uuid, role app_role, is_active boolean);
    CREATE FUNCTION has_role(uuid, app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM user_roles WHERE user_id = $1 AND role = $2 AND is_active)
    $$;
    CREATE TABLE profiles(user_id uuid, full_name text, email text);
    CREATE TABLE user_regional_assignments(user_id uuid, regional_lead_id uuid);
    CREATE FUNCTION is_in_regional_lead_team(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM user_regional_assignments WHERE regional_lead_id = $1 AND user_id = $2)
    $$;
    CREATE TABLE app_settings(key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE contracts(
      id uuid PRIMARY KEY, sales_partner_id uuid, sales_partner_name text, created_by uuid,
      customer_name text, hfx_customer_number text, product_name text, start_date date,
      effective_end_date date, cancellation_date date, created_at timestamptz, status text
    );
    CREATE TABLE invoices(
      id uuid PRIMARY KEY,
      invoice_number text NOT NULL,
      invoice_date date NOT NULL DEFAULT '2026-04-01',
      due_date date NOT NULL DEFAULT '2026-04-15',
      customer_name text NOT NULL DEFAULT 'Kunde',
      customer_number text,
      adresse text,
      plz text,
      ort text,
      positions jsonb NOT NULL DEFAULT '[]'::jsonb,
      net_amount numeric NOT NULL DEFAULT 0,
      tax_rate numeric NOT NULL DEFAULT 19,
      tax_amount numeric NOT NULL DEFAULT 0,
      gross_amount numeric NOT NULL DEFAULT 0,
      billing_period_month text,
      contract_id uuid,
      revenue_id uuid,
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      status text NOT NULL DEFAULT 'entwurf',
      document_type text NOT NULL DEFAULT 'rechnung',
      cancels_invoice_id uuid,
      storno_reason text,
      stripe_invoice_id text,
      refunded_at timestamptz,
      refund_reference text
    );
    CREATE TABLE invoice_status_log(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice_id uuid NOT NULL,
      old_status text,
      new_status text NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now(),
      changed_by uuid,
      changed_by_label text,
      source text,
      note text
    );
    CREATE TABLE fibu_events(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_type text, contract_id uuid,
      source_reference_id text, metadata jsonb, occurred_at timestamptz,
      amount_net numeric, amount_gross numeric, correction_of_event_id uuid
    );
    CREATE TABLE commission_payouts(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contract_id uuid, invoice_id uuid,
      sales_partner_id uuid, sales_partner_name text, commission_role text,
      commission_amount numeric, period_month text, status text
    );

    INSERT INTO user_roles VALUES
      ('${ADMIN}', 'admin', true),
      ('${INACTIVE_ADMIN}', 'admin', false),
      ('${USER}', 'user', true),
      ('${FIBU}', 'fibu', true),
      ('${TEAM}', 'user', true),
      ('${OTHER}', 'user', true),
      ('${TIP}', 'tippgeber', true);

    INSERT INTO profiles VALUES
      ('${ADMIN}', 'Daniela Admin', 'admin@example.test'),
      ('${USER}', 'Eigener AD', 'user@example.test'),
      ('${TEAM}', 'Team AD', 'team@example.test'),
      ('${OTHER}', 'Fremder AD', 'other@example.test');
  `);

  const files = readdirSync("drizzle/migrations");
  const m0028 = files.find((f) => f.startsWith("0028_") && f.endsWith(".sql"));
  const m0037 = files.find((f) => f.startsWith("0037_") && f.endsWith(".sql"));
  const m0038 = files.find((f) => f.startsWith("0038_") && f.endsWith(".sql"));
  const m0039 = files.find((f) => f.startsWith("0039_") && f.endsWith(".sql"));
  if (!m0028 || !m0037 || !m0038 || !m0039) {
    throw new Error("Expected 0028, 0037, 0038, and 0039 migrations");
  }
  await db.exec(readFileSync(`drizzle/migrations/${m0028}`, "utf8"));
  await db.exec(`
    CREATE TRIGGER trg_guard_invoice_update
    BEFORE UPDATE ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_update();
  `);
  await db.exec(readFileSync(`drizzle/migrations/${m0037}`, "utf8"));
  await db.exec(readFileSync(`drizzle/migrations/${m0038}`, "utf8"));
  await db.exec(readFileSync(`drizzle/migrations/${m0039}`, "utf8"));

  await db.exec(`
    -- 2026 real contracts + all test customer variants
    INSERT INTO contracts VALUES
      ('${id(11)}', '${USER}', 'Eigener AD', '${USER}', 'Alpha', 'HFX-I01111', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-15 10:00+00', 'aktiv'),
      ('${id(12)}', '${TEAM}', 'Team AD', '${TEAM}', 'Beta', 'HFX-I01112', 'HFX GOÄ', '2026-01-01', null, null, '2026-02-01 10:00+00', 'aktiv'),
      ('${id(13)}', '${OTHER}', 'Fremder AD', '${OTHER}', 'Gamma', 'HFX-I01113', 'HFX GOÄ', '2026-01-01', null, null, '2026-03-01 10:00+00', 'aktiv'),
      ('${id(14)}', '${USER}', 'Eigener AD', '${USER}', 'Peter Test', 'HFX-I01070-01', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-01 10:00+00', 'aktiv'),
      ('${id(15)}', '${USER}', 'Eigener AD', '${USER}', 'Harness', 'TEST-HARNESS-01', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-01 10:00+00', 'aktiv'),
      ('${id(16)}', '${USER}', 'Eigener AD', '${USER}', 'Alt Test 1', 'HFX-001114-V0000009', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-01 10:00+00', 'aktiv'),
      ('${id(17)}', '${USER}', 'Eigener AD', '${USER}', 'Alt Test 2', 'HFX-I01123', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-01 10:00+00', 'aktiv');

    INSERT INTO invoices(id, invoice_number, contract_id, customer_name, customer_number, net_amount, gross_amount, invoice_date, status, document_type, stripe_invoice_id, refunded_at, refund_reference) VALUES
      ('${id(21)}', 'RE-2026-0001', '${id(11)}', 'Alpha', 'HFX-I01111', 500.00, 595.00, '2026-03-01', 'bezahlt', 'rechnung', 'in_1', null, null),
      ('${id(22)}', 'RE-2026-0002', '${id(12)}', 'Beta', 'HFX-I01112', 453.37, 539.50, '2026-05-01', 'bezahlt', 'rechnung', 'in_2', null, null),
      ('${id(23)}', 'RE-2026-0003', '${id(13)}', 'Gamma', 'HFX-I01113', 150.48, 179.07, '2026-10-01', 'versendet', 'rechnung', null, null, null),
      ('${id(24)}', 'RE-2026-9001', '${id(16)}', 'Alt Test 1', 'HFX-001114', 100.00, 119.00, '2026-06-01', 'bezahlt', 'rechnung', 'in_t1', null, null),
      ('${id(25)}', 'RE-2026-9002', '${id(17)}', 'Alt Test 2', 'HFX-I01123-V1', 200.00, 238.00, '2026-06-01', 'bezahlt', 'rechnung', 'in_t2', null, null);

    INSERT INTO fibu_events(event_type, contract_id, source_reference_id, metadata, occurred_at, amount_net, amount_gross, correction_of_event_id) VALUES
      ('invoice_usage_created', '${id(11)}', '${id(21)}:usage', '{}', '2026-03-01 10:00+00', 500.00, 595.00, null),
      ('invoice_usage_created', '${id(12)}', '${id(22)}:usage', '{}', '2026-05-01 10:00+00', 453.37, 539.50, null),
      ('invoice_usage_created', '${id(13)}', '${id(23)}:usage', '{}', '2026-10-01 10:00+00', 150.48, 179.07, null),
      ('invoice_usage_created', '${id(14)}', 'test-inv-1', '{}', '2026-04-01 10:00+00', 39.60, 47.12, null),
      ('invoice_usage_created', '${id(16)}', 'test-inv-2', '{"hfx_customer_number":"HFX-001114"}', '2026-06-01 10:00+00', 100.00, 119.00, null),
      ('invoice_usage_created', '${id(17)}', 'test-inv-3', '{"hfx_customer_number":"HFX-I01123"}', '2026-06-01 10:00+00', 200.00, 238.00, null),
      ('payment_received_reference', '${id(11)}', 'in_1', '{}', '2026-03-05 10:00+00', 500.00, 595.00, null),
      ('payment_received_reference', '${id(12)}', 'in_2', '{}', '2026-05-05 10:00+00', 453.37, 539.50, null);

    INSERT INTO commission_payouts(contract_id, invoice_id, sales_partner_id, commission_role, commission_amount, period_month, status) VALUES
      ('${id(11)}', '${id(21)}', '${USER}', 'ad', 600.00, '2026-03', 'paid'),
      ('${id(12)}', '${id(22)}', '${TEAM}', 'ad', 410.39, '2026-05', 'approved'),
      ('${id(13)}', '${id(23)}', '${OTHER}', 'ad', 200.00, '2026-10', 'pending'),
      ('${id(11)}', '${id(21)}', '${TIP}', 'tippgeber', 200.00, '2026-03', 'paid'),
      ('${id(16)}', '${id(24)}', '${USER}', 'ad', 50.00, '2026-06', 'paid'),
      ('${id(17)}', '${id(25)}', '${USER}', 'ad', 75.00, '2026-06', 'paid');

    -- Invoices for invoice_refund_open and waiver tests
    INSERT INTO invoices(id, invoice_number, contract_id, customer_name, customer_number, net_amount, gross_amount, invoice_date, status, document_type, cancels_invoice_id, storno_reason, stripe_invoice_id, refunded_at, refund_reference) VALUES
      -- 31: open refund via status_log ('bezahlt')
      ('${id(31)}', 'RE-2026-0101', '${id(14)}', 'Peter Test', 'HFX-I01070', 39.60, 47.12, '2026-04-01', 'storniert', 'rechnung', null, null, null, null, null),
      -- 32: open refund via fibu_events stripe_invoice_id
      ('${id(32)}', 'RE-2026-0102', '${id(11)}', 'Alpha', 'HFX-I01111', 80.00, 95.20, '2026-04-01', 'storniert', 'rechnung', null, null, 'in_open_stripe', null, null),
      -- 33: open refund via fibu_events metadata.hfx_invoice_number
      ('${id(33)}', 'RE-2026-0103', '${id(11)}', 'Alpha', 'HFX-I01111', 50.00, 59.50, '2026-04-01', 'storniert', 'rechnung', null, null, null, null, null),
      -- 34: already refunded (refunded_at + refund_reference)
      ('${id(34)}', 'RE-2026-0104', '${id(11)}', 'Alpha', 'HFX-I01111', 50.00, 59.50, '2026-04-01', 'storniert', 'rechnung', null, null, null, '2026-04-10 10:00+00', 're_done_1'),
      -- 35: storniert, never paid
      ('${id(35)}', 'RE-2026-0105', '${id(11)}', 'Alpha', 'HFX-I01111', 50.00, 59.50, '2026-04-01', 'storniert', 'rechnung', null, null, null, null, null),
      -- 36: stornorechnung (credit note)
      ('${id(36)}', 'ST-2026-0101', '${id(14)}', 'Peter Test', 'HFX-I01070', -39.60, -47.12, '2026-04-02', 'storniert', 'stornorechnung', '${id(31)}', 'Teststorno', null, null, null),
      -- 37: refund_reference already set without refunded_at
      ('${id(37)}', 'RE-2026-0107', '${id(11)}', 'Alpha', 'HFX-I01111', 50.00, 59.50, '2026-04-01', 'storniert', 'rechnung', null, null, null, null, 're_partial_ref');

    INSERT INTO invoice_status_log(invoice_id, old_status, new_status, source) VALUES
      ('${id(31)}', 'bezahlt', 'storniert', 'cancel_invoice'),
      ('${id(34)}', 'bezahlt', 'storniert', 'cancel_invoice'),
      ('${id(35)}', 'versendet', 'storniert', 'cancel_invoice'),
      ('${id(36)}', 'bezahlt', 'storniert', 'cancel_invoice'),
      ('${id(37)}', 'bezahlt', 'storniert', 'cancel_invoice');

    INSERT INTO fibu_events(event_type, contract_id, source_reference_id, metadata, occurred_at, amount_net, amount_gross) VALUES
      ('payment_received_reference', '${id(11)}', 'in_open_stripe', '{}', '2026-04-02 10:00+00', 80.00, 95.20),
      ('payment_received_reference', '${id(11)}', 'manual_pay_33', '{"hfx_invoice_number":"RE-2026-0103"}', '2026-04-02 10:00+00', 50.00, 59.50);
  `);
}, 30000);

afterAll(() => db.close());

describe("Auftrag #34 Schritt A (Migration 0039)", () => {
  it("is_test_customer matches all test patterns case-insensitively and rejects real customer numbers and NULL", async () => {
    const cases: Array<[string | null, boolean]> = [
      ["HFX-I01070", true],
      ["HFX-I01070-01", true],
      ["hfx-i01070-t4", true],
      ["  hfx-i01070  ", true],
      ["TEST-HARNESS", true],
      ["TEST-HARNESS-2026-01", true],
      ["test-harness-xyz", true],
      ["HFX-001114", true],
      ["hfx-001114", true],
      ["HFX-001114-V0000009", true],
      ["HFX-I01123", true],
      ["hfx-i01123", true],
      ["HFX-I01123-V0000012", true],
      ["HFX-0011140", false],
      ["HFX-I011230", false],
      ["HFX-I01101", false],
      ["", false],
      [null, false],
    ];
    for (const [input, expected] of cases) {
      const res = await db.query<{ ok: boolean }>(`SELECT public.is_test_customer($1) AS ok`, [input]);
      expect(res.rows[0]?.ok, `is_test_customer(${JSON.stringify(input)})`).toBe(expected);
    }
  });

  it("_umsatz_*_core excludes all is_test_customer patterns and preserves 2026 sums", async () => {
    await setActor(ADMIN);
    const adminRows = (
      await db.query<Record<string, unknown>>(`SELECT * FROM public.get_umsatz_uebersicht('2026-01-01'::date, '2026-12-31'::date)`)
    ).rows;
    const systemRows = (
      await db.query<Record<string, unknown>>(`SELECT * FROM public.get_umsatz_uebersicht_system('2026-01-01'::date, '2026-12-31'::date)`)
    ).rows;

    expect(sum(adminRows, "umsatz_netto")).toBe(1103.85);
    expect(sum(adminRows, "umsatz_brutto")).toBe(1313.57);
    expect(sum(adminRows, "prov_angelegt")).toBe(1410.39);
    expect(sum(systemRows, "umsatz_netto")).toBe(1103.85);
    expect(sum(systemRows, "umsatz_brutto")).toBe(1313.57);
    expect(sum(systemRows, "prov_angelegt")).toBe(1410.39);

    const invoices = (
      await db.query<Record<string, unknown>>(`SELECT * FROM public.get_umsatz_rechnungen_system('2026-01-01'::date, '2026-12-31'::date)`)
    ).rows;
    const numbers = invoices.map((r) => r.rechnungsnr);
    expect(numbers).not.toContain("RE-2026-9001");
    expect(numbers).not.toContain("RE-2026-9002");
  });

  it("invoice_refund_open classifies open, refunded, never-paid, credit-note and non-cancelled invoices accurately", async () => {
    const check = async (invoiceId: string) =>
      (await db.query<{ open: boolean }>(`SELECT public.invoice_refund_open($1::uuid) AS open`, [invoiceId])).rows[0]?.open;

    expect(await check(id(31))).toBe(true); // storniert + status_log bezahlt
    expect(await check(id(32))).toBe(true); // storniert + fibu_events stripe_invoice_id
    expect(await check(id(33))).toBe(true); // storniert + fibu_events metadata.hfx_invoice_number
    expect(await check(id(34))).toBe(false); // already refunded
    expect(await check(id(35))).toBe(false); // never paid
    expect(await check(id(36))).toBe(false); // stornorechnung
    expect(await check(id(21))).toBe(false); // not cancelled (bezahlt)
  });

  it("waive_invoice_refund enforces admin-only, non-empty reason, open-refund precondition, immutability, mutual exclusion and status log", async () => {
    // Non-admin / inactive admin / unauthenticated rejected
    for (const actor of [USER, FIBU, INACTIVE_ADMIN, null]) {
      await setActor(actor);
      await expect(
        db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Verzicht')`, [id(31)]),
      ).rejects.toThrow(/Nur Administratoren/);
    }

    await setActor(ADMIN);

    // Empty or whitespace reason rejected
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, '')`, [id(31)])).rejects.toThrow(/Begründung/);
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, '   ')`, [id(31)])).rejects.toThrow(/Begründung/);
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, NULL)`, [id(31)])).rejects.toThrow(/Begründung/);

    // Direct UPDATE bypassing RPC rejected
    await expect(
      db.query(`UPDATE public.invoices SET refund_waived_at = now(), refund_waived_reason = 'Direkt' WHERE id = $1::uuid`, [id(31)]),
    ).rejects.toThrow(/vorgesehene Funktion/);

    // Already refunded (refunded_at set) rejected
    await expect(
      db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Zu spät')`, [id(34)]),
    ).rejects.toThrow(/bereits eine Erstattung/);

    // Already has refund_reference set (even without refunded_at) rejected
    await expect(
      db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Zu spät')`, [id(37)]),
    ).rejects.toThrow(/bereits eine Erstattung/);

    // Never paid / Stornobeleg / non-cancelled rejected
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Grund')`, [id(35)])).rejects.toThrow(/keine offene Erstattung/);
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Grund')`, [id(36)])).rejects.toThrow(/keine offene Erstattung/);
    await expect(db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Grund')`, [id(21)])).rejects.toThrow(/keine offene Erstattung/);

    // Valid waiver succeeds once
    const res = await db.query<{ result: Record<string, unknown> }>(
      `SELECT public.waive_invoice_refund($1::uuid, '  Verzicht durch Zahler  ') AS result`,
      [id(31)],
    );
    expect(res.rows[0]?.result?.invoice_number).toBe("RE-2026-0101");
    expect(res.rows[0]?.result?.refund_waived_reason).toBe("Verzicht durch Zahler");

    // invoice_refund_open now false
    const openAfter = (await db.query<{ open: boolean }>(`SELECT public.invoice_refund_open($1::uuid) AS open`, [id(31)])).rows[0]?.open;
    expect(openAfter).toBe(false);

    // Status log entry exists with exact wording
    const logRows = (
      await db.query<{ note: string; source: string }>(
        `SELECT note, source FROM public.invoice_status_log WHERE invoice_id = $1::uuid ORDER BY changed_at DESC LIMIT 1`,
        [id(31)],
      )
    ).rows;
    expect(logRows[0]?.note).toBe("Verzicht auf Erstattung vermerkt: Verzicht durch Zahler");
    expect(logRows[0]?.source).toBe("waive_invoice_refund");

    // Second waiver via RPC rejected
    await expect(
      db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Zweiter Versuch')`, [id(31)]),
    ).rejects.toThrow(/bereits ein Verzicht/);

    // Mutation of waiver columns rejected even with config flag
    await expect(
      db.query(`UPDATE public.invoices SET refund_waived_reason = 'Geändert' WHERE id = $1::uuid`, [id(31)]),
    ).rejects.toThrow(/unveränderbar/);

    // Refund after waiver rejected (including System / Stripe-Webhook without auth.uid())
    await setActor(null);
    await expect(
      db.query(`UPDATE public.invoices SET refunded_at = now(), refund_reference = 're_late' WHERE id = $1::uuid`, [id(31)]),
    ).rejects.toThrow(/Verzicht auf Erstattung/);
    await expect(
      db.query(`UPDATE public.invoices SET refund_reference = 're_late_ref' WHERE id = $1::uuid`, [id(31)]),
    ).rejects.toThrow(/Verzicht auf Erstattung/);

    // Existing correct_refund_date still works on refunded invoice (id 34)
    await setActor(ADMIN);
    const corr = await db.query<{ r: Record<string, unknown> }>(
      `SELECT public.correct_refund_date($1::uuid, '2026-04-12'::date, 'Korrektur Test') AS r`,
      [id(34)],
    );
    expect(corr.rows[0]?.r?.invoice_number).toBe("RE-2026-0104");
  });

  it("waiver on a real customer invoice does not count as erstattet_brutto in get_umsatz_uebersicht", async () => {
    await setActor(ADMIN);
    await db.query(`SELECT public.waive_invoice_refund($1::uuid, 'Kunde verzichtet')`, [id(32)]);
    const rows = (
      await db.query<Record<string, unknown>>(`SELECT * FROM public.get_umsatz_uebersicht('2026-04-01'::date, '2026-04-30'::date)`)
    ).rows;
    // id(34) has refunded_at = 2026-04-10 (59.50), id(32) is waived (95.20) and must NOT be added to erstattet_brutto
    expect(sum(rows, "erstattet_brutto")).toBe(59.5);
  });

  it("enforces exact EXECUTE privileges on all new and updated functions", async () => {
    const priv = async (sig: string, role: string) =>
      (await db.query<{ ok: boolean }>(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok`, [role, sig])).rows[0]?.ok;

    for (const [sig, expected] of [
      ["public.is_test_customer(text)", { public: false, anon: false, authenticated: true, service_role: true }],
      ["public.invoice_refund_open(uuid)", { public: false, anon: false, authenticated: true, service_role: true }],
      ["public.waive_invoice_refund(uuid, text)", { public: false, anon: false, authenticated: true, service_role: false }],
      ["public._umsatz_uebersicht_core(date,date,uuid[],text,text,uuid,boolean,boolean,boolean)", { public: false, anon: false, authenticated: false, service_role: false }],
      ["public._umsatz_rechnungen_core(date,date,uuid,text,text,uuid,boolean,boolean,boolean)", { public: false, anon: false, authenticated: false, service_role: false }],
    ] as const) {
      for (const [role, exp] of Object.entries(expected)) {
        expect(await priv(sig, role), `${sig} for ${role}`).toBe(exp);
      }
    }
  });
});