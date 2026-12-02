CREATE OR REPLACE FUNCTION public.get_fibu_completeness_check()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_missing_revenue_count integer := 0;
  v_missing_revenue_numbers jsonb := '[]'::jsonb;
  v_missing_payment_count integer := 0;
  v_missing_payment_numbers jsonb := '[]'::jsonb;
  v_storno_without_original_count integer := 0;
  v_storno_without_original_numbers jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NOT NULL THEN
    IF NOT (
      public.has_role(v_uid, 'admin'::public.app_role)
      OR public.has_role(v_uid, 'fibu'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Zugriff verweigert: Nur Admin oder Fibu erlaubt' USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Zugriff verweigert' USING ERRCODE = '42501';
  END IF;

  -- 1. Rechnungen ohne Erlös-Vorfall
  WITH missing_rev AS (
    SELECT i.invoice_number, i.invoice_date
    FROM public.invoices i
    WHERE i.document_type = 'rechnung'
      AND NOT EXISTS (
        SELECT 1
        FROM public.fibu_events fe
        WHERE fe.source_module = 'invoices'
          AND fe.event_type IN ('invoice_base_fee_created', 'invoice_usage_created')
          AND (
            fe.source_reference_id = i.id::text
            OR fe.source_reference_id = i.id::text || ':usage'
            OR fe.metadata->>'invoice_id' = i.id::text
          )
      )
    ORDER BY i.invoice_date, i.invoice_number
  )
  SELECT
    COUNT(*)::integer,
    COALESCE((SELECT jsonb_agg(invoice_number) FROM (SELECT invoice_number FROM missing_rev LIMIT 50) s), '[]'::jsonb)
  INTO v_missing_revenue_count, v_missing_revenue_numbers
  FROM missing_rev;

  -- 2. Bezahlte (oder bereits erstattete) Rechnungen ohne Zahlungsvorfall
  WITH missing_pay AS (
    SELECT i.invoice_number, i.invoice_date
    FROM public.invoices i
    WHERE i.document_type = 'rechnung'
      AND (i.status = 'bezahlt' OR i.refunded_at IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1
        FROM public.fibu_events fe
        WHERE fe.event_type = 'payment_received_reference'
          AND (
            (i.stripe_invoice_id IS NOT NULL AND fe.source_reference_id = i.stripe_invoice_id)
            OR fe.metadata->>'hfx_invoice_number' = i.invoice_number
          )
      )
    ORDER BY i.invoice_date, i.invoice_number
  )
  SELECT
    COUNT(*)::integer,
    COALESCE((SELECT jsonb_agg(invoice_number) FROM (SELECT invoice_number FROM missing_pay LIMIT 50) s), '[]'::jsonb)
  INTO v_missing_payment_count, v_missing_payment_numbers
  FROM missing_pay;

  -- 3. Storno-Gegenbuchungen ohne Original
  WITH missing_orig AS (
    SELECT
      COALESCE(fe.metadata->>'storno_invoice_number', fe.source_reference_id, fe.id::text) AS ref_label,
      fe.occurred_at
    FROM public.fibu_events fe
    WHERE fe.source_module = 'invoices'
      AND fe.event_type IN ('invoice_base_fee_created', 'invoice_usage_created')
      AND (
        COALESCE((fe.metadata->>'original_missing')::boolean, false) = true
        OR (fe.source_reference_id LIKE '%:storno' AND fe.correction_of_event_id IS NULL)
      )
    ORDER BY fe.occurred_at, fe.id
  )
  SELECT
    COUNT(*)::integer,
    COALESCE((SELECT jsonb_agg(ref_label) FROM (SELECT ref_label FROM missing_orig LIMIT 50) s), '[]'::jsonb)
  INTO v_storno_without_original_count, v_storno_without_original_numbers
  FROM missing_orig;

  RETURN jsonb_build_object(
    'invoices_without_revenue_event', v_missing_revenue_count,
    'paid_invoices_without_payment_event', v_missing_payment_count,
    'storno_without_original', v_storno_without_original_count,
    'missing_revenue_invoice_numbers', v_missing_revenue_numbers,
    'missing_payment_invoice_numbers', v_missing_payment_numbers,
    'missing_original_storno_numbers', v_storno_without_original_numbers,
    'checked_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_fibu_completeness_check() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_fibu_completeness_check() TO authenticated, service_role;