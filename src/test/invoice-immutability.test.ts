// @vitest-environment node
// Executes the real C1 Phase-1 migrations (0014–0019) in isolated PGlite; never touches live data.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ADMIN = '10000000-0000-0000-0000-000000000001';
const FIBU = '10000000-0000-0000-0000-000000000002';
const CONTRACT_A = '20000000-0000-0000-0000-000000000001';
const db = new PGlite();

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
        SELECT 1 FROM public.user_roles
        WHERE user_id = _user_id AND role = _role AND is_active = true
      )
    $$;
    INSERT INTO public.user_roles VALUES ('${ADMIN}', 'admin', true), ('${FIBU}', 'fibu', true);
    INSERT INTO public.profiles VALUES ('${ADMIN}', 'Test Admin', 'admin@example.test');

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

    -- Vorhandene Basisdaten vor Migration: RE-2026-0095 + 1 automatischer 0-€-Entwurf
    INSERT INTO public.invoices (invoice_number, contract_id, customer_name, customer_number, billing_period_month, net_amount, tax_amount, gross_amount, status)
    VALUES
      ('RE-2026-0094', '${CONTRACT_A}', 'Null-Euro Praxis', 'HFX-I90001', '2026-10', 0, 0, 0, 'entwurf'),
      ('RE-2026-0095', '${CONTRACT_A}', 'Bezahlt Praxis', 'HFX-I90002', '2026-11', 100, 19, 119, 'bezahlt');

    -- Placeholder-Trigger wie vor C1
    CREATE FUNCTION public.auto_assign_invoice_number() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RETURN NEW; END;
    $$;
    CREATE TRIGGER trigger_auto_invoice_number
      BEFORE INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.auto_assign_invoice_number();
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
  ]) {
    await db.exec(readFileSync(file, 'utf8'));
  }
}, 30000);

afterAll(async () => { await db.close(); });

describe('Auftrag C1 Phase 1 – SQL-Gegenproben', () => {
  it('stellt bestehende automatische 0-€-Entwürfe auf ohne_versand um und initialisiert Zähler bei 95', async () => {
    const zero = await db.query<{ status: string }>(
      `SELECT status FROM public.invoices WHERE invoice_number = 'RE-2026-0094'`
    );
    expect(zero.rows[0]?.status).toBe('ohne_versand');

    const counter = await db.query<{ last_number: number }>(
      `SELECT last_number FROM public.invoice_number_counter WHERE year = 2026`
    );
    expect(counter.rows[0]?.last_number).toBe(95);
  });

  it('lehnt Änderungen von Betrag oder Rechnungsnummer ab', async () => {
    await expect(
      db.query(`UPDATE public.invoices SET gross_amount = 999 WHERE invoice_number = 'RE-2026-0095'`)
    ).rejects.toThrow(/Rechnungsbeträge.*unveränderbar/);

    await expect(
      db.query(`UPDATE public.invoices SET invoice_number = 'RE-2026-9999' WHERE invoice_number = 'RE-2026-0095'`)
    ).rejects.toThrow(/Rechnungsnummer.*unveränderbar/);
  });

  it('lehnt Statuswechsel bezahlt -> entwurf und noch nicht freigeschaltetes storniert ab', async () => {
    await expect(
      db.query(`UPDATE public.invoices SET status = 'entwurf' WHERE invoice_number = 'RE-2026-0095'`)
    ).rejects.toThrow(/Unzulässiger Rechnungs-Statuswechsel/);

    await expect(
      db.query(`UPDATE public.invoices SET status = 'storniert' WHERE invoice_number = 'RE-2026-0095'`)
    ).rejects.toThrow(/Unzulässiger Rechnungs-Statuswechsel/);
  });

  it('lehnt das Löschen einer regulären Rechnung ab und entfernt die Admin-Delete-Policy', async () => {
    await expect(
      db.query(`DELETE FROM public.invoices WHERE invoice_number = 'RE-2026-0095'`)
    ).rejects.toThrow(/dürfen nicht gelöscht werden/);

    const policies = await db.query<{ policyname: string }>(
      `SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'invoices'`
    );
    const names = policies.rows.map((r) => r.policyname);
    expect(names).not.toContain('Admins can delete invoices');
    expect(names).toContain('Admins can update invoices');
  });

  it('verbraucht bei absichtlich doppeltem Anlegen (23505) keine Nummer', async () => {
    // Erste Anlage für 2026-12 zieht 0096
    const first = await db.query<{ invoice_number: string }>(
      `INSERT INTO public.invoices (contract_id, customer_name, customer_number, billing_period_month, net_amount, tax_amount, gross_amount, status)
       VALUES ('${CONTRACT_A}', 'Doppeltest', 'HFX-I90003', '2026-12', 10, 1.9, 11.9, 'entwurf')
       RETURNING invoice_number`
    );
    expect(first.rows[0]?.invoice_number).toBe('RE-2026-0096');

    // Absichtlich doppelte Anlage für denselben Vertrag + Monat → 23505
    await expect(
      db.query(
        `INSERT INTO public.invoices (contract_id, customer_name, customer_number, billing_period_month, net_amount, tax_amount, gross_amount, status)
         VALUES ('${CONTRACT_A}', 'Doppeltest', 'HFX-I90003', '2026-12', 10, 1.9, 11.9, 'entwurf')`
      )
    ).rejects.toThrow(/idx_invoices_contract_billing_period|duplicate key/);

    // Nächste gültige Anlage bekommt direkt 0097 – keine Lücke!
    const next = await db.query<{ invoice_number: string }>(
      `INSERT INTO public.invoices (contract_id, customer_name, customer_number, billing_period_month, net_amount, tax_amount, gross_amount, status)
       VALUES ('${CONTRACT_A}', 'Folgerechnung', 'HFX-I90003', '2027-01', 10, 1.9, 11.9, 'entwurf')
       RETURNING invoice_number`
    );
    expect(next.rows[0]?.invoice_number).toBe('RE-2026-0097');
  });

  it('lehnt externe Rechnungsnummern ab und trennt TEST-HARNESS% vom produktiven Zähler', async () => {
    await expect(
      db.query(
        `INSERT INTO public.invoices (invoice_number, customer_name, net_amount, tax_amount, gross_amount)
         VALUES ('RE-2026-7777', 'Extern', 10, 1.9, 11.9)`
      )
    ).rejects.toThrow(/Externe Rechnungsnummern werden nicht akzeptiert/);

    const before = (await db.query<{ last_number: number }>(
      `SELECT last_number FROM public.invoice_number_counter WHERE year = 2026`
    )).rows[0]!.last_number;

    const testInv = await db.query<{ id: string; invoice_number: string }>(
      `INSERT INTO public.invoices (customer_name, customer_number, net_amount, tax_amount, gross_amount)
       VALUES ('Test Harness', 'TEST-HARNESS-001', 0, 0, 0)
       RETURNING id, invoice_number`
    );
    expect(testInv.rows[0]?.invoice_number).toBe('TEST-0001');

    const after = (await db.query<{ last_number: number }>(
      `SELECT last_number FROM public.invoice_number_counter WHERE year = 2026`
    )).rows[0]!.last_number;
    expect(after).toBe(before);

    // TEST-HARNESS% darf gelöscht werden (inkl. Kaskade auf invoice_status_log)
    const testLogs = await db.query(`SELECT id FROM public.invoice_status_log WHERE invoice_id = $1`, [testInv.rows[0]!.id]);
    expect(testLogs.rows).toHaveLength(0);
    await db.query(`UPDATE public.invoices SET status = 'ohne_versand' WHERE id = $1`, [testInv.rows[0]!.id]);
    await db.query(`DELETE FROM public.invoices WHERE id = $1`, [testInv.rows[0]!.id]);
  });

  it('protokolliert Statuswechsel in invoice_status_log und ignoriert Updates mit gleichem Status', async () => {
    const inv = (await db.query<{ id: string }>(
      `SELECT id FROM public.invoices WHERE invoice_number = 'RE-2026-0096'`
    )).rows[0]!;

    // Gleicher Status (email_sent_at) → erlaubt, kein zusätzlicher Log-Eintrag (nur initialer Anlage-Eintrag)
    await db.query(`UPDATE public.invoices SET email_sent_at = now() WHERE id = $1`, [inv.id]);
    let logs = await db.query(`SELECT old_status, new_status FROM public.invoice_status_log WHERE invoice_id = $1`, [inv.id]);
    expect(logs.rows).toEqual([{ old_status: null, new_status: 'entwurf' }]);

    // entwurf -> versendet -> bezahlt
    await db.query(`UPDATE public.invoices SET status = 'versendet' WHERE id = $1`, [inv.id]);
    await db.query(`UPDATE public.invoices SET status = 'bezahlt' WHERE id = $1`, [inv.id]);

    logs = await db.query<{ old_status: string; new_status: string }>(
      `SELECT old_status, new_status FROM public.invoice_status_log WHERE invoice_id = $1 ORDER BY seq ASC`,
      [inv.id]
    );
    expect(logs.rows).toEqual([
      { old_status: null, new_status: 'entwurf' },
      { old_status: 'entwurf', new_status: 'versendet' },
      { old_status: 'versendet', new_status: 'bezahlt' },
    ]);

    // Direkte Anlage mit ohne_versand erzeugt ebenfalls einen Anlage-Eintrag im Statusverlauf
    const zeroInv = (await db.query<{ id: string }>(
      `INSERT INTO public.invoices (customer_name, customer_number, net_amount, tax_amount, gross_amount, status)
       VALUES ('Praxis Null', 'HFX-I01070', 0, 0, 0, 'ohne_versand')
       RETURNING id`
    )).rows[0]!;
    const zeroLogs = await db.query<{ old_status: string | null; new_status: string }>(
      `SELECT old_status, new_status FROM public.invoice_status_log WHERE invoice_id = $1`,
      [zeroInv.id]
    );
    expect(zeroLogs.rows).toEqual([{ old_status: null, new_status: 'ohne_versand' }]);

    // Protokoll und Lückenprotokoll sind unveränderbar
    await expect(
      db.query(`UPDATE public.invoice_number_gaps SET reason = 'x' WHERE invoice_number = 'RE-2026-0025'`)
    ).rejects.toThrow(/weder geändert noch gelöscht/);
    await expect(
      db.query(`DELETE FROM public.invoice_status_log WHERE invoice_id = $1`, [inv.id])
    ).rejects.toThrow(/dürfen nicht gelöscht werden/);
  });
});