// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';

const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const A=id(1), U=id(2), R=id(3), TEAM=id(4), OTHER=id(5), PARTNER=id(6), TIP=id(7), FIBU=id(8), SL=id(9);
const query = async (uid: string, fn='get_umsatz_uebersicht', from='2026-01-01', to='2026-12-31', args='') => {
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[uid]);
  return (await db.query<Record<string,unknown>>(`select * from public.${fn}('${from}','${to}'${args})`)).rows;
};
const sum = (rows: Record<string,unknown>[], key: string) => rows.reduce((a,r)=>a+Number(r[key]??0),0);

beforeAll(async () => {
 await db.exec(`
 CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE TYPE app_role AS ENUM('admin','sales_lead','fibu','regional_lead','user','sales_partner','tippgeber','vertragsabteilung');
 CREATE TABLE user_roles(user_id uuid,role app_role,is_active boolean);
 CREATE FUNCTION has_role(uuid,app_role) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM user_roles WHERE user_id=$1 AND role=$2 AND is_active)$$;
 CREATE TABLE profiles(user_id uuid,full_name text);
 CREATE TABLE user_regional_assignments(user_id uuid,regional_lead_id uuid);
 CREATE FUNCTION is_in_regional_lead_team(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM user_regional_assignments WHERE regional_lead_id=$1 AND user_id=$2)$$;
 CREATE TABLE contracts(id uuid PRIMARY KEY,sales_partner_id uuid,sales_partner_name text,created_by uuid,customer_name text,hfx_customer_number text,product_name text,start_date date,effective_end_date date,cancellation_date date,created_at timestamptz,status text);
 CREATE TABLE invoices(id uuid PRIMARY KEY,invoice_number text,contract_id uuid,customer_name text,customer_number text,net_amount numeric,gross_amount numeric,invoice_date date,status text,document_type text,stripe_invoice_id text,refunded_at timestamptz);
 CREATE TABLE fibu_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_type text,contract_id uuid,source_reference_id text,metadata jsonb,occurred_at timestamptz,amount_net numeric,amount_gross numeric,correction_of_event_id uuid);
 CREATE TABLE commission_payouts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),contract_id uuid,invoice_id uuid,sales_partner_id uuid,sales_partner_name text,commission_role text,commission_amount numeric,period_month text,status text);
 INSERT INTO user_roles VALUES ('${A}','admin',true),('${U}','user',true),('${R}','regional_lead',true),('${TEAM}','user',true),('${OTHER}','user',true),('${PARTNER}','sales_partner',true),('${TIP}','tippgeber',true),('${FIBU}','fibu',true),('${SL}','sales_lead',true);
 INSERT INTO profiles VALUES ('${U}','Eigener AD'),('${R}','Regionalleiter'),('${TEAM}','Team AD'),('${OTHER}','Fremder AD');
 INSERT INTO user_regional_assignments VALUES ('${TEAM}','${R}');
 INSERT INTO contracts VALUES
 ('${id(11)}','${U}','Eigener AD','${U}','Alpha','HFX-I01111','GOÄ','2026-01-01',null,'2026-11-10','2026-01-31 23:30+00','aktiv'),
 ('${id(12)}','${TEAM}','Team AD','${TEAM}','Beta','HFX-I01112','EBM','2026-01-01','2026-11-30',null,'2026-01-01+00','beendet'),
 ('${id(13)}','${OTHER}','Fremder AD','${OTHER}','Gamma','HFX-I01113','GOÄ','2026-01-01',null,null,'2026-01-01+00','aktiv'),
 ('${id(14)}','${U}','Eigener AD','${U}','Test','HFX-I01070-01','GOÄ','2026-01-01',null,null,'2026-01-01+00','aktiv'),
 ('${id(15)}','${U}','Eigener AD','${U}','Harness','TEST-HARNESS-1','GOÄ','2026-01-01',null,null,'2026-01-01+00','aktiv');
 INSERT INTO invoices VALUES
 ('${id(21)}','RE-2026-0001','${id(11)}','Alpha','HFX-I01111',100,119,'2026-02-01','bezahlt','rechnung','in_1','2026-10-31 23:30+00'),
 ('${id(22)}','RE-2026-0002','${id(12)}','Beta','HFX-I01112',200,238,'2026-02-01','versendet','rechnung',null,null),
 ('${id(23)}','RE-2026-0003','${id(13)}','Gamma','HFX-I01113',300,357,'2026-02-01','bezahlt','rechnung',null,null),
 ('${id(24)}','RE-2026-0004','${id(11)}','Alpha','HFX-I01111',-10,-11.9,'2026-11-01','storniert','stornorechnung',null,null);
 INSERT INTO fibu_events(event_type,contract_id,source_reference_id,metadata,occurred_at,amount_net,amount_gross,correction_of_event_id) VALUES
 ('invoice_base_fee_created','${id(11)}','${id(21)}:base','{}','2026-01-31 23:00+00',29,34.51,null),
 ('invoice_usage_created','${id(11)}','${id(21)}:usage','{}','2026-02-01+00',71,84.49,null),
 ('invoice_created','${id(12)}','${id(22)}','{}','2026-02-01+00',200,238,null),
 ('invoice_created','${id(13)}','${id(23)}','{}','2026-02-01+00',300,357,null),
 ('invoice_usage_created','${id(11)}','${id(24)}:storno','{}','2026-11-01+00',-10,-11.9,'${id(99)}'),
 ('invoice_created','${id(14)}','test','{}','2026-02-01+00',999,999,null),
 ('invoice_created','${id(15)}','harness','{}','2026-02-01+00',888,888,null),
 ('invoice_created',null,'orphan','{}','2026-02-01+00',5,5.95,null),
 ('payment_received_reference','${id(11)}','in_1','{}','2026-03-31 22:00+00',100,119,null),
 ('payment_received_reference','${id(13)}','legacy','{"hfx_invoice_number":"RE-2026-0003"}','2026-02-01+00',300,357,null),
 ('payment_received_reference',null,'unmatched','{}','2026-02-01+00',7,8.33,null);
 INSERT INTO commission_payouts(contract_id,invoice_id,sales_partner_id,commission_role,commission_amount,period_month,status) VALUES
 ('${id(11)}','${id(21)}','${U}','ad',10,'2026-02','pending'),
 ('${id(12)}','${id(22)}','${TEAM}','ad',20,'2026-02','approved'),
 ('${id(13)}','${id(23)}','${OTHER}','ad',30,'2026-02','paid'),
 ('${id(11)}','${id(21)}','${TIP}','tippgeber',200,'2026-02','pending'),
 ('${id(11)}','${id(21)}','${PARTNER}','partner',50,'2026-02','pending'),
 ('${id(14)}',null,'${U}','ad',999,'2026-02','pending');
 `);
 const file=process.env.MIGRATION_SQL_FILE ?? `drizzle/migrations/${readdirSync('drizzle/migrations').find(f=>f.startsWith('0037_')&&f.endsWith('.sql'))}`;
 await db.exec(readFileSync(file,'utf8'));
},30000);
afterAll(()=>db.close());

describe('Auftrag D — echte lesende Umsatz-RPCs',()=>{
 it('summiert Erlöse einschließlich negativer Gegenbuchung genau einmal',async()=>expect(sum(await query(A),'umsatz_netto')).toBe(595));
 it('Grundgebühr + Nutzung + Sonstige entsprechen netto',async()=>{const r=await query(A);expect(sum(r,'davon_grundgebuehr_netto')).toBe(29);expect(sum(r,'davon_nutzung_netto')).toBe(61);expect(sum(r,'davon_sonstige_netto')).toBe(505);});
 it('Storno bleibt negativ',async()=>expect(sum(await query(A),'storno_netto')).toBe(-10));
 it('Monatsgrenze ist Berliner Mitternacht inklusiv',async()=>expect(sum(await query(U,'get_umsatz_uebersicht','2026-02-01','2026-02-28'),'umsatz_netto')).toBe(100));
 it('Sommergrenze ist exklusiv und ordnet Zahlung April zu',async()=>{expect(sum(await query(U,'get_umsatz_uebersicht','2026-03-01','2026-03-31'),'vereinnahmt_brutto')).toBe(0);expect(sum(await query(U,'get_umsatz_uebersicht','2026-04-01','2026-04-30'),'vereinnahmt_brutto')).toBe(119);});
 it('Erstattungsmonat ist Berlin, voller Brutto wird abgezogen',async()=>{const r=await query(U,'get_umsatz_uebersicht','2026-11-01','2026-11-30');expect(sum(r,'erstattet_brutto')).toBe(119);expect(sum(r,'vereinnahmt_brutto')).toBe(-119);});
 it('user sieht nur eigene Erlöse und eigene Provision ohne Tippgeber',async()=>{const r=await query(U);expect(sum(r,'umsatz_netto')).toBe(90);expect(sum(r,'prov_angelegt')).toBe(10);expect(r.some(x=>x.rolle==='tippgeber')).toBe(false);});
 it('regional_lead sieht eigenes Team, keine fremden und keine Tippgeber',async()=>{const r=await query(R);expect(sum(r,'umsatz_netto')).toBe(200);expect(sum(r,'prov_angelegt')).toBe(20);expect(r.find(x=>x.sales_partner_id===TEAM)?.regional_lead_id).toBe(R);});
 it.each([A,FIBU,SL])('privilegierte Rolle sieht alle einschließlich Tippgeber: %s',async uid=>{const r=await query(uid);expect(sum(r,'prov_angelegt')).toBe(310);expect(r.some(x=>x.rolle==='tippgeber')).toBe(true);});
 it.each([PARTNER,TIP,id(999)])('nicht erlaubte Rolle liefert leer: %s',async uid=>{expect(await query(uid)).toEqual([]);expect(await query(uid,'get_umsatz_rechnungen')).toEqual([]);});
 it('inaktive Rolle liefert leer',async()=>{await db.exec(`insert into user_roles values('${id(998)}','admin',false)`);expect(await query(id(998))).toEqual([]);});
 it('ohne AD ist eine eigene privilegierte Zeile',async()=>{const r=await query(A);expect(sum(r.filter(x=>x.ad_name==='ohne Zuordnung'),'umsatz_netto')).toBe(5);expect((await query(U)).some(x=>x.ad_name==='ohne Zuordnung')).toBe(false);});
 it('unzugeordnete Zahlungen bleiben im Detail und in Summen',async()=>{const r=await query(A,'get_umsatz_rechnungen');expect(r.find(x=>x.typ==='Zahlung')?.brutto).toBe('8.33');expect((await query(U,'get_umsatz_rechnungen')).some(x=>x.typ==='Zahlung')).toBe(false);});
 it('historische HFX-Rechnungsnummer liefert Zahlung und bezahlt_am',async()=>{const r=await query(A,'get_umsatz_rechnungen');expect(r.find(x=>x.rechnungsnr==='RE-2026-0003')?.bezahlt_am).toBeTruthy();expect(sum(await query(A),'vereinnahmt_brutto')).toBeCloseTo(365.33);});
 it('Filter können user-Rechte nicht erweitern',async()=>expect(await query(U,'get_umsatz_uebersicht','2026-01-01','2026-12-31',`,array['${OTHER}']::uuid[]`)).toEqual([]));
 it('Produktfilter verwendet Vertragsprodukt',async()=>expect(sum(await query(A,'get_umsatz_uebersicht','2026-01-01','2026-12-31',`,null,'EBM'`),'umsatz_netto')).toBe(200));
 it('Kundenteiltreffer ist unabhängig von Großschreibung',async()=>expect(sum(await query(A,'get_umsatz_uebersicht','2026-01-01','2026-12-31',`,null,null,'aLPH'`),'umsatz_netto')).toBe(90));
 it('Neuvertrag nimmt created_at statt start_date',async()=>expect(sum(await query(U,'get_umsatz_uebersicht','2026-02-01','2026-02-28'),'vertraege_neu')).toBe(1));
 it('Aktivzählung endet bei effective_end_date = Monatsende',async()=>expect(sum(await query(R,'get_umsatz_uebersicht','2026-11-01','2026-11-30'),'vertraege_aktiv')).toBe(0));
 it('Kündigungsdatum zählt, geleertes Datum nicht',async()=>{expect(sum(await query(U,'get_umsatz_uebersicht','2026-11-01','2026-11-30'),'vertraege_gekuendigt')).toBe(1);await db.exec(`update contracts set cancellation_date=null where id='${id(11)}'`);expect(sum(await query(U,'get_umsatz_uebersicht','2026-11-01','2026-11-30'),'vertraege_gekuendigt')).toBe(0);});
 it('Provisionsquote ist NULL bei Umsatz null',async()=>expect((await query(A)).find(x=>x.rolle==='tippgeber')?.provisionsquote).toBeNull());
 it('Rechnungsdetail zeigt nur eigene Provision, keine Tippgeber',async()=>expect(sum(await query(U,'get_umsatz_rechnungen'),'provision_angelegt')).toBe(10));
 it('ungültiger Zeitraum wird abgewiesen',async()=>{await expect(query(A,'get_umsatz_uebersicht','2026-12-31','2026-01-01')).rejects.toThrow('Ungültiger Zeitraum');});
 it.each(['source_uuid','invoice_id','hfx_invoice_id'])('historische UUID-Zahlungsreferenz löst auf: %s',async kind=>{
   const source=kind==='source_uuid'?`${id(21)}:payment`:'historical';
   const metadata=kind==='source_uuid'?'{}':JSON.stringify({[kind]:id(21)});
   await db.query(`insert into fibu_events(id,event_type,source_reference_id,metadata,occurred_at,amount_gross) values($1,'payment_received_reference',$2,$3,'2026-06-01',1)`,[id(101),source,metadata]);
   expect(sum(await query(U,'get_umsatz_uebersicht','2026-06-01','2026-06-30'),'vereinnahmt_brutto')).toBe(1);
   await db.exec(`delete from fibu_events where id='${id(101)}'`);
 });
 it('widersprüchliche Referenzen werden nicht willkürlich einer Person zugeschrieben',async()=>{
   await db.exec(`insert into fibu_events(id,event_type,source_reference_id,metadata,occurred_at,amount_gross) values('${id(101)}','payment_received_reference','in_1','{"invoice_id":"${id(23)}"}','2026-06-01',3)`);
   expect(sum(await query(U,'get_umsatz_uebersicht','2026-06-01','2026-06-30'),'vereinnahmt_brutto')).toBe(0);
   expect((await query(A,'get_umsatz_rechnungen')).find(r=>r.rechnungsnr==='in_1'&&r.typ==='Zahlung')?.brutto).toBe('3');
   await db.exec(`delete from fibu_events where id='${id(101)}'`);
 });
 it('Erstellerzugriff auf eigene Verträge erweitert nicht Provisionszugriff',async()=>{
   await db.exec(`update contracts set created_by='${U}' where id='${id(13)}'`);
   const r=await query(U);expect(sum(r,'umsatz_netto')).toBe(390);expect(sum(r,'prov_angelegt')).toBe(10);
   await db.exec(`update contracts set created_by='${OTHER}' where id='${id(13)}'`);
 });
 it('keine Schreibungen beim Lesen beider RPCs',async()=>{
   const counts=()=>db.query(`select (select count(*) from contracts) c,(select count(*) from invoices) i,(select count(*) from fibu_events) f,(select count(*) from commission_payouts) p`);
   const before=(await counts()).rows;await query(A);await query(A,'get_umsatz_rechnungen');expect((await counts()).rows).toEqual(before);
 });
 it('authenticated führt RPC ohne direkte Tabellenrechte aus',async()=>{
   await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[A]);await db.exec('SET ROLE authenticated');
   try {const r=await db.query<{net:string}>(`select sum(umsatz_netto) net from get_umsatz_uebersicht('2026-01-01','2026-12-31')`);expect(r.rows[0]?.net).toBe('595');}
   finally {await db.exec('RESET ROLE');}
 });
 it('EXECUTE ausschließlich authenticated, kein anon/service_role/PUBLIC',async()=>{const r=await db.query<{ok:boolean}>(`select bool_and(has_function_privilege('authenticated',oid,'EXECUTE') and not has_function_privilege('anon',oid,'EXECUTE') and not has_function_privilege('service_role',oid,'EXECUTE') and prosecdef and provolatile='s') ok from pg_proc where proname in ('get_umsatz_uebersicht','get_umsatz_rechnungen')`);expect(r.rows[0]?.ok).toBe(true);});
 it.each(['entwurf','eingegangen','gezeichnet','wartend_auf_mandat','abgelehnt','storniert'])('schließt Vorstufe/abgelehnt/storniert aus: %s',async status=>{await db.exec(`update contracts set status='${status}' where id='${id(11)}'`);expect(sum(await query(U,'get_umsatz_uebersicht','2026-02-01','2026-02-28'),'vertraege_aktiv')).toBe(0);await db.exec(`update contracts set status='aktiv' where id='${id(11)}'`);});
});
