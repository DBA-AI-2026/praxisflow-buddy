// @vitest-environment node
// Execute the applied migrations in isolated PostgreSQL; never touch live users or data.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tables = [
  'invoices', 'commission_payouts', 'fibu_events', 'fibu_export_batches',
  'accounting_costs', 'contracts', 'usage_charges',
] as const;
const FIBU = '10000000-0000-0000-0000-000000000001';
const INACTIVE = '10000000-0000-0000-0000-000000000002';
const ADMIN = '10000000-0000-0000-0000-000000000003';
const OTHER = '10000000-0000-0000-0000-000000000004';
const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO authenticated, anon;
    CREATE TYPE public.app_role AS ENUM
      ('admin', 'sales_partner', 'user', 'sales_lead', 'vertragsabteilung', 'regional_lead', 'tippgeber');
    CREATE TABLE public.user_roles (user_id uuid, role public.app_role, is_active boolean);
    CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles
        WHERE user_id = _user_id AND role = _role AND is_active = true)
    $$;
  `);
  // Separate committed statements mirror the two separate live migrations.
  await db.exec(readFileSync('drizzle/migrations/0012_add_fibu_role.sql', 'utf8'));
  await db.exec(`
    INSERT INTO public.user_roles VALUES
      ('${FIBU}', 'fibu', true), ('${INACTIVE}', 'fibu', false), ('${ADMIN}', 'admin', true);
  `);
  for (const table of tables) {
    // Minimal fixtures retain existing admin access; no real financial or customer records.
    await db.exec(`
      CREATE TABLE public.${table} (id int PRIMARY KEY, value text, created_by uuid);
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.${table} TO authenticated;
      GRANT SELECT ON public.${table} TO anon;
      ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Existing admin access" ON public.${table} FOR ALL
        USING (public.has_role(auth.uid(), 'admin'))
        WITH CHECK (public.has_role(auth.uid(), 'admin'));
      INSERT INTO public.${table} VALUES (1, 'unchanged', '${OTHER}');
    `);
  }
  // Preserve the existing contract-owner UPDATE rule, which is not restricted by role.
  await db.exec(`
    CREATE POLICY "Users can update own contracts or admin all" ON public.contracts
    FOR UPDATE TO authenticated
    USING (auth.uid() = created_by OR public.has_role(auth.uid(), 'admin')
      OR public.has_role(auth.uid(), 'vertragsabteilung'))
    WITH CHECK (auth.uid() = created_by OR public.has_role(auth.uid(), 'admin')
      OR public.has_role(auth.uid(), 'vertragsabteilung'));
  `);
  await db.exec(readFileSync('drizzle/migrations/0013_fibu_select_policies.sql', 'utf8'));
}, 30000);

afterAll(async () => { await db.close(); });

async function asUser<T>(id: string | null, work: () => Promise<T>, role = 'authenticated') {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
  await db.exec(`SET ROLE ${role}`);
  try { return await work(); }
  finally { await db.exec('RESET ROLE'); }
}

describe('fibu read-only SELECT migrations', () => {
  it('adds fibu once to the existing role enum', async () => {
    const result = await db.query<{ enumlabel: string }>(
      "SELECT enumlabel FROM pg_enum WHERE enumtypid='public.app_role'::regtype AND enumlabel='fibu'",
    );
    expect(result.rows).toEqual([{ enumlabel: 'fibu' }]);
  });

  for (const table of tables) {
    it(`active fibu reads ${table}`, async () => {
      const result = await asUser(FIBU, () => db.query(`SELECT id, value FROM public.${table}`));
      expect(result.rows).toEqual([{ id: 1, value: 'unchanged' }]);
    });

    it(`inactive fibu cannot read ${table}`, async () => {
      const result = await asUser(INACTIVE, () => db.query(`SELECT * FROM public.${table}`));
      expect(result.rows).toEqual([]);
    });

    it(`unrelated authenticated users cannot read ${table}`, async () => {
      const result = await asUser(OTHER, () => db.query(`SELECT * FROM public.${table}`));
      expect(result.rows).toEqual([]);
    });

    it(`anonymous users cannot read ${table}`, async () => {
      const result = await asUser(null, () => db.query(`SELECT * FROM public.${table}`), 'anon');
      expect(result.rows).toEqual([]);
    });

    it(`fibu receives no new write access to ${table}`, async () => {
      await asUser(FIBU, async () => {
        await expect(db.exec(`INSERT INTO public.${table} VALUES (2, 'forbidden', '${FIBU}')`))
          .rejects.toThrow(/row-level security/);
        expect((await db.query(`UPDATE public.${table} SET value='forbidden' WHERE id=1 RETURNING id`)).rows)
          .toEqual([]);
        expect((await db.query(`DELETE FROM public.${table} WHERE id=1 RETURNING id`)).rows).toEqual([]);
      });
      expect((await db.query(`SELECT id, value FROM public.${table}`)).rows)
        .toEqual([{ id: 1, value: 'unchanged' }]);
    });

    it(`existing admin access to ${table} remains intact`, async () => {
      await asUser(ADMIN, async () => {
        expect((await db.query(`SELECT id FROM public.${table}`)).rows).toEqual([{ id: 1 }]);
        await db.exec(`INSERT INTO public.${table} VALUES (2, 'admin', '${ADMIN}')`);
        expect((await db.query(`UPDATE public.${table} SET value='admin update' WHERE id=2 RETURNING id`)).rows)
          .toEqual([{ id: 2 }]);
        expect((await db.query(`DELETE FROM public.${table} WHERE id=2 RETURNING id`)).rows)
          .toEqual([{ id: 2 }]);
      });
    });
  }

  it('does not revoke pre-existing contract-owner UPDATE access', async () => {
    await db.exec(`INSERT INTO public.contracts VALUES (3, 'owned', '${FIBU}')`);
    try {
      const result = await asUser(FIBU, () => db.query(
        "UPDATE public.contracts SET value='owner update' WHERE id=3 RETURNING value",
      ));
      expect(result.rows).toEqual([{ value: 'owner update' }]);
    } finally { await db.exec('DELETE FROM public.contracts WHERE id=3'); }
  });
});