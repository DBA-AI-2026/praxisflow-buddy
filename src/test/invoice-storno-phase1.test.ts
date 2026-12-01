// @vitest-environment node
// Executes the real C1 + C2 Phase-1 migrations (0014–0026) in isolated PGlite; never touches live data.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ADMIN = '10000000-0000-0000-0000-000000000001';
const FIBU = '10000000-0000-0000-0000-000000000002';
const CONTRACT_A = '20000000-0000-0000-0000-000000000001';
const CUSTOMER_A = '30000000-0000-0000-0000-000000000001';
const PARTNER_A = '40000000-0000-0000-0000-000000000001';
const db = new PGlite();

async function asUser(userId: string) {
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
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
    GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
    CREATE TYPE public.app_role AS ENUM
      ('admin', 'sales_partner', 'user', 'sales_lead', 'vertragsabteilung', 'regional_lead', 'tippgeber', 'fibu');
    CREATE TABLE public.user_roles (user_id uuid, role public.app_role, is_active boolean);
    CREATE TABLE public.profiles (user_id uuid, full_name text, email text);
    CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role AND is_active = true
      )
    $$;
    INSERT INTO public.user_roles VALUES ('${ADMIN}', 'admin', true), ('${FIBU}', 'fibu', true);
    INSERT INTO public.profiles VALUES ('${ADMIN}', 'Test Admin', 'admin@example.test');

    CREATE TABLE public.customers (id uuid PRIMARY KEY, hfx_customer_number text);
    CREATE TABLE public.contracts (id uuid PRIMARY KEY, customer_id uuid, product_name text);
    INSERT INTO public.customers VALUES ('${CUSTOMER_A}', 'HFX-I90002');
    INSERT INTO public.contracts VALUES ('${CONTRACT_A}', '${CUSTOMER_A}', 'HFX GOÄ');

    CREATE TABLE public.invoices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice_number text NOT NULL UNIQUE,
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
      status text NOT NULL DEFAULT 'entwurf',
      email_sent_at timestamptz,
      email_sent_by uuid,
      exported_to_lexware boolean NOT NULL DEFAULT false,
      lexware_export_date timestamptz,
      lexware_voucher_id text,
      revenue_id uuid,
      notes text,
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      stripe_invoice_id text,
      billing_period_month text,
      retry_attempted_at timestamptz
    );
    CREATE UNIQUE INDEX idx_invoices_contract_billing_period
      ON public.invoices (contract_id, billing_period_month)
      WHERE billing_period_month IS NOT NULL AND status IS DISTINCT FROM 'storniert';
    ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Admins can delete invoices" ON public.invoices FOR DELETE USING (public.has_role(auth.uid(), 'admin'));
    CREATE POLICY "Admins can update invoices" ON public.invoices FOR UPDATE USING (public.has_role(auth.uid(), 'admin'));

    CREATE TABLE public.fibu_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_type text NOT NULL,
      source_module text NOT NULL,
      source_reference_id text,
      customer_id uuid,
      contract_id uuid,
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
      correction_of_event_id uuid REFERENCES public.fibu_events(id),
      description text,
      metadata jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by uuid
    );
    CREATE UNIQUE INDEX idx_fibu_events_source_unique
      ON public.fibu_events (source_reference_id, event_type)
      WHERE source_reference_id IS NOT NULL AND correction_of_event_id IS NULL;

    CREATE TABLE public.commission_payouts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      sales_partner_id uuid,
      sales_partner_name text,
      contract_id uuid,
      invoice_id uuid,
      product_name text,
      commission_type text,
      commission_role text,
      payout_trigger text,
      commission_rate numeric,
      commission_base_amount numeric,
      commission_amount numeric NOT NULL,
      period_month text,
      status text NOT NULL DEFAULT 'approved',
      contract_start_date date,
      commission_rule_version text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX commission_payouts_uniq_invoice_role_trigger
      ON public.commission_payouts (invoice_id, commission_role, payout_trigger) NULLS NOT DISTINCT;

    CREATE FUNCTION public.auto_assign_invoice_number() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RETURN NEW; END;
    $$;
    CREATE TRIGGER trigger_auto_invoice_number
      BEFORE INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.auto_assign_invoice_number();

    INSERT INTO public.invoices (id, invoice_number, contract_id, customer_name, customer_number, rechnungs_email, positions, net_amount, tax_rate, tax_amount, gross_amount, billing_period_month, status, email_sent_at)
    VALUES
      ('50000000-0000-0000-0000-000000000001', 'RE-2026-0011', '${CONTRACT_A}', 'Peter Test', 'HFX-I01070', 'test@example.de', '[{"description":"Test","quantity":1,"unit_price":29.7}]'::jsonb, 29.7, 19, 5.64, 35.34, '2026-03', 'storniert', now()),
      ('50000000-0000-0000-0000-000000000002', 'RE-2026-0022', '${CONTRACT_A}', 'Dr. Altfall', 'HFX-I01101', 'alt@example.de', '[{"description":"GOÄ","quantity":1,"unit_price":156.42}]'::jsonb, 156.42, 19, 29.72, 186.14, '2026-06', 'storniert', now()),
      ('50000000-0000-0000-0000-000000000003', 'RE-2026-0042', '${CONTRACT_A}', 'Timur Altfall', 'HFX-I01112', 'timur@example.de', '[{"description":"GOÄ","quantity":1,"unit_price":950.4}]'::jsonb, 950.4, 19, 180.58, 1130.98, NULL, 'storniert', now()),
      ('50000000-0000-0000-0000-000000000004', 'RE-2026-0095', '${CONTRACT_A}', 'Bezahlt Praxis', 'HFX-I90002', 'kunde@example.de', '[{"description":"GOÄ Nutzung","quantity":10,"unit_price":10}]'::jsonb, 100, 19, 19, 119, '2026-11', 'bezahlt', now());

    -- Original-FiBu + bereits vorhandene Gegenbuchung für 0042; Original-FiBu für 0095
    INSERT INTO public.fibu_events (id, event_type, source_module, source_reference_id, customer_id, contract_id, product_name, amount_net, tax_amount, amount_gross, status, export_status)
    VALUES
      ('60000000-0000-0000-0000-000000000042', 'invoice_usage_created', 'invoices', '50000000-0000-0000-0000-000000000003:usage', '${CUSTOMER_A}', '${CONTRACT_A}', 'HFX GOÄ', 950.4, 180.58, 1130.98, 'approved', 'open'),
      ('60000000-0000-0000-0000-000000000095', 'invoice_usage_created', 'invoices', '50000000-0000-0000-0000-000000000004:usage', '${CUSTOMER_A}', '${CONTRACT_A}', 'HFX GOÄ', 100, 19, 119, 'approved', 'open');
    INSERT INTO public.fibu_events (event_type, source_module, source_reference_id, customer_id, contract_id, product_name, amount_net, tax_amount, amount_gross, status, export_status, correction_of_event_id)
    VALUES ('invoice_usage_created', 'invoices', '50000000-0000-0000-0000-000000000003:usage:storno', '${CUSTOMER_A}', '${CONTRACT_A}', 'HFX GOÄ', -950.4, -180.58, -1130.98, 'approved', 'open', '60000000-0000-0000-0000-000000000042');

    -- 1x usage_revenue + 1x contract_signup Provision auf 0095
    INSERT INTO public.commission_payouts (sales_partner_id, sales_partner_name, contract_id, invoice_id, product_name, commission_type, commission_role, payout_trigger, commission_rate, commission_base_amount, commission_amount, period_month, status)
    VALUES
      ('${PARTNER_A}', 'AD Test', '${CONTRACT_A}', '50000000-0000-0000-0000-000000000004', 'HFX GOÄ', 'prozent', 'ad', 'usage_revenue', 10, 100, 10, '2026-11', 'approved'),
      ('${PARTNER_A}', 'AD Test', '${CONTRACT_A}', '50000000-0000-0000-0000-000000000004', 'HFX GOÄ', 'festbetrag', 'ad', 'contract_signup', 100, 100, 100, '2026-11', 'approved');
  `);

  for (const file of [
    'drizzle/migrations/0014_invoice_number_counter_and_trigger.sql',
    'drizzle/migrations/0015_invoice_number_gaps.sql',
    'drizzle/migrations/0016_invoice_status_ohne_versand.sql',
    'drizzle/migrations/0017_invoice_status_log.sql',
    'drizzle/migrations/0018_invoice_immutability_and_status_trigger.sql',
    'drizzle/migrations/0019_invoice_delete_protection.sql',
    'drizzle/migrations/0020_fix_invoice_status_log_delete_guard.sql',
    'drizzle/migrations/0021_invoice_number_gaps_0001_to_0008.sql',
    'drizzle/migrations/0022_invoice_insert_status_log_trigger.sql',
    'drizzle/migrations/0023_invoice_storno_columns.sql',
    'drizzle/migrations/0024_invoice_storno_guard_trigger.sql',
    'drizzle/migrations/0025_cancel_invoice_rpc.sql',
    'drizzle/migrations/0026_backfill_storno_documents_rpc.sql',
    'drizzle/migrations/0027_invoice_status_log_seq_and_testcluster_prefix.sql',
    'drizzle/migrations/0028_correct_refund_date_rpc_and_guard.sql',
  ]) {
    await db.exec(readFileSync(file, 'utf8'));
  }
}, 30000);

afterAll(async () => { await db.close(); });

describe('Auftrag C2 Phase 1 – Storno-Migrationen & RPCs', () => {
  it('erlaubt Storno nur über cancel_invoice (nur Admin + Pflichtgrund)', async () => {
    await asUser(ADMIN);
    await expect(
      db.query(`UPDATE public.invoices SET status = 'storniert' WHERE id = '50000000-0000-0000-0000-000000000004'`)
    ).rejects.toThrow(/Unzulässiger Rechnungs-Statuswechsel/);

    await asUser(FIBU);
    await expect(
      db.query(`SELECT public.cancel_invoice('50000000-0000-0000-0000-000000000004', 'Test')`)
    ).rejects.toThrow(/Nur Administratoren/);

    await asUser(ADMIN);
    await expect(
      db.query(`SELECT public.cancel_invoice('50000000-0000-0000-0000-000000000004', '   ')`)
    ).rejects.toThrow(/Stornogrund ist erforderlich/);
  });

  it('erzeugt per cancel_invoice Stornobeleg, FiBu-Gegenbuchung und nur usage_revenue-Rücknahme', async () => {
    await asUser(ADMIN);
    const res = await db.query<{ res: any }>(
      `SELECT public.cancel_invoice('50000000-0000-0000-0000-000000000004', 'Falsch abgerechnet') AS res`
    );
    const r = res.rows[0]!.res;
    expect(r.storno_invoice_number).toBe('RE-2026-0096');
    expect(r.fibu_events_created).toBe(1);
    expect(r.commission_reversals_created).toBe(1);

    // Original + Storno = 0 €
    const sum = await db.query<{ net: string; gross: string }>(
      `SELECT sum(net_amount)::text AS net, sum(gross_amount)::text AS gross
       FROM public.invoices WHERE id IN ('50000000-0000-0000-0000-000000000004', $1)`,
      [r.storno_invoice_id]
    );
    expect(Number(sum.rows[0]!.net)).toBe(0);
    expect(Number(sum.rows[0]!.gross)).toBe(0);

    // Stornobeleg nicht erneut stornierbar; Stornofelder unveränderbar
    await expect(
      db.query(`SELECT public.cancel_invoice($1, 'Nochmals')`, [r.storno_invoice_id])
    ).rejects.toThrow(/kann nicht storniert werden/);
    await expect(
      db.query(`UPDATE public.invoices SET storno_reason = 'Anders' WHERE id = $1`, [r.storno_invoice_id])
    ).rejects.toThrow(/Stornogrund.*unveränderbar/);

    // Nur usage_revenue wurde negativ gegengebucht, contract_signup blieb unberührt
    const comms = await db.query<{ payout_trigger: string; commission_amount: string }>(
      `SELECT payout_trigger, commission_amount::text FROM public.commission_payouts WHERE invoice_id = $1`,
      [r.storno_invoice_id]
    );
    expect(comms.rows).toEqual([{ payout_trigger: 'usage_revenue', commission_amount: '-10' }]);
  });

  it('erlaubt refunded_at und refund_reference genau einmal und protokolliert den Vorgang', async () => {
    await asUser(ADMIN);
    await db.query(
      `UPDATE public.invoices SET refunded_at = now(), refund_reference = 'Überweisung Fibu 01.12.'
       WHERE id = '50000000-0000-0000-0000-000000000004'`
    );
    const log = await db.query<{ note: string }>(
      `SELECT note FROM public.invoice_status_log
       WHERE invoice_id = '50000000-0000-0000-0000-000000000004' AND note LIKE 'Erstattung vermerkt:%'`
    );
    expect(log.rows).toHaveLength(1);

    await expect(
      db.query(`UPDATE public.invoices SET refund_reference = 'Neu' WHERE id = '50000000-0000-0000-0000-000000000004'`)
    ).rejects.toThrow(/Erstattungsreferenz.*bereits gesetzt/);
  });

  it('belegt Altfälle über backfill_storno_documents nach, ohne 0042-FiBu zu duplizieren und mit C3-Marker & Testcluster', async () => {
    await asUser(ADMIN);
    const res = await db.query<{ res: any }>(`SELECT public.backfill_storno_documents() AS res`);
    expect(res.rows[0]!.res.created_count).toBe(3);

    // RE-2026-0042 darf keine zweite FiBu-Gegenbuchung bekommen haben
    const fe42 = await db.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.fibu_events WHERE correction_of_event_id = '60000000-0000-0000-0000-000000000042'`
    );
    expect(Number(fe42.rows[0]!.cnt)).toBe(1);

    // RE-2026-0022 (fehlendes Original) hat Gegenbuchung mit original_missing = true
    const fe22 = await db.query<{ metadata: any }>(
      `SELECT metadata FROM public.fibu_events WHERE metadata->>'original_invoice_number' = 'RE-2026-0022'`
    );
    expect(fe22.rows[0]?.metadata?.original_missing).toBe(true);
    expect(fe22.rows[0]?.metadata?.note).toBe('Original fehlt, siehe C3');

    // RE-2026-0011 (Testcluster) hat Status ohne_versand und Testcluster-Hinweis
    const st11 = await db.query<{ status: string; notes: string }>(
      `SELECT status, notes FROM public.invoices WHERE cancels_invoice_id = '50000000-0000-0000-0000-000000000001'`
    );
    expect(st11.rows[0]?.status).toBe('ohne_versand');
    expect(st11.rows[0]?.notes).toContain('Testcluster');

    // Auch HFX-I01070-Varianten (LIKE 'HFX-I01070%') werden als Testcluster erkannt
    const subTestInv = (await db.query<{ id: string }>(
      `INSERT INTO public.invoices (contract_id, customer_name, customer_number, rechnungs_email, positions, net_amount, tax_rate, tax_amount, gross_amount, status, email_sent_at)
       VALUES ('${CONTRACT_A}', 'Peter Test Filiale', 'HFX-I01070-2', 'test2@example.de', '[{"description":"Test","quantity":1,"unit_price":10}]'::jsonb, 10, 19, 1.9, 11.9, 'versendet', now())
       RETURNING id`
    )).rows[0]!;
    const subCancel = await db.query<{ res: any }>(
      `SELECT public.cancel_invoice($1, 'Testcluster-Präfix') AS res`,
      [subTestInv.id]
    );
    expect(subCancel.rows[0]!.res.is_testcluster).toBe(true);
    const subStorno = await db.query<{ status: string; notes: string }>(
      `SELECT status, notes FROM public.invoices WHERE id = $1`,
      [subCancel.rows[0]!.res.storno_invoice_id]
    );
    expect(subStorno.rows[0]?.status).toBe('ohne_versand');
    expect(subStorno.rows[0]?.notes).toContain('Testcluster');
  });

  it('berichtigt refunded_at ausschließlich über correct_refund_date (nur Admin, Pflichtgrund, Referenz unverändert, im Statusverlauf)', async () => {
    // Direkte Änderung von refunded_at bleibt gesperrt
    await asUser(ADMIN);
    await expect(
      db.query(`UPDATE public.invoices SET refunded_at = '2026-11-10T00:00:00Z' WHERE id = '50000000-0000-0000-0000-000000000004'`)
    ).rejects.toThrow(/Erstattungsdatum.*bereits gesetzt/);

    // Nicht-Admin abgelehnt
    await asUser(FIBU);
    await expect(
      db.query(`SELECT public.correct_refund_date('50000000-0000-0000-0000-000000000004', '2026-11-10', 'Testgrund')`)
    ).rejects.toThrow(/Nur Administratoren/);

    // Leerer Grund abgelehnt
    await asUser(ADMIN);
    await expect(
      db.query(`SELECT public.correct_refund_date('50000000-0000-0000-0000-000000000004', '2026-11-10', '   ')`)
    ).rejects.toThrow(/Grund/);

    // Rechnung ohne gesetztes refunded_at abgelehnt
    await expect(
      db.query(`SELECT public.correct_refund_date('50000000-0000-0000-0000-000000000002', '2026-11-10', 'Fehlt noch')`)
    ).rejects.toThrow(/noch kein Erstattungsdatum gesetzt/);

    // Admin-Aufruf berichtigt refunded_at, lässt refund_reference unverändert und schreibt in invoice_status_log
    const res = await db.query<{ res: any }>(
      `SELECT public.correct_refund_date('50000000-0000-0000-0000-000000000004', '2026-11-10', 'Datum aus Stripe-Protokoll übernommen') AS res`
    );
    expect(res.rows[0]!.res.refund_reference).toBe('Überweisung Fibu 01.12.');

    const inv = await db.query<{ refunded_date: string; refund_reference: string }>(
      `SELECT to_char(refunded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS refunded_date, refund_reference
       FROM public.invoices WHERE id = '50000000-0000-0000-0000-000000000004'`
    );
    expect(inv.rows[0]?.refunded_date).toBe('2026-11-10');
    expect(inv.rows[0]?.refund_reference).toBe('Überweisung Fibu 01.12.');

    const log = await db.query<{ source: string; note: string; changed_by: string | null }>(
      `SELECT source, note, changed_by FROM public.invoice_status_log
       WHERE invoice_id = '50000000-0000-0000-0000-000000000004' AND source = 'correct_refund_date'`
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]?.changed_by).toBe(ADMIN);
    expect(log.rows[0]?.note).toContain('-> 2026-11-10');
    expect(log.rows[0]?.note).toContain('Datum aus Stripe-Protokoll übernommen');
  });
});