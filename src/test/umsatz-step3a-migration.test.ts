// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1);
const USER = id(2);
const REG = id(3);
const TEAM = id(4);
const OTHER = id(5);
const PARTNER = id(6);
const TIP = id(7);

const sum = (rows: Record<string, unknown>[], key: string) =>
  Math.round(rows.reduce((acc, r) => acc + Number(r[key] ?? 0), 0) * 100) / 100;

async function queryAsUser(uid: string, fn: string, from = "2026-01-01", to = "2026-12-31") {
  await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  return (await db.query<Record<string, unknown>>(`SELECT * FROM public.${fn}($1::date, $2::date)`, [from, to])).rows;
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
    CREATE TABLE profiles(user_id uuid, full_name text);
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
      id uuid PRIMARY KEY, invoice_number text, contract_id uuid, customer_name text,
      customer_number text, net_amount numeric, gross_amount numeric, invoice_date date,
      status text, document_type text, stripe_invoice_id text, refunded_at timestamptz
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
      ('${USER}', 'user', true),
      ('${REG}', 'regional_lead', true),
      ('${TEAM}', 'user', true),
      ('${OTHER}', 'user', true),
      ('${PARTNER}', 'sales_partner', true),
      ('${TIP}', 'tippgeber', true);

    INSERT INTO profiles VALUES
      ('${USER}', 'Eigener AD'),
      ('${REG}', 'Regionalleiter'),
      ('${TEAM}', 'Team AD'),
      ('${OTHER}', 'Fremder AD');

    INSERT INTO user_regional_assignments VALUES ('${TEAM}', '${REG}');

    -- 2026 fixture matching live sums: 1103.85 netto / 1313.57 brutto / 1410.39 provision
    INSERT INTO contracts VALUES
      ('${id(11)}', '${USER}', 'Eigener AD', '${USER}', 'Alpha', 'HFX-I01111', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-15 10:00+00', 'aktiv'),
      ('${id(12)}', '${TEAM}', 'Team AD', '${TEAM}', 'Beta', 'HFX-I01112', 'HFX GOÄ', '2026-01-01', null, null, '2026-02-01 10:00+00', 'aktiv'),
      ('${id(13)}', '${OTHER}', 'Fremder AD', '${OTHER}', 'Gamma', 'HFX-I01113', 'HFX GOÄ', '2026-01-01', null, null, '2026-03-01 10:00+00', 'aktiv'),
      ('${id(14)}', '${USER}', 'Eigener AD', '${USER}', 'Peter Test', 'HFX-I01070-01', 'HFX GOÄ', '2026-01-01', null, null, '2026-01-01 10:00+00', 'aktiv');

    INSERT INTO invoices VALUES
      ('${id(21)}', 'RE-2026-0001', '${id(11)}', 'Alpha', 'HFX-I01111', 500.00, 595.00, '2026-03-01', 'bezahlt', 'rechnung', 'in_1', null),
      ('${id(22)}', 'RE-2026-0002', '${id(12)}', 'Beta', 'HFX-I01112', 453.37, 539.50, '2026-05-01', 'bezahlt', 'rechnung', 'in_2', null),
      ('${id(23)}', 'RE-2026-0003', '${id(13)}', 'Gamma', 'HFX-I01113', 150.48, 179.07, '2026-10-01', 'versendet', 'rechnung', null, null);

    INSERT INTO fibu_events(event_type, contract_id, source_reference_id, metadata, occurred_at, amount_net, amount_gross, correction_of_event_id) VALUES
      ('invoice_usage_created', '${id(11)}', '${id(21)}:usage', '{}', '2026-03-01 10:00+00', 500.00, 595.00, null),
      ('invoice_usage_created', '${id(12)}', '${id(22)}:usage', '{}', '2026-05-01 10:00+00', 453.37, 539.50, null),
      ('invoice_usage_created', '${id(13)}', '${id(23)}:usage', '{}', '2026-10-01 10:00+00', 150.48, 179.07, null),
      ('invoice_usage_created', '${id(14)}', 'test-inv', '{}', '2026-04-01 10:00+00', 39.60, 47.12, null),
      ('payment_received_reference', '${id(11)}', 'in_1', '{}', '2026-03-05 10:00+00', 500.00, 595.00, null),
      ('payment_received_reference', '${id(12)}', 'in_2', '{}', '2026-05-05 10:00+00', 453.37, 539.50, null);

    INSERT INTO commission_payouts(contract_id, invoice_id, sales_partner_id, commission_role, commission_amount, period_month, status) VALUES
      ('${id(11)}', '${id(21)}', '${USER}', 'ad', 600.00, '2026-03', 'paid'),
      ('${id(12)}', '${id(22)}', '${TEAM}', 'ad', 410.39, '2026-05', 'approved'),
      ('${id(13)}', '${id(23)}', '${OTHER}', 'ad', 200.00, '2026-10', 'pending'),
      ('${id(11)}', '${id(21)}', '${TIP}', 'tippgeber', 200.00, '2026-03', 'paid');
  `);

  const files = readdirSync("drizzle/migrations");
  const m0037 = files.find((f) => f.startsWith("0037_") && f.endsWith(".sql"));
  const m0038 = files.find((f) => f.startsWith("0038_") && f.endsWith(".sql"));
  if (!m0037 || !m0038) throw new Error("Expected 0037 and 0038 migrations");
  await db.exec(readFileSync(`drizzle/migrations/${m0037}`, "utf8"));
  await db.exec(readFileSync(`drizzle/migrations/${m0038}`, "utf8"));
}, 30000);

afterAll(() => db.close());

describe("Auftrag D — Schritt 3a Migration (Kern, System-RPCs, Dispatches, Settings)", () => {
  it("liefert identische 2026-Summen für get_umsatz_uebersicht (Admin) und get_umsatz_uebersicht_system", async () => {
    const adminRows = await queryAsUser(ADMIN, "get_umsatz_uebersicht");
    const systemRows = (
      await db.query<Record<string, unknown>>(
        `SELECT * FROM public.get_umsatz_uebersicht_system('2026-01-01'::date, '2026-12-31'::date)`,
      )
    ).rows;

    expect(systemRows).toEqual(adminRows);
    expect(sum(systemRows, "umsatz_netto")).toBe(1103.85);
    expect(sum(systemRows, "umsatz_brutto")).toBe(1313.57);
    expect(sum(systemRows, "vereinnahmt_brutto")).toBe(1134.5);
    expect(sum(systemRows, "offen_brutto")).toBe(179.07);
    expect(sum(systemRows, "prov_angelegt")).toBe(1410.39);
  });

  it("liefert identische Zeilen für get_umsatz_rechnungen (Admin) und get_umsatz_rechnungen_system", async () => {
    const adminRows = await queryAsUser(ADMIN, "get_umsatz_rechnungen");
    const systemRows = (
      await db.query<Record<string, unknown>>(
        `SELECT * FROM public.get_umsatz_rechnungen_system('2026-01-01'::date, '2026-12-31'::date)`,
      )
    ).rows;
    expect(systemRows).toEqual(adminRows);
    expect(systemRows).toHaveLength(3);
  });

  it("bewahrt Rollenprüfung in den Wrappern unverändert", async () => {
    expect(sum(await queryAsUser(USER, "get_umsatz_uebersicht"), "umsatz_netto")).toBe(500);
    expect(sum(await queryAsUser(REG, "get_umsatz_uebersicht"), "umsatz_netto")).toBe(453.37);
    expect(await queryAsUser(PARTNER, "get_umsatz_uebersicht")).toEqual([]);
    expect(await queryAsUser(TIP, "get_umsatz_rechnungen")).toEqual([]);
  });

  it("weist ungültigen Zeitraum in Wrapper und System-RPC ab", async () => {
    await expect(queryAsUser(ADMIN, "get_umsatz_uebersicht", "2026-12-31", "2026-01-01")).rejects.toThrow(
      "Ungültiger Zeitraum",
    );
    await expect(
      db.query(`SELECT * FROM public.get_umsatz_uebersicht_system('2026-12-31'::date, '2026-01-01'::date)`),
    ).rejects.toThrow("Ungültiger Zeitraum");
  });

  it("blockiert zweite 'auto'-Reservierung für denselben Monat, erlaubt aber beliebig viele 'preview'-Einträge", async () => {
    await db.query(
      `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status)
       VALUES ('2026-11', 'auto', ARRAY['dbarth@carecapital.de'], 'reserved')`,
    );

    await expect(
      db.query(
        `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status)
         VALUES ('2026-11', 'auto', ARRAY['dbarth@carecapital.de'], 'reserved')`,
      ),
    ).rejects.toThrow();

    await db.query(
      `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status, triggered_by)
       VALUES ('2026-11', 'preview', ARRAY['dbarth@carecapital.de'], 'sent', $1)`,
      [ADMIN],
    );
    await db.query(
      `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status, triggered_by)
       VALUES ('2026-11', 'preview', ARRAY['dbarth@carecapital.de'], 'sent', $1)`,
      [ADMIN],
    );
    await db.query(
      `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status)
       VALUES ('2026-12', 'auto', ARRAY['dbarth@carecapital.de'], 'reserved')`,
    );

    const countRes = await db.query<{ c: string }>(
      `SELECT count(*)::text c FROM public.umsatz_report_dispatches WHERE period_key = '2026-11' AND mode = 'preview'`,
    );
    expect(countRes.rows[0]?.c).toBe("2");
  });

  it("setzt exakte EXECUTE-Rechte: Kern niemand, *_system nur service_role, Wrapper nur authenticated", async () => {
    const res = await db.query<{
      proname: string;
      pub: boolean;
      anon: boolean;
      auth: boolean;
      svc: boolean;
      secdef: boolean;
    }>(`
      SELECT
        p.proname,
        has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc,
        p.prosecdef AS secdef
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN (
          '_umsatz_uebersicht_core',
          '_umsatz_rechnungen_core',
          'get_umsatz_uebersicht',
          'get_umsatz_rechnungen',
          'get_umsatz_uebersicht_system',
          'get_umsatz_rechnungen_system'
        )
      ORDER BY p.proname
    `);

    const byName = Object.fromEntries(res.rows.map((r) => [r.proname, r]));
    expect(byName._umsatz_uebersicht_core).toMatchObject({ pub: false, anon: false, auth: false, svc: false, secdef: true });
    expect(byName._umsatz_rechnungen_core).toMatchObject({ pub: false, anon: false, auth: false, svc: false, secdef: true });
    expect(byName.get_umsatz_uebersicht).toMatchObject({ pub: false, anon: false, auth: true, svc: false, secdef: true });
    expect(byName.get_umsatz_rechnungen).toMatchObject({ pub: false, anon: false, auth: true, svc: false, secdef: true });
    expect(byName.get_umsatz_uebersicht_system).toMatchObject({ pub: false, anon: false, auth: false, svc: true, secdef: true });
    expect(byName.get_umsatz_rechnungen_system).toMatchObject({ pub: false, anon: false, auth: false, svc: true, secdef: true });
  });

  it("erlaubt Lesen von umsatz_report_dispatches nur für Admin und Schreiben nur für service_role", async () => {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [ADMIN]);
    await db.exec("SET ROLE authenticated");
    try {
      const adminRead = await db.query(`SELECT id FROM public.umsatz_report_dispatches`);
      expect(adminRead.rows.length).toBeGreaterThan(0);
      await expect(
        db.query(
          `INSERT INTO public.umsatz_report_dispatches (period_key, mode, recipients, status)
           VALUES ('2027-01', 'preview', ARRAY['dbarth@carecapital.de'], 'sent')`,
        ),
      ).rejects.toThrow();
    } finally {
      await db.exec("RESET ROLE");
    }

    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [USER]);
    await db.exec("SET ROLE authenticated");
    try {
      const userRead = await db.query(`SELECT id FROM public.umsatz_report_dispatches`);
      expect(userRead.rows).toEqual([]);
    } finally {
      await db.exec("RESET ROLE");
    }
  });

  it("legt app_settings 'umsatz_report_settings' mit den vier Standard-Empfängern an", async () => {
    const res = await db.query<{ value: { recipients: string[] } }>(
      `SELECT value FROM public.app_settings WHERE key = 'umsatz_report_settings'`,
    );
    expect(res.rows[0]?.value).toEqual({
      recipients: [
        "wierskeiser@carecapital.de",
        "herffs@carecapital.de",
        "clement@carecapital.de",
        "dbarth@carecapital.de",
      ],
    });
  });
});