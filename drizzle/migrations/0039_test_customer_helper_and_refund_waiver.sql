-- [REVIEW REQUIRED] Auftrag #34, Schritt A:
-- 1. Zentrale Testkunden-Erkennung public.is_test_customer(text)
-- 2. Umstellung _umsatz_uebersicht_core / _umsatz_rechnungen_core auf public.is_test_customer
-- 3. Erstattungsverzicht: Spalten invoices.refund_waived_at / refund_waived_reason,
--    Hilfsfunktion public.invoice_refund_open(uuid), Erweiterung guard_invoice_update,
--    Admin-RPC public.waive_invoice_refund(uuid, text)
--
-- ROLLBACK (bei Bedarf als neue Migration ausführen):
-- - guard_invoice_update() auf Fassung aus 0028_correct_refund_date_rpc_and_guard.sql zurücksetzen
-- - _umsatz_uebersicht_core() und _umsatz_rechnungen_core() auf Fassung aus
--   0038_umsatz_report_system_rpcs_and_dispatches.sql zurücksetzen (REVOKE ALL beibehalten)
-- - DROP FUNCTION IF EXISTS public.waive_invoice_refund(uuid, text);
-- - DROP FUNCTION IF EXISTS public.invoice_refund_open(uuid);
-- - DROP FUNCTION IF EXISTS public.is_test_customer(text);
-- - Spalten invoices.refund_waived_at / refund_waived_reason als DEPRECATED kommentieren
--   (oder nach Freigabe entfernen, sofern ungenutzt).

-- 1. Zentrale Testkunden-Erkennung
CREATE OR REPLACE FUNCTION public.is_test_customer(p_customer_number text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $function$
  SELECT CASE
    WHEN p_customer_number IS NULL THEN false
    ELSE (
      upper(btrim(p_customer_number)) LIKE 'HFX-I01070%'
      OR upper(btrim(p_customer_number)) LIKE 'TEST-HARNESS%'
      OR upper(btrim(p_customer_number)) = 'HFX-001114'
      OR upper(btrim(p_customer_number)) LIKE 'HFX-001114-%'
      OR upper(btrim(p_customer_number)) = 'HFX-I01123'
      OR upper(btrim(p_customer_number)) LIKE 'HFX-I01123-%'
    )
  END;
$function$;

REVOKE ALL ON FUNCTION public.is_test_customer(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_test_customer(text) TO authenticated, service_role;

-- 2. _umsatz_uebersicht_core und _umsatz_rechnungen_core auf public.is_test_customer umstellen
CREATE OR REPLACE FUNCTION public._umsatz_uebersicht_core(
  p_from date,
  p_to date,
  p_sales_partner_ids uuid[],
  p_product text,
  p_customer text,
  p_actor_uid uuid,
  p_all_access boolean,
  p_regional boolean,
  p_own boolean
)
RETURNS TABLE (
  sales_partner_id uuid, ad_name text, rolle text, regional_lead_id uuid, regional_lead_name text, monat text,
  umsatz_netto numeric, umsatz_brutto numeric, davon_grundgebuehr_netto numeric, davon_nutzung_netto numeric,
  davon_sonstige_netto numeric, storno_netto numeric, vereinnahmt_brutto numeric, erstattet_brutto numeric,
  offen_brutto numeric, vertraege_aktiv bigint, vertraege_neu bigint, vertraege_gekuendigt bigint,
  anz_rechnungen bigint, prov_angelegt numeric, prov_ausstehend numeric, prov_freigegeben numeric,
  prov_ausgezahlt numeric, provisionsquote numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $function$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Ungültiger Zeitraum' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY

  WITH actor AS (
    SELECT p_actor_uid uid,
      p_all_access all_access,
      p_regional regional,
      p_own own
  ), bounds AS (
    SELECT p_from::timestamp AT TIME ZONE 'Europe/Berlin' lo,
      (p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin' hi
  ), clean_contracts AS MATERIALIZED (
    SELECT c.* FROM public.contracts c
    WHERE NOT public.is_test_customer(c.hfx_customer_number)
      AND (p_product IS NULL OR c.product_name = p_product)
      AND (p_customer IS NULL OR coalesce(c.hfx_customer_number,'') ILIKE '%'||p_customer||'%'
        OR coalesce(c.customer_name,'') ILIKE '%'||p_customer||'%')
  ), scoped_contracts AS MATERIALIZED (
    SELECT c.* FROM clean_contracts c CROSS JOIN actor a
    WHERE (a.all_access OR (c.sales_partner_id IS NOT NULL AND
      ((a.regional AND (c.sales_partner_id=a.uid OR c.created_by=a.uid OR public.is_in_regional_lead_team(a.uid,c.sales_partner_id)))
       OR (a.own AND (c.sales_partner_id=a.uid OR c.created_by=a.uid)))))
      AND (p_sales_partner_ids IS NULL OR c.sales_partner_id=ANY(p_sales_partner_ids))
  ), clean_invoices AS MATERIALIZED (
    SELECT i.*, c.sales_partner_id, c.product_name contract_product
    FROM public.invoices i LEFT JOIN clean_contracts c ON c.id=i.contract_id CROSS JOIN actor a
    WHERE NOT public.is_test_customer(i.customer_number)
      AND (c.id IS NOT NULL OR (i.contract_id IS NULL AND a.all_access AND p_product IS NULL
        AND (p_customer IS NULL OR coalesce(i.customer_number,'') ILIKE '%'||p_customer||'%'
          OR coalesce(i.customer_name,'') ILIKE '%'||p_customer||'%')))
  ), scoped_invoices AS MATERIALIZED (
    SELECT i.* FROM clean_invoices i CROSS JOIN actor a
    WHERE (EXISTS(SELECT 1 FROM scoped_contracts c WHERE c.id=i.contract_id)
      OR (i.contract_id IS NULL AND a.all_access AND (p_sales_partner_ids IS NULL)))
  ), payment_matches AS MATERIALIZED (
    SELECT f.*, m.invoice_id FROM public.fibu_events f
    LEFT JOIN LATERAL (
      SELECT CASE WHEN count(*)=1 THEN (array_agg(i.id))[1] END invoice_id
      FROM public.invoices i WHERE i.document_type='rechnung' AND (
        (i.stripe_invoice_id IS NOT NULL AND (i.stripe_invoice_id=f.source_reference_id OR i.stripe_invoice_id=f.metadata->>'stripe_invoice_id'))
        OR i.id::text=split_part(f.source_reference_id,':',1)
        OR i.id::text=f.metadata->>'invoice_id'
        OR i.id::text=f.metadata->>'hfx_invoice_id'
        OR i.invoice_number=f.source_reference_id
        OR i.invoice_number=f.metadata->>'hfx_invoice_number'
        OR i.invoice_number=f.metadata->>'invoice_number'
      )
    ) m ON true WHERE f.event_type='payment_received_reference'
  ), scoped_payments AS MATERIALIZED (
    SELECT f.*, i.sales_partner_id FROM payment_matches f
    LEFT JOIN scoped_invoices i ON i.id=f.invoice_id CROSS JOIN actor a
    WHERE i.id IS NOT NULL OR (f.invoice_id IS NULL AND a.all_access
      AND (p_sales_partner_ids IS NULL) AND p_product IS NULL AND p_customer IS NULL
      AND NOT public.is_test_customer(coalesce(f.metadata->>'hfx_customer_number', f.metadata->>'customer_number'))
      AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id=f.contract_id
        AND public.is_test_customer(c.hfx_customer_number)))
  ), scoped_commissions AS MATERIALIZED (
    SELECT cp.* FROM public.commission_payouts cp
    LEFT JOIN clean_contracts c ON c.id=cp.contract_id CROSS JOIN actor a
    WHERE (c.id IS NOT NULL OR (cp.contract_id IS NULL AND p_product IS NULL AND p_customer IS NULL))
      AND (a.all_access OR (coalesce(cp.commission_role,'ad') NOT IN ('tippgeber','tipster') AND
        ((a.regional AND (cp.sales_partner_id=a.uid OR public.is_in_regional_lead_team(a.uid,cp.sales_partner_id)))
          OR (a.own AND cp.sales_partner_id=a.uid))))
      AND (p_sales_partner_ids IS NULL OR cp.sales_partner_id=ANY(p_sales_partner_ids))
  ), months AS (
    SELECT d::date month_start, (d+interval '1 month'-interval '1 day')::date month_end,
      to_char(d,'YYYY-MM') month_key FROM generate_series(date_trunc('month',p_from::timestamp),
        date_trunc('month',p_to::timestamp),interval '1 month') d
  ), revenue AS (
    SELECT f.*,c.sales_partner_id FROM public.fibu_events f
    LEFT JOIN scoped_contracts c ON c.id=f.contract_id CROSS JOIN actor a CROSS JOIN bounds b
    WHERE f.event_type IN ('invoice_base_fee_created','invoice_usage_created','invoice_created')
      AND f.occurred_at>=b.lo AND f.occurred_at<b.hi
      AND (c.id IS NOT NULL OR (f.contract_id IS NULL AND a.all_access AND p_sales_partner_ids IS NULL
        AND p_product IS NULL AND p_customer IS NULL))
      AND NOT public.is_test_customer(coalesce(f.metadata->>'hfx_customer_number', f.metadata->>'customer_number'))
  ), metrics AS (
    SELECT r.sales_partner_id person, NULL::text special_role,
      to_char(r.occurred_at AT TIME ZONE 'Europe/Berlin','YYYY-MM') month_key,
      sum(coalesce(r.amount_net,0)) net, sum(coalesce(r.amount_gross,0)) gross,
      sum(coalesce(r.amount_net,0)) FILTER(WHERE r.event_type='invoice_base_fee_created') base,
      sum(coalesce(r.amount_net,0)) FILTER(WHERE r.event_type='invoice_usage_created') usage,
      sum(coalesce(r.amount_net,0)) FILTER(WHERE r.event_type='invoice_created') other,
      sum(coalesce(r.amount_net,0)) FILTER(WHERE r.correction_of_event_id IS NOT NULL) storno,
      0::numeric received,0::numeric refund,0::numeric outstanding,
      0::bigint active,0::bigint new_contract,0::bigint cancelled,0::bigint invoices_count,
      0::numeric commission,0::numeric pending,0::numeric approved,0::numeric paid
    FROM revenue r GROUP BY r.sales_partner_id,to_char(r.occurred_at AT TIME ZONE 'Europe/Berlin','YYYY-MM')
    UNION ALL
    SELECT f.sales_partner_id,NULL,to_char(f.occurred_at AT TIME ZONE 'Europe/Berlin','YYYY-MM'),
      0,0,0,0,0,0,sum(coalesce(f.amount_gross,0)),0,0,0,0,0,0,0,0,0,0
    FROM scoped_payments f CROSS JOIN bounds b WHERE f.occurred_at>=b.lo AND f.occurred_at<b.hi
    GROUP BY f.sales_partner_id,to_char(f.occurred_at AT TIME ZONE 'Europe/Berlin','YYYY-MM')
    UNION ALL
    SELECT i.sales_partner_id,NULL,to_char(i.refunded_at AT TIME ZONE 'Europe/Berlin','YYYY-MM'),
      0,0,0,0,0,0,-sum(i.gross_amount),sum(i.gross_amount),0,0,0,0,0,0,0,0,0
    FROM scoped_invoices i CROSS JOIN bounds b WHERE i.document_type='rechnung'
      AND i.refunded_at>=b.lo AND i.refunded_at<b.hi
    GROUP BY i.sales_partner_id,to_char(i.refunded_at AT TIME ZONE 'Europe/Berlin','YYYY-MM')
    UNION ALL
    SELECT i.sales_partner_id,NULL,to_char(i.invoice_date,'YYYY-MM'),0,0,0,0,0,0,0,0,
      coalesce(sum(i.gross_amount) FILTER(WHERE i.document_type='rechnung' AND i.status IN ('versendet','zahlung_fehlgeschlagen')),0),
      0,0,0,count(*) FILTER(WHERE i.document_type='rechnung'),0,0,0,0
    FROM scoped_invoices i WHERE i.invoice_date>=p_from AND i.invoice_date<=p_to
    GROUP BY i.sales_partner_id,to_char(i.invoice_date,'YYYY-MM')
    UNION ALL
    SELECT c.sales_partner_id,NULL,m.month_key,0,0,0,0,0,0,0,0,0,
      count(*) FILTER(WHERE c.start_date<=m.month_end AND (c.effective_end_date IS NULL OR c.effective_end_date>m.month_end)
        AND c.status NOT IN ('entwurf','eingegangen','gezeichnet','wartend_auf_mandat','abgelehnt','storniert')),
      count(*) FILTER(WHERE (c.created_at AT TIME ZONE 'Europe/Berlin')::date BETWEEN greatest(p_from,m.month_start) AND least(p_to,m.month_end)),
      count(*) FILTER(WHERE c.cancellation_date BETWEEN greatest(p_from,m.month_start) AND least(p_to,m.month_end)),0,0,0,0,0
    FROM scoped_contracts c CROSS JOIN months m GROUP BY c.sales_partner_id,m.month_key
    UNION ALL
    SELECT cp.sales_partner_id,CASE WHEN cp.commission_role IN ('tippgeber','tipster') THEN 'tippgeber'
      WHEN cp.commission_role IN ('partner','sales_partner') THEN 'sales_partner' END,
      cp.period_month,0,0,0,0,0,0,0,0,0,0,0,0,0,sum(cp.commission_amount),
      coalesce(sum(cp.commission_amount) FILTER(WHERE cp.status='pending'),0),
      coalesce(sum(cp.commission_amount) FILTER(WHERE cp.status='approved'),0),
      coalesce(sum(cp.commission_amount) FILTER(WHERE cp.status='paid'),0)
    FROM scoped_commissions cp WHERE cp.period_month BETWEEN to_char(p_from,'YYYY-MM') AND to_char(p_to,'YYYY-MM')
    GROUP BY cp.sales_partner_id,cp.period_month,CASE WHEN cp.commission_role IN ('tippgeber','tipster') THEN 'tippgeber'
      WHEN cp.commission_role IN ('partner','sales_partner') THEN 'sales_partner' END
  ), totals AS (
    SELECT t.person,t.special_role,t.month_key,sum(t.net) net,sum(t.gross) gross,sum(coalesce(t.base,0)) base,
      sum(coalesce(t.usage,0)) usage,sum(coalesce(t.other,0)) other,sum(coalesce(t.storno,0)) storno,
      sum(t.received) received,sum(t.refund) refund,sum(t.outstanding) outstanding,
      sum(t.active)::bigint active,sum(t.new_contract)::bigint new_contract,sum(t.cancelled)::bigint cancelled,
      sum(t.invoices_count)::bigint invoices_count,sum(t.commission) commission,sum(t.pending) pending,
      sum(t.approved) approved,sum(t.paid) paid FROM metrics t GROUP BY t.person,t.special_role,t.month_key
  )
  SELECT t.person,CASE WHEN t.person IS NULL THEN 'ohne Zuordnung' ELSE coalesce(p.full_name,
    (SELECT c.sales_partner_name FROM scoped_contracts c WHERE c.sales_partner_id=t.person AND c.sales_partner_name IS NOT NULL LIMIT 1),
    (SELECT cp.sales_partner_name FROM scoped_commissions cp WHERE cp.sales_partner_id=t.person LIMIT 1),'Unbekannt') END,
    coalesce(t.special_role,ur.role::text,'user'),team.regional_lead_id,rp.full_name,t.month_key,
    t.net,t.gross,t.base,t.usage,t.other,t.storno,t.received,t.refund,t.outstanding,
    t.active,t.new_contract,t.cancelled,t.invoices_count,t.commission,t.pending,t.approved,t.paid,
    t.commission/nullif(t.net,0)
  FROM totals t LEFT JOIN public.profiles p ON p.user_id=t.person
  LEFT JOIN LATERAL (SELECT r.role FROM public.user_roles r WHERE r.user_id=t.person AND r.is_active
    ORDER BY CASE r.role WHEN 'regional_lead' THEN 1 WHEN 'user' THEN 2 WHEN 'sales_lead' THEN 3
      WHEN 'admin' THEN 4 ELSE 5 END,r.role::text LIMIT 1) ur ON true
  LEFT JOIN LATERAL (SELECT u.regional_lead_id FROM public.user_regional_assignments u CROSS JOIN actor a
    WHERE u.user_id=t.person AND (a.all_access OR (a.regional AND u.regional_lead_id=a.uid) OR a.own)
    ORDER BY u.regional_lead_id LIMIT 1) team ON true
  LEFT JOIN public.profiles rp ON rp.user_id=team.regional_lead_id
  ORDER BY t.month_key,p.full_name,t.special_role;
END;
$function$;
REVOKE ALL ON FUNCTION public._umsatz_uebersicht_core(date,date,uuid[],text,text,uuid,boolean,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._umsatz_rechnungen_core(
  p_from date,
  p_to date,
  p_sales_partner_id uuid,
  p_product text,
  p_customer text,
  p_actor_uid uuid,
  p_all_access boolean,
  p_regional boolean,
  p_own boolean
)
RETURNS TABLE(
  invoice_id uuid,rechnungsnr text,datum date,kundennr text,kunde text,produkt text,
  sales_partner_id uuid,ad_name text,typ text,status text,grundgebuehr_netto numeric,nutzung_netto numeric,
  netto numeric,brutto numeric,bezahlt_am timestamptz,erstattet_am timestamptz,provision_angelegt numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $function$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Ungültiger Zeitraum' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY

  WITH actor AS (
    SELECT p_actor_uid uid,
      p_all_access all_access,
      p_regional regional,
      p_own own
  ), bounds AS (
    SELECT p_from::timestamp AT TIME ZONE 'Europe/Berlin' lo,
      (p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin' hi
  ), clean_contracts AS MATERIALIZED (
    SELECT c.* FROM public.contracts c
    WHERE NOT public.is_test_customer(c.hfx_customer_number)
      AND (p_product IS NULL OR c.product_name = p_product)
      AND (p_customer IS NULL OR coalesce(c.hfx_customer_number,'') ILIKE '%'||p_customer||'%'
        OR coalesce(c.customer_name,'') ILIKE '%'||p_customer||'%')
  ), scoped_contracts AS MATERIALIZED (
    SELECT c.* FROM clean_contracts c CROSS JOIN actor a
    WHERE (a.all_access OR (c.sales_partner_id IS NOT NULL AND
      ((a.regional AND (c.sales_partner_id=a.uid OR c.created_by=a.uid OR public.is_in_regional_lead_team(a.uid,c.sales_partner_id)))
       OR (a.own AND (c.sales_partner_id=a.uid OR c.created_by=a.uid)))))
      AND (p_sales_partner_id IS NULL OR c.sales_partner_id=p_sales_partner_id)
  ), clean_invoices AS MATERIALIZED (
    SELECT i.*, c.sales_partner_id, c.product_name contract_product
    FROM public.invoices i LEFT JOIN clean_contracts c ON c.id=i.contract_id CROSS JOIN actor a
    WHERE NOT public.is_test_customer(i.customer_number)
      AND (c.id IS NOT NULL OR (i.contract_id IS NULL AND a.all_access AND p_product IS NULL
        AND (p_customer IS NULL OR coalesce(i.customer_number,'') ILIKE '%'||p_customer||'%'
          OR coalesce(i.customer_name,'') ILIKE '%'||p_customer||'%')))
  ), scoped_invoices AS MATERIALIZED (
    SELECT i.* FROM clean_invoices i CROSS JOIN actor a
    WHERE (EXISTS(SELECT 1 FROM scoped_contracts c WHERE c.id=i.contract_id)
      OR (i.contract_id IS NULL AND a.all_access AND (p_sales_partner_id IS NULL)))
  ), payment_matches AS MATERIALIZED (
    SELECT f.*, m.invoice_id FROM public.fibu_events f
    LEFT JOIN LATERAL (
      SELECT CASE WHEN count(*)=1 THEN (array_agg(i.id))[1] END invoice_id
      FROM public.invoices i WHERE i.document_type='rechnung' AND (
        (i.stripe_invoice_id IS NOT NULL AND (i.stripe_invoice_id=f.source_reference_id OR i.stripe_invoice_id=f.metadata->>'stripe_invoice_id'))
        OR i.id::text=split_part(f.source_reference_id,':',1)
        OR i.id::text=f.metadata->>'invoice_id'
        OR i.id::text=f.metadata->>'hfx_invoice_id'
        OR i.invoice_number=f.source_reference_id
        OR i.invoice_number=f.metadata->>'hfx_invoice_number'
        OR i.invoice_number=f.metadata->>'invoice_number'
      )
    ) m ON true WHERE f.event_type='payment_received_reference'
  ), scoped_payments AS MATERIALIZED (
    SELECT f.*, i.sales_partner_id FROM payment_matches f
    LEFT JOIN scoped_invoices i ON i.id=f.invoice_id CROSS JOIN actor a
    WHERE i.id IS NOT NULL OR (f.invoice_id IS NULL AND a.all_access
      AND (p_sales_partner_id IS NULL) AND p_product IS NULL AND p_customer IS NULL
      AND NOT public.is_test_customer(coalesce(f.metadata->>'hfx_customer_number', f.metadata->>'customer_number'))
      AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id=f.contract_id
        AND public.is_test_customer(c.hfx_customer_number)))
  ), scoped_commissions AS MATERIALIZED (
    SELECT cp.* FROM public.commission_payouts cp
    LEFT JOIN clean_contracts c ON c.id=cp.contract_id CROSS JOIN actor a
    WHERE (c.id IS NOT NULL OR (cp.contract_id IS NULL AND p_product IS NULL AND p_customer IS NULL))
      AND (a.all_access OR (coalesce(cp.commission_role,'ad') NOT IN ('tippgeber','tipster') AND
        ((a.regional AND (cp.sales_partner_id=a.uid OR public.is_in_regional_lead_team(a.uid,cp.sales_partner_id)))
          OR (a.own AND cp.sales_partner_id=a.uid))))
      AND (p_sales_partner_id IS NULL OR cp.sales_partner_id=p_sales_partner_id)
  )

  SELECT i.id,i.invoice_number,i.invoice_date,i.customer_number,i.customer_name,i.contract_product,
    i.sales_partner_id,CASE WHEN i.sales_partner_id IS NULL THEN 'ohne Zuordnung' ELSE coalesce(p.full_name,'Unbekannt') END,
    CASE WHEN i.document_type='stornorechnung' THEN 'Storno' ELSE 'Rechnung' END,i.status,
    coalesce(r.base,0),coalesce(r.usage,0),i.net_amount,i.gross_amount,pay.paid_at,i.refunded_at,coalesce(cp.amount,0)
  FROM scoped_invoices i LEFT JOIN public.profiles p ON p.user_id=i.sales_partner_id
  LEFT JOIN LATERAL (
    SELECT sum(f.amount_net) FILTER(WHERE f.event_type='invoice_base_fee_created') base,
      sum(f.amount_net) FILTER(WHERE f.event_type='invoice_usage_created') usage
    FROM public.fibu_events f WHERE f.event_type IN ('invoice_base_fee_created','invoice_usage_created')
      AND (split_part(f.source_reference_id,':',1)=i.id::text
        OR coalesce(f.metadata->>'storno_invoice_id',f.metadata->>'invoice_id')=i.id::text)
  ) r ON true
  LEFT JOIN LATERAL (SELECT min(f.occurred_at) paid_at FROM scoped_payments f WHERE f.invoice_id=i.id) pay ON true
  LEFT JOIN LATERAL (SELECT sum(c.commission_amount) amount FROM scoped_commissions c WHERE c.invoice_id=i.id) cp ON true
  WHERE i.invoice_date>=p_from AND i.invoice_date<=p_to
  UNION ALL
  SELECT NULL::uuid,coalesce(f.source_reference_id,f.id::text),(f.occurred_at AT TIME ZONE 'Europe/Berlin')::date,
    NULL::text,'ohne Zuordnung',NULL::text,NULL::uuid,'ohne Zuordnung','Zahlung','ohne Zuordnung',
    0::numeric,0::numeric,coalesce(f.amount_net,0),coalesce(f.amount_gross,0),f.occurred_at,NULL::timestamptz,0::numeric
  FROM scoped_payments f CROSS JOIN bounds b WHERE f.invoice_id IS NULL AND f.occurred_at>=b.lo AND f.occurred_at<b.hi
  ORDER BY 3,2;
END;
$function$;
REVOKE ALL ON FUNCTION public._umsatz_rechnungen_core(date,date,uuid,text,text,uuid,boolean,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Verzicht auf Erstattung: Spalten, Hilfsfunktion, Guard-Erweiterung und Admin-RPC
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS refund_waived_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS refund_waived_reason text NULL;

CREATE OR REPLACE FUNCTION public.invoice_refund_open(p_invoice_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.invoices i
    WHERE i.id = p_invoice_id
      AND i.status = 'storniert'
      AND COALESCE(i.document_type, '') <> 'stornorechnung'
      AND i.refunded_at IS NULL
      AND i.refund_waived_at IS NULL
      AND (
        EXISTS (
          SELECT 1
          FROM public.invoice_status_log l
          WHERE l.invoice_id = i.id
            AND (l.old_status = 'bezahlt' OR l.new_status = 'bezahlt')
        )
        OR EXISTS (
          SELECT 1
          FROM public.fibu_events fe
          WHERE fe.event_type = 'payment_received_reference'
            AND (
              (NULLIF(fe.source_reference_id, '') IS NOT NULL AND i.stripe_invoice_id = fe.source_reference_id)
              OR (NULLIF(fe.metadata->>'hfx_invoice_number', '') IS NOT NULL AND i.invoice_number = fe.metadata->>'hfx_invoice_number')
            )
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.invoice_refund_open(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.invoice_refund_open(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_invoice_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_allow_storno_c2 boolean := (COALESCE(current_setting('app.allow_storno_c2', true), '') = 'true');
  v_allow_refund_date_correction boolean := (COALESCE(current_setting('app.allow_refund_date_correction', true), '') = 'true');
  v_allow_refund_waiver boolean := (COALESCE(current_setting('app.allow_refund_waiver', true), '') = 'true');
  v_allowed boolean := false;
  v_uid uuid;
  v_actor_label text;
  v_source text;
  v_note text;
  v_refund_newly_set boolean := false;
  v_waiver_newly_set boolean := false;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Rechnungs-ID ist unveränderbar.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
    RAISE EXCEPTION 'Rechnungsnummer (%) ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.invoice_date IS DISTINCT FROM OLD.invoice_date THEN
    RAISE EXCEPTION 'Rechnungsdatum von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
    RAISE EXCEPTION 'Fälligkeitsdatum von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.customer_name IS DISTINCT FROM OLD.customer_name THEN
    RAISE EXCEPTION 'Kundenname von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.customer_number IS DISTINCT FROM OLD.customer_number THEN
    RAISE EXCEPTION 'Kundennummer von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.adresse IS DISTINCT FROM OLD.adresse
     OR NEW.plz IS DISTINCT FROM OLD.plz
     OR NEW.ort IS DISTINCT FROM OLD.ort THEN
    RAISE EXCEPTION 'Rechnungsadresse von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.positions IS DISTINCT FROM OLD.positions THEN
    RAISE EXCEPTION 'Rechnungspositionen von % sind unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.net_amount IS DISTINCT FROM OLD.net_amount
     OR NEW.tax_rate IS DISTINCT FROM OLD.tax_rate
     OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
     OR NEW.gross_amount IS DISTINCT FROM OLD.gross_amount THEN
    RAISE EXCEPTION 'Rechnungsbeträge von % sind unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.billing_period_month IS DISTINCT FROM OLD.billing_period_month THEN
    RAISE EXCEPTION 'Abrechnungsmonat von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN
    RAISE EXCEPTION 'Vertragszuordnung von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.revenue_id IS DISTINCT FROM OLD.revenue_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Metadaten zur Anlage von % sind unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.document_type IS DISTINCT FROM OLD.document_type THEN
    RAISE EXCEPTION 'Belegtyp von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.cancels_invoice_id IS DISTINCT FROM OLD.cancels_invoice_id THEN
    RAISE EXCEPTION 'Bezug auf die Originalrechnung von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.storno_reason IS DISTINCT FROM OLD.storno_reason THEN
    RAISE EXCEPTION 'Stornogrund von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.refund_waived_at IS NOT NULL
     AND NEW.refund_waived_at IS DISTINCT FROM OLD.refund_waived_at THEN
    RAISE EXCEPTION 'Erstattungsverzicht von % wurde bereits gesetzt und ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.refund_waived_reason IS NOT NULL
     AND NEW.refund_waived_reason IS DISTINCT FROM OLD.refund_waived_reason THEN
    RAISE EXCEPTION 'Begründung zum Erstattungsverzicht von % wurde bereits gesetzt und ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  v_waiver_newly_set := (
    (OLD.refund_waived_at IS NULL AND NEW.refund_waived_at IS NOT NULL)
    OR (OLD.refund_waived_reason IS NULL AND NEW.refund_waived_reason IS NOT NULL)
  );

  IF v_waiver_newly_set THEN
    IF NOT v_allow_refund_waiver THEN
      RAISE EXCEPTION 'Ein Erstattungsverzicht für % darf nur über die dafür vorgesehene Funktion gesetzt werden.', OLD.invoice_number USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.refund_waived_at IS NULL
       OR NULLIF(btrim(COALESCE(NEW.refund_waived_reason, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Erstattungsverzicht für % erfordert Zeitpunkt und eine nicht-leere Begründung.', OLD.invoice_number USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.refunded_at IS NOT NULL
       OR NEW.refunded_at IS NOT NULL
       OR OLD.refund_reference IS NOT NULL
       OR NEW.refund_reference IS NOT NULL THEN
      RAISE EXCEPTION 'Erstattungsverzicht für % ist nicht möglich, da bereits eine Erstattung hinterlegt ist.', OLD.invoice_number USING ERRCODE = 'check_violation';
    END IF;
    IF NOT public.invoice_refund_open(OLD.id) THEN
      RAISE EXCEPTION 'Für Rechnung % besteht keine offene Erstattung.', OLD.invoice_number USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (OLD.refund_waived_at IS NOT NULL OR NEW.refund_waived_at IS NOT NULL)
     AND (
       NEW.refunded_at IS DISTINCT FROM OLD.refunded_at
       OR NEW.refund_reference IS DISTINCT FROM OLD.refund_reference
     ) THEN
    RAISE EXCEPTION 'Erstattung für % kann nicht vermerkt werden, da bereits ein Verzicht auf Erstattung hinterlegt ist.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.refunded_at IS NOT NULL
     AND NEW.refunded_at IS DISTINCT FROM OLD.refunded_at
     AND NOT v_allow_refund_date_correction THEN
    RAISE EXCEPTION 'Erstattungsdatum von % wurde bereits gesetzt und ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.refund_reference IS NOT NULL AND NEW.refund_reference IS DISTINCT FROM OLD.refund_reference THEN
    RAISE EXCEPTION 'Erstattungsreferenz von % wurde bereits gesetzt und ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  v_refund_newly_set := (
    (OLD.refunded_at IS NULL AND NEW.refunded_at IS NOT NULL)
    OR (OLD.refund_reference IS NULL AND NEW.refund_reference IS NOT NULL)
  );

  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(full_name), ''), NULLIF(btrim(email), ''), v_uid::text)
      INTO v_actor_label
    FROM public.profiles
    WHERE user_id = v_uid
    LIMIT 1;
    v_actor_label := COALESCE(v_actor_label, v_uid::text);
    v_source := COALESCE(NULLIF(current_setting('app.invoice_status_source', true), ''), 'user');
  ELSE
    v_actor_label := 'System';
    v_source := COALESCE(NULLIF(current_setting('app.invoice_status_source', true), ''), 'system');
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF v_refund_newly_set THEN
      INSERT INTO public.invoice_status_log (
        invoice_id,
        old_status,
        new_status,
        changed_at,
        changed_by,
        changed_by_label,
        source,
        note
      ) VALUES (
        OLD.id,
        OLD.status,
        NEW.status,
        clock_timestamp(),
        v_uid,
        v_actor_label,
        v_source,
        'Erstattung vermerkt: ' || COALESCE(NULLIF(btrim(NEW.refund_reference), ''), '–')
      );
    END IF;
    IF v_waiver_newly_set THEN
      INSERT INTO public.invoice_status_log (
        invoice_id,
        old_status,
        new_status,
        changed_at,
        changed_by,
        changed_by_label,
        source,
        note
      ) VALUES (
        OLD.id,
        OLD.status,
        NEW.status,
        clock_timestamp(),
        v_uid,
        v_actor_label,
        v_source,
        'Verzicht auf Erstattung vermerkt: ' || btrim(NEW.refund_waived_reason)
      );
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.document_type = 'stornorechnung' AND NEW.status = 'storniert' THEN
    RAISE EXCEPTION 'Stornobeleg % kann nicht storniert werden.', OLD.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'entwurf' AND NEW.status IN ('versendet', 'ohne_versand', 'zahlung_fehlgeschlagen', 'bezahlt') THEN
    v_allowed := true;
  ELSIF OLD.status = 'versendet' AND NEW.status IN ('bezahlt', 'zahlung_fehlgeschlagen') THEN
    v_allowed := true;
  ELSIF OLD.status = 'zahlung_fehlgeschlagen' AND NEW.status = 'bezahlt' THEN
    v_allowed := true;
  ELSIF v_allow_storno_c2
        AND OLD.document_type = 'rechnung'
        AND OLD.status IN ('versendet', 'bezahlt', 'zahlung_fehlgeschlagen', 'ohne_versand')
        AND NEW.status = 'storniert' THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Unzulässiger Rechnungs-Statuswechsel für %: % -> %', OLD.invoice_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  v_note := NULLIF(current_setting('app.invoice_status_note', true), '');

  INSERT INTO public.invoice_status_log (
    invoice_id,
    old_status,
    new_status,
    changed_at,
    changed_by,
    changed_by_label,
    source,
    note
  ) VALUES (
    OLD.id,
    OLD.status,
    NEW.status,
    clock_timestamp(),
    v_uid,
    v_actor_label,
    v_source,
    v_note
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.waive_invoice_refund(
  p_invoice_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_reason text;
  v_inv public.invoices%ROWTYPE;
  v_waived_at timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Nur Administratoren dürfen einen Erstattungsverzicht vermerken.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'Eine Begründung für den Verzicht auf Erstattung ist erforderlich.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_inv
  FROM public.invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rechnung nicht gefunden.'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_inv.refund_waived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Für Rechnung % wurde bereits ein Verzicht auf Erstattung vermerkt.', v_inv.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_inv.refunded_at IS NOT NULL OR v_inv.refund_reference IS NOT NULL THEN
    RAISE EXCEPTION 'Für Rechnung % ist bereits eine Erstattung hinterlegt; ein Verzicht ist nicht möglich.', v_inv.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT public.invoice_refund_open(v_inv.id) THEN
    RAISE EXCEPTION 'Für Rechnung % besteht keine offene Erstattung.', v_inv.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  v_waived_at := now();

  PERFORM set_config('app.allow_refund_waiver', 'true', true);
  PERFORM set_config('app.invoice_status_source', 'waive_invoice_refund', true);

  UPDATE public.invoices
  SET refund_waived_at = v_waived_at,
      refund_waived_reason = v_clean_reason
  WHERE id = v_inv.id;

  PERFORM set_config('app.allow_refund_waiver', 'false', true);
  PERFORM set_config('app.invoice_status_source', '', true);

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'refund_waived_at', v_waived_at,
    'refund_waived_reason', v_clean_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.waive_invoice_refund(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.waive_invoice_refund(uuid, text) TO authenticated;