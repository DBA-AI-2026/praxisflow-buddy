-- Auftrag D, Schritt 1: two read-only, role-scoped reporting RPCs. No data writes.
-- p_from/p_to are inclusive local calendar dates; timestamp upper bounds are exclusive, Europe/Berlin.
-- Active at month end is a deliberate approximation without historical snapshots.
-- Excluded contract statuses: entwurf, eingegangen, gezeichnet, wartend_auf_mandat, abgelehnt, storniert.
-- Current beendet/gesperrt/gekuendigt are not globally excluded: historical end/start dates decide.
-- Refunds use the full original invoice gross at refunded_at; partial/multiple refunds are unsupported.
-- No changes to existing tables, policies, triggers, functions or C1-C5 writers.

CREATE FUNCTION public.get_umsatz_uebersicht(p_from date, p_to date, p_sales_partner_ids uuid[] DEFAULT NULL,
  p_product text DEFAULT NULL, p_customer text DEFAULT NULL)
RETURNS TABLE (sales_partner_id uuid, ad_name text, rolle text, regional_lead_id uuid, regional_lead_name text, monat text,
  umsatz_netto numeric, umsatz_brutto numeric, davon_grundgebuehr_netto numeric, davon_nutzung_netto numeric,
  davon_sonstige_netto numeric, storno_netto numeric, vereinnahmt_brutto numeric, erstattet_brutto numeric,
  offen_brutto numeric, vertraege_aktiv bigint, vertraege_neu bigint, vertraege_gekuendigt bigint,
  anz_rechnungen bigint, prov_angelegt numeric, prov_ausstehend numeric, prov_freigegeben numeric,
  prov_ausgezahlt numeric, provisionsquote numeric) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $function$

BEGIN
  IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'sales_lead')
    OR public.has_role(auth.uid(),'fibu') OR public.has_role(auth.uid(),'regional_lead') OR public.has_role(auth.uid(),'user')) THEN
    RETURN;
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Ungültiger Zeitraum' USING ERRCODE='22023';
  END IF;
  RETURN QUERY

  WITH actor AS (
    SELECT auth.uid() uid,
      (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'sales_lead') OR public.has_role(auth.uid(),'fibu')) all_access,
      public.has_role(auth.uid(),'regional_lead') regional,
      public.has_role(auth.uid(),'user') own
  ), bounds AS (
    SELECT p_from::timestamp AT TIME ZONE 'Europe/Berlin' lo,
      (p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin' hi
  ), clean_contracts AS MATERIALIZED (
    SELECT c.* FROM public.contracts c
    WHERE coalesce(c.hfx_customer_number,'') NOT LIKE 'HFX-I01070%'
      AND coalesce(c.hfx_customer_number,'') NOT LIKE 'TEST-HARNESS%'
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
    WHERE coalesce(i.customer_number,'') NOT LIKE 'HFX-I01070%'
      AND coalesce(i.customer_number,'') NOT LIKE 'TEST-HARNESS%'
      AND (c.id IS NOT NULL OR (i.contract_id IS NULL AND a.all_access AND p_product IS NULL
        AND (p_customer IS NULL OR coalesce(i.customer_number,'') ILIKE '%'||p_customer||'%'
          OR coalesce(i.customer_name,'') ILIKE '%'||p_customer||'%')))
  ), scoped_invoices AS MATERIALIZED (
    SELECT i.* FROM clean_invoices i CROSS JOIN actor a
    WHERE (EXISTS(SELECT 1 FROM scoped_contracts c WHERE c.id=i.contract_id)
      OR (i.contract_id IS NULL AND a.all_access AND (p_sales_partner_ids IS NULL)))
  ), payment_matches AS MATERIALIZED (
    -- A historical HFX reference means an invoice UUID/number, not merely a customer number.
    -- Only one distinct invoice is accepted; conflicting references remain unassigned.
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
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'HFX-I01070%'
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'TEST-HARNESS%'
      AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id=f.contract_id
        AND (c.hfx_customer_number LIKE 'HFX-I01070%' OR c.hfx_customer_number LIKE 'TEST-HARNESS%')))
  ), scoped_commissions AS MATERIALIZED (
    SELECT cp.* FROM public.commission_payouts cp
    LEFT JOIN clean_contracts c ON c.id=cp.contract_id CROSS JOIN actor a
    WHERE (c.id IS NOT NULL OR (cp.contract_id IS NULL AND p_product IS NULL AND p_customer IS NULL))
      AND (a.all_access OR (coalesce(cp.commission_role,'ad') NOT IN ('tippgeber','tipster') AND
        ((a.regional AND (cp.sales_partner_id=a.uid OR public.is_in_regional_lead_team(a.uid,cp.sales_partner_id)))
          OR (a.own AND cp.sales_partner_id=a.uid))))
      AND (p_sales_partner_ids IS NULL OR cp.sales_partner_id=ANY(p_sales_partner_ids))
  )

  , months AS (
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
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'HFX-I01070%'
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'TEST-HARNESS%'
  ), metrics AS (
    -- Each source is aggregated separately; never multiply events by invoice/commission joins.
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
REVOKE ALL ON FUNCTION public.get_umsatz_uebersicht(date,date,uuid[],text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_umsatz_uebersicht(date,date,uuid[],text,text) TO authenticated;

CREATE FUNCTION public.get_umsatz_rechnungen(p_from date,p_to date,p_sales_partner_id uuid DEFAULT NULL,
  p_product text DEFAULT NULL,p_customer text DEFAULT NULL)
RETURNS TABLE(invoice_id uuid,rechnungsnr text,datum date,kundennr text,kunde text,produkt text,
  sales_partner_id uuid,ad_name text,typ text,status text,grundgebuehr_netto numeric,nutzung_netto numeric,
  netto numeric,brutto numeric,bezahlt_am timestamptz,erstattet_am timestamptz,provision_angelegt numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $function$

BEGIN
  IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'sales_lead')
    OR public.has_role(auth.uid(),'fibu') OR public.has_role(auth.uid(),'regional_lead') OR public.has_role(auth.uid(),'user')) THEN
    RETURN;
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Ungültiger Zeitraum' USING ERRCODE='22023';
  END IF;
  RETURN QUERY

  WITH actor AS (
    SELECT auth.uid() uid,
      (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'sales_lead') OR public.has_role(auth.uid(),'fibu')) all_access,
      public.has_role(auth.uid(),'regional_lead') regional,
      public.has_role(auth.uid(),'user') own
  ), bounds AS (
    SELECT p_from::timestamp AT TIME ZONE 'Europe/Berlin' lo,
      (p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin' hi
  ), clean_contracts AS MATERIALIZED (
    SELECT c.* FROM public.contracts c
    WHERE coalesce(c.hfx_customer_number,'') NOT LIKE 'HFX-I01070%'
      AND coalesce(c.hfx_customer_number,'') NOT LIKE 'TEST-HARNESS%'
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
    WHERE coalesce(i.customer_number,'') NOT LIKE 'HFX-I01070%'
      AND coalesce(i.customer_number,'') NOT LIKE 'TEST-HARNESS%'
      AND (c.id IS NOT NULL OR (i.contract_id IS NULL AND a.all_access AND p_product IS NULL
        AND (p_customer IS NULL OR coalesce(i.customer_number,'') ILIKE '%'||p_customer||'%'
          OR coalesce(i.customer_name,'') ILIKE '%'||p_customer||'%')))
  ), scoped_invoices AS MATERIALIZED (
    SELECT i.* FROM clean_invoices i CROSS JOIN actor a
    WHERE (EXISTS(SELECT 1 FROM scoped_contracts c WHERE c.id=i.contract_id)
      OR (i.contract_id IS NULL AND a.all_access AND (p_sales_partner_id IS NULL)))
  ), payment_matches AS MATERIALIZED (
    -- A historical HFX reference means an invoice UUID/number, not merely a customer number.
    -- Only one distinct invoice is accepted; conflicting references remain unassigned.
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
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'HFX-I01070%'
      AND coalesce(f.metadata->>'hfx_customer_number',f.metadata->>'customer_number','') NOT LIKE 'TEST-HARNESS%'
      AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id=f.contract_id
        AND (c.hfx_customer_number LIKE 'HFX-I01070%' OR c.hfx_customer_number LIKE 'TEST-HARNESS%')))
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
REVOKE ALL ON FUNCTION public.get_umsatz_rechnungen(date,date,uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_umsatz_rechnungen(date,date,uuid,text,text) TO authenticated;
