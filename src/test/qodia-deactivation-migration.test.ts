// @vitest-environment node
// Execute the exact migration in isolated PostgreSQL; never call an external provider.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';

const fields = ['qodia_deactivation_status', 'qodia_deactivation_attempted_at',
  'qodia_deactivated_at', 'qodia_deactivation_error'] as const;
const protectedValues = ["'pending'", "'2026-12-02T12:00:00Z'", "'2026-12-02T12:00:00Z'", "'offline error'"];
const approved = ['bb838227-d725-41f0-80f0-9386a28e4c2a', 'fa68476d-a92d-4035-9cf0-eb49e7906a56'];
const other = '00000000-0000-0000-0000-000000000003';
const roles = ['admin', 'sales_lead', 'regional_lead', 'user', 'sales_partner', 'vertragsabteilung'];
const db = new PGlite();
let policiesBefore: unknown[] = [];

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.contracts (id uuid PRIMARY KEY, hfx_customer_number text, status text);
    INSERT INTO public.contracts VALUES
      ('${approved[0]}', 'HFX-I01130', 'beendet'),
      ('${approved[1]}', 'HFX-I01216', 'beendet'), ('${other}', 'HFX-OFFLINE', 'aktiv');
    CREATE TABLE public.contract_provider_status (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contract_id uuid NOT NULL,
      provider text NOT NULL, registration_status text DEFAULT 'registered',
      metadata jsonb DEFAULT '{}', plan_upgrade_status text, updated_at timestamptz,
      UNIQUE (contract_id, provider)
    );
    GRANT ALL ON public.contract_provider_status TO anon, authenticated, service_role;
    ALTER TABLE public.contract_provider_status ENABLE ROW LEVEL SECURITY;
    -- Fixtures model existing authorized row access. All application roles use
    -- the authenticated DB role, including admins; none is the service role.
    CREATE POLICY "Existing admin access" ON public.contract_provider_status FOR ALL TO authenticated
      USING (current_setting('fixture.app_role', true)='admin')
      WITH CHECK (current_setting('fixture.app_role', true)='admin');
    CREATE POLICY "Existing sales read" ON public.contract_provider_status FOR SELECT TO authenticated
      USING (current_setting('fixture.app_role', true) IN
        ('sales_lead','regional_lead','user','sales_partner','vertragsabteilung'));
    CREATE POLICY "Existing sales insert" ON public.contract_provider_status FOR INSERT TO authenticated
      WITH CHECK (current_setting('fixture.app_role', true) IN
        ('sales_lead','regional_lead','user','sales_partner','vertragsabteilung'));
    CREATE POLICY "Existing sales update" ON public.contract_provider_status FOR UPDATE TO authenticated
      USING (current_setting('fixture.app_role', true) IN
        ('sales_lead','regional_lead','user','sales_partner','vertragsabteilung'))
      WITH CHECK (current_setting('fixture.app_role', true) IN
        ('sales_lead','regional_lead','user','sales_partner','vertragsabteilung'));
    INSERT INTO public.contract_provider_status (contract_id,provider,metadata,plan_upgrade_status) VALUES
      ('${approved[0]}','qodia','{"existing":"keep"}','success'),
      ('${approved[1]}','qodia','{"existing":"keep"}','success'),
      ('${other}','qodia','{"existing":"keep"}','success');
  `);
  policiesBefore = (await db.query("SELECT policyname,cmd,roles,qual,with_check FROM pg_policies WHERE tablename='contract_provider_status' ORDER BY policyname")).rows;
  const committed = readdirSync('drizzle/migrations').find(name => name.endsWith('_qodia_deactivation_state.sql'));
  const migrationPath = process.env.QODIA_DEACTIVATION_MIGRATION
    ?? (committed ? `drizzle/migrations/${committed}` : undefined);
  if (!migrationPath) throw new Error('Applied qodia_deactivation_state migration is missing');
  await db.exec(readFileSync(migrationPath, 'utf8'));
}, 30000);

afterAll(async () => { await db.close(); });

async function asRole<T>(role: string, work: () => Promise<T>, appRole = 'admin') {
  await db.query("SELECT set_config('fixture.app_role',$1,false)", [appRole]);
  await db.exec(`SET ROLE ${role}`);
  try { return await work(); } finally { await db.exec('RESET ROLE'); }
}

describe('Phase B / Schritt A service-only provider deactivation fields', () => {
  it('backfills exactly I01130 and I01216 as manual on the approved fallback Berlin day', async () => {
    const result = await db.query(`SELECT c.hfx_customer_number, s.qodia_deactivation_status,
      to_char(s.qodia_deactivated_at AT TIME ZONE 'Europe/Berlin','YYYY-MM-DD HH24:MI:SS') AS berlin_date,
      s.qodia_deactivation_attempted_at, s.qodia_deactivation_error
      FROM contract_provider_status s JOIN contracts c ON c.id=s.contract_id
      WHERE s.qodia_deactivation_status IS NOT NULL ORDER BY c.hfx_customer_number`);
    expect(result.rows).toEqual(['HFX-I01130', 'HFX-I01216'].map(hfx => ({
      hfx_customer_number: hfx, qodia_deactivation_status: 'manual', berlin_date: '2026-12-02 00:00:00',
      qodia_deactivation_attempted_at: null, qodia_deactivation_error: null,
    })));
    expect((await db.query('SELECT count(*)::int AS count FROM contract_provider_status')).rows).toEqual([{ count: 3 }]);
  });

  it('leaves other provider fields and existing row policies unchanged', async () => {
    expect((await db.query("SELECT metadata, plan_upgrade_status FROM contract_provider_status ORDER BY contract_id")).rows)
      .toEqual(Array.from({ length: 3 }, () => ({ metadata: { existing: 'keep' }, plan_upgrade_status: 'success' })));
    expect((await db.query("SELECT policyname,cmd,roles,qual,with_check FROM pg_policies WHERE tablename='contract_provider_status' ORDER BY policyname")).rows)
      .toEqual(policiesBefore);
    expect((await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.contract_provider_status'::regclass")).rows)
      .toEqual([{ relrowsecurity: true }]);
  });

  for (const appRole of roles) {
    for (const [index, field] of fields.entries()) {
      it(`${appRole} cannot INSERT or UPDATE ${field} despite authorized row policies`, async () => {
        await asRole('authenticated', async () => {
          await expect(db.exec(`UPDATE contract_provider_status SET ${field}=${protectedValues[index]} WHERE contract_id='${other}'`))
            .rejects.toThrow(/permission denied/);
          await expect(db.exec(`INSERT INTO contract_provider_status (contract_id,provider,${field}) VALUES ('${other}','offline',${protectedValues[index]})`))
            .rejects.toThrow(/permission denied/);
        }, appRole);
      });
    }
    it(`${appRole} retains writes to old fields and insert without new fields`, async () => {
      await asRole('authenticated', async () => {
        expect((await db.query(`UPDATE contract_provider_status SET metadata='{"existing":"keep"}' WHERE contract_id='${other}' AND provider='qodia' RETURNING contract_id`)).rows)
          .toEqual([{ contract_id: other }]);
        await db.exec(`INSERT INTO contract_provider_status (contract_id,provider) VALUES ('${other}','offline-${appRole}')`);
      }, appRole);
    });
  }

  it('service_role writes all four fields and can clear them', async () => {
    await asRole('service_role', async () => {
      for (const [index, field] of fields.entries()) {
        expect((await db.query(`UPDATE contract_provider_status SET ${field}=${protectedValues[index]} WHERE contract_id='${other}' AND provider='qodia' RETURNING ${field}`)).rows[0]?.[field])
          .not.toBeNull();
        await db.exec(`UPDATE contract_provider_status SET ${field}=NULL WHERE contract_id='${other}' AND provider='qodia'`);
      }
      await db.exec(`INSERT INTO contract_provider_status (contract_id,provider,qodia_deactivation_status) VALUES ('${other}','service-fixture','pending')`);
    });
  });

  for (const status of ['pending', 'sent', 'failed', 'manual', 'not_applicable']) {
    it(`accepts the specified status ${status} for service_role`, async () => {
      await asRole('service_role', async () => {
        expect((await db.query(`UPDATE contract_provider_status SET qodia_deactivation_status=$1 WHERE contract_id='${other}' AND provider='qodia' RETURNING qodia_deactivation_status`, [status])).rows)
          .toEqual([{ qodia_deactivation_status: status }]);
      });
    });
  }
  it('rejects a status outside the five approved values', async () => {
    await asRole('service_role', () => expect(db.exec(`UPDATE contract_provider_status SET qodia_deactivation_status='active' WHERE contract_id='${other}' AND provider='qodia'`))
      .rejects.toThrow(/cps_qodia_deactivation_status_allowed/));
  });

  it('prevents an admin from deleting or reassigning a protected manual record', async () => {
    await asRole('authenticated', async () => {
      await expect(db.exec(`DELETE FROM contract_provider_status WHERE contract_id='${approved[0]}'`))
        .rejects.toThrow(/only by service_role/);
      await expect(db.exec(`UPDATE contract_provider_status SET provider='moved' WHERE contract_id='${approved[0]}'`))
        .rejects.toThrow(/only by service_role/);
    });
  });

  it('blocks indirect owner writes through the invoker trigger even with spoofed JWT role', async () => {
    await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
    await expect(db.exec(`UPDATE contract_provider_status SET qodia_deactivation_status='sent' WHERE contract_id='${approved[0]}'`))
      .rejects.toThrow(/only by service_role/);
  });
});