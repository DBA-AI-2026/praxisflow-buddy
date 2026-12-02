// @vitest-environment node
// Tests C3b (Soll-Versteuerung):
// 1. Real migration 0030 in isolated PGlite (create_manual_invoice, dropped INSERT policy, completeness with invoice_created)
// 2. Soll-Versteuerung lifecycle (failed charge -> revenue event with invoice_date + failure event -> retry -> payment event, no 2nd revenue event)
// 3. Source invariants on auto-invoice and manual-interim-invoice
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ADMIN = "10000000-0000-0000-0000-000000000001";
const FIBU = "10000000-0000-0000-0000-000000000002";
const CONTRACT_A = "20000000-0000-0000-0000-000000000001";
const CUSTOMER_A = "30000000-0000-0000-0000-000000000001";
const CHARGE_A = "40000000-0000-0000-0000-000000000001";

const db = new PGlite();

async function asUser(userId: string) {
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
}

describe("C3b Soll-Versteuerung – Migration 0030 & RLS (PGlite)", () => {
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
      GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;

      CREATE TYPE public.app_role AS ENUM
        ('admin', 'sales_partner', 'user', 'sales_lead', 'vertragsabteilung', 'regional_lead', 'tippgeber', 'fibu');
      CREATE TABLE public.user_roles (user_id uuid, role public.app_role, is_active boolean);
      CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role AND is_active = true
        )
      $$;
      INSERT INTO public.user_roles VALUES ('${ADMIN}', 'admin', true), ('${FIBU}', 'fibu', true);

      CREATE TABLE public.contracts (
        id uuid PRIMARY KEY,
        customer_id uuid,
        product_name text,
        hfx_customer_number text
      );
      INSERT INTO public.contracts VALUES ('${CONTRACT_A}', '${CUSTOMER_A}', 'HFX GOÄ', 'HFX-I90010');

      CREATE SEQUENCE public.test_inv_seq START 1;
      GRANT USAGE, SELECT ON SEQUENCE public.test_inv_seq TO authenticated;
      CREATE TABLE public.invoices (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        invoice_number text NOT NULL DEFAULT ('RE-2026-' || lpad(nextval('public.test_inv_seq')::text, 4, '0')),
        contract_id uuid,
        customer_name text NOT NULL,
        customer_number text,
        rechnungs_email text,
        adresse text,
        plz text,
        ort text,
        positions jsonb NOT NULL DEFAULT '[]'::jsonb,
        net_amount numeric NOT NULL DEFAULT 0,
        tax_rate numeric NOT NULL DEFAULT 19,
        tax_amount numeric NOT NULL DEFAULT 0,
        gross_amount numeric NOT NULL DEFAULT 0,
        invoice_date date NOT NULL DEFAULT CURRENT_DATE,
        due_date date,
        notes text,
        status text NOT NULL DEFAULT 'entwurf',
        document_type text NOT NULL DEFAULT 'rechnung',
        stripe_invoice_id text,
        refunded_at timestamptz,
        created_by uuid
      );
      GRANT SELECT, INSERT, UPDATE ON public.invoices TO authenticated;
      ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Admins can insert invoices" ON public.invoices FOR INSERT TO authenticated
        WITH CHECK (public.has_role(auth.uid(), 'admin'));
      CREATE POLICY "Admins can view all invoices" ON public.invoices FOR SELECT TO authenticated
        USING (public.has_role(auth.uid(), 'admin'));

      CREATE TABLE public.usage_charges (
        id uuid PRIMARY KEY,
        status text NOT NULL DEFAULT 'pending',
        invoice_id uuid
      );
      INSERT INTO public.usage_charges VALUES ('${CHARGE_A}', 'pending', NULL);

      CREATE TABLE public.fibu_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text NOT NULL,
        source_module text NOT NULL,
        source_reference_id text,
        contract_id uuid,
        customer_id uuid,
        product_name text,
        period_start date,
        period_end date,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        amount_net numeric NOT NULL DEFAULT 0,
        tax_amount numeric NOT NULL DEFAULT 0,
        amount_gross numeric NOT NULL DEFAULT 0,
        currency text NOT NULL DEFAULT 'EUR',
        status text NOT NULL DEFAULT 'draft',
        export_status text NOT NULL DEFAULT 'open',
        correction_of_event_id uuid,
        description text,
        created_by uuid,
        metadata jsonb
      );
      CREATE UNIQUE INDEX idx_fibu_events_source_unique
        ON public.fibu_events (source_reference_id, event_type)
        WHERE (source_reference_id IS NOT NULL AND correction_of_event_id IS NULL);
    `);

    const migration0030 = readFileSync(
      `${process.cwd()}/drizzle/migrations/0030_c3b_manual_invoice_rpc_and_completeness.sql`,
      "utf8",
    );
    await db.exec(migration0030);
  });

  afterAll(async () => {
    await db.close();
  });

  it("rejects direct INSERT into public.invoices even for an authenticated admin", async () => {
    await asUser(ADMIN);
    await db.exec(`SET ROLE authenticated`);
    try {
      await expect(
        db.query(`INSERT INTO public.invoices (customer_name) VALUES ('Direct Insert Versuch')`),
      ).rejects.toThrow(/row-level security policy/i);
    } finally {
      await db.exec(`RESET ROLE`);
    }
  });

  it("rejects create_manual_invoice for non-admin roles (fibu)", async () => {
    await asUser(FIBU);
    await expect(
      db.query(
        `SELECT public.create_manual_invoice('Testpraxis', '[{"description":"Leistung","quantity":1,"unit_price":100}]'::jsonb, 100, 19, 19, 119)`,
      ),
    ).rejects.toThrow(/Zugriff verweigert/);
  });

  it("creates manual invoice + invoice_created event atomically with occurred_at = invoice_date and links usage_charge", async () => {
    await asUser(ADMIN);
    const res = await db.query<{ r: { invoice_id: string; invoice_number: string; invoice_date: string; fibu_event_id: string } }>(
      `SELECT public.create_manual_invoice(
        p_customer_name => 'Praxis Muster',
        p_positions => '[{"description":"Nutzung","quantity":10,"unit_price":0.99}]'::jsonb,
        p_net_amount => 9.90,
        p_tax_rate => 19,
        p_tax_amount => 1.88,
        p_gross_amount => 11.78,
        p_contract_id => '${CONTRACT_A}',
        p_customer_number => 'HFX-I90010',
        p_usage_charge_id => '${CHARGE_A}',
        p_period_start => '2026-11-01',
        p_period_end => '2026-11-30'
      ) AS r`,
    );
    const created = res.rows[0]!.r;
    expect(created.invoice_id).toBeTruthy();
    expect(created.fibu_event_id).toBeTruthy();

    const ev = await db.query<{ event_type: string; occurred_date: string; amount_net: string; customer_id: string }>(
      `SELECT event_type, (occurred_at AT TIME ZONE 'UTC')::date::text AS occurred_date, amount_net::text, customer_id::text
       FROM public.fibu_events WHERE id = $1`,
      [created.fibu_event_id],
    );
    expect(ev.rows[0]?.event_type).toBe("invoice_created");
    expect(ev.rows[0]?.occurred_date).toBe(created.invoice_date);
    expect(Number(ev.rows[0]?.amount_net)).toBe(9.9);
    expect(ev.rows[0]?.customer_id).toBe(CUSTOMER_A);

    const charge = await db.query<{ status: string; invoice_id: string }>(
      `SELECT status, invoice_id::text FROM public.usage_charges WHERE id = '${CHARGE_A}'`,
    );
    expect(charge.rows[0]).toEqual({ status: "invoiced", invoice_id: created.invoice_id });

    const check = await db.query<{ c: Record<string, number> }>(`SELECT public.get_fibu_completeness_check() AS c`);
    expect(check.rows[0]?.c.invoices_without_revenue_event).toBe(0);
    expect(check.rows[0]?.c.paid_invoices_without_payment_event).toBe(0);
    expect(check.rows[0]?.c.storno_without_original).toBe(0);
  });

  it("enforces Soll-Versteuerung lifecycle: failed charge keeps revenue event on invoice_date, retry adds payment only (no 2nd revenue event)", async () => {
    await asUser(ADMIN);
    const invId = "50000000-0000-0000-0000-000000000001";
    await db.exec(`
      INSERT INTO public.invoices (id, invoice_number, contract_id, customer_name, invoice_date, status, net_amount, tax_amount, gross_amount)
      VALUES ('${invId}', 'RE-2026-8801', '${CONTRACT_A}', 'Praxis Retry', '2026-12-01', 'zahlung_fehlgeschlagen', 50.00, 9.50, 59.50);

      -- Immediately upon invoice creation (before Stripe charge): revenue event with invoice_date
      INSERT INTO public.fibu_events (event_type, source_module, source_reference_id, contract_id, occurred_at, amount_net, tax_amount, amount_gross, status, export_status)
      VALUES
        ('invoice_base_fee_created', 'invoices', '${invId}', '${CONTRACT_A}', '2026-12-01T00:00:00Z', 0, 0, 0, 'approved', 'open'),
        ('invoice_usage_created', 'invoices', '${invId}:usage', '${CONTRACT_A}', '2026-12-01T00:00:00Z', 50.00, 9.50, 59.50, 'approved', 'open'),
        ('auto_invoice_charge_failed', 'invoices', '${invId}', '${CONTRACT_A}', '2026-12-01T06:00:10Z', 50.00, 9.50, 59.50, 'draft', 'open');
    `);

    // Duplicate revenue insert on retry is blocked by idx_fibu_events_source_unique
    await expect(
      db.query(`
        INSERT INTO public.fibu_events (event_type, source_module, source_reference_id, contract_id, occurred_at, amount_net, tax_amount, amount_gross, status, export_status)
        VALUES ('invoice_usage_created', 'invoices', '${invId}:usage', '${CONTRACT_A}', '2026-12-04T06:00:00Z', 50.00, 9.50, 59.50, 'approved', 'open')
      `),
    ).rejects.toThrow(/idx_fibu_events_source_unique|duplicate key/i);

    // Retry succeeds -> invoice paid + payment_received_reference recorded via webhook
    await db.exec(`
      UPDATE public.invoices SET status = 'bezahlt', stripe_invoice_id = 'in_retry_ok' WHERE id = '${invId}';
      INSERT INTO public.fibu_events (event_type, source_module, source_reference_id, contract_id, occurred_at, amount_net, tax_amount, amount_gross, status, export_status, metadata)
      VALUES ('payment_received_reference', 'stripe', 'in_retry_ok', '${CONTRACT_A}', '2026-12-04T12:00:00Z', 50.00, 9.50, 59.50, 'approved', 'open', '{"hfx_invoice_number":"RE-2026-8801"}'::jsonb);
    `);

    const revCount = await db.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.fibu_events WHERE source_reference_id = '${invId}:usage' AND event_type = 'invoice_usage_created'`,
    );
    expect(revCount.rows[0]?.cnt).toBe(1);

    const check = await db.query<{ c: Record<string, number> }>(`SELECT public.get_fibu_completeness_check() AS c`);
    expect(check.rows[0]?.c.invoices_without_revenue_event).toBe(0);
    expect(check.rows[0]?.c.paid_invoices_without_payment_event).toBe(0);
    expect(check.rows[0]?.c.storno_without_original).toBe(0);
  });
});

describe("C3b Soll-Versteuerung – Edge Function flow invariants", () => {
  it("auto-invoice creates revenue events before Stripe charge with occurred_at = invoice_date and never in retry", () => {
    const src = readFileSync(`${process.cwd()}/supabase/functions/auto-invoice/index.ts`, "utf8");
    const fibuPos = src.indexOf("2b. C3b Soll-Versteuerung");
    const stripePos = src.indexOf("3. DANACH Stripe-Zahlung auslösen");
    expect(fibuPos).toBeGreaterThan(-1);
    expect(stripePos).toBeGreaterThan(fibuPos);
    expect(src).toContain("occurred_at: invoiceOccurredAt");
    expect(src).not.toContain("via_retry: true");
  });

  it("manual-interim-invoice creates invoice_usage_created before Stripe charge with occurred_at = invoice_date", () => {
    const src = readFileSync(`${process.cwd()}/supabase/functions/manual-interim-invoice/index.ts`, "utf8");
    const fibuPos = src.indexOf("2b) C3b Soll-Versteuerung");
    const stripePos = src.indexOf("3) Stripe Invoice + Items + finalize + pay");
    expect(fibuPos).toBeGreaterThan(-1);
    expect(stripePos).toBeGreaterThan(fibuPos);
    expect(src).toContain("occurred_at: `${todayStr}T00:00:00Z`");
  });
});