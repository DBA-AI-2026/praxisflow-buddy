CREATE OR REPLACE FUNCTION public.create_manual_invoice(
  p_customer_name text,
  p_positions jsonb,
  p_net_amount numeric,
  p_tax_rate numeric DEFAULT 19,
  p_tax_amount numeric DEFAULT 0,
  p_gross_amount numeric DEFAULT 0,
  p_contract_id uuid DEFAULT NULL,
  p_customer_number text DEFAULT NULL,
  p_rechnungs_email text DEFAULT NULL,
  p_adresse text DEFAULT NULL,
  p_plz text DEFAULT NULL,
  p_ort text DEFAULT NULL,
  p_due_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_usage_charge_id uuid DEFAULT NULL,
  p_period_start date DEFAULT NULL,
  p_period_end date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_invoice_date date := (now() AT TIME ZONE 'UTC')::date;
  v_customer_id uuid := NULL;
  v_product_name text := NULL;
  v_hfx_nr text := NULL;
  v_invoice public.invoices%ROWTYPE;
  v_fibu_id uuid := NULL;
  v_period_start date;
  v_period_end date;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Zugriff verweigert: Nur Admin darf manuelle Rechnungen anlegen' USING ERRCODE = '42501';
  END IF;

  IF p_customer_name IS NULL OR btrim(p_customer_name) = '' THEN
    RAISE EXCEPTION 'Kundenname ist Pflicht' USING ERRCODE = '22023';
  END IF;

  IF p_positions IS NULL OR jsonb_typeof(p_positions) <> 'array' OR jsonb_array_length(p_positions) = 0 THEN
    RAISE EXCEPTION 'Mindestens eine Rechnungsposition ist erforderlich' USING ERRCODE = '22023';
  END IF;

  IF p_contract_id IS NOT NULL THEN
    SELECT c.customer_id, c.product_name, c.hfx_customer_number
    INTO v_customer_id, v_product_name, v_hfx_nr
    FROM public.contracts c
    WHERE c.id = p_contract_id;
  END IF;

  INSERT INTO public.invoices (
    contract_id,
    customer_name,
    customer_number,
    rechnungs_email,
    adresse,
    plz,
    ort,
    positions,
    net_amount,
    tax_rate,
    tax_amount,
    gross_amount,
    invoice_date,
    due_date,
    notes,
    status,
    document_type,
    created_by
  ) VALUES (
    p_contract_id,
    btrim(p_customer_name),
    NULLIF(btrim(COALESCE(p_customer_number, '')), ''),
    NULLIF(btrim(COALESCE(p_rechnungs_email, '')), ''),
    NULLIF(btrim(COALESCE(p_adresse, '')), ''),
    NULLIF(btrim(COALESCE(p_plz, '')), ''),
    NULLIF(btrim(COALESCE(p_ort, '')), ''),
    p_positions,
    ROUND(COALESCE(p_net_amount, 0)::numeric, 2),
    COALESCE(p_tax_rate, 19),
    ROUND(COALESCE(p_tax_amount, 0)::numeric, 2),
    ROUND(COALESCE(p_gross_amount, 0)::numeric, 2),
    v_invoice_date,
    p_due_date,
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    'entwurf',
    'rechnung',
    v_uid
  )
  RETURNING * INTO v_invoice;

  v_period_start := COALESCE(p_period_start, date_trunc('month', v_invoice_date)::date);
  v_period_end := COALESCE(p_period_end, (date_trunc('month', v_invoice_date) + interval '1 month' - interval '1 day')::date);

  INSERT INTO public.fibu_events (
    event_type,
    source_module,
    source_reference_id,
    contract_id,
    customer_id,
    product_name,
    period_start,
    period_end,
    occurred_at,
    amount_net,
    tax_amount,
    amount_gross,
    currency,
    status,
    export_status,
    description,
    created_by,
    metadata
  ) VALUES (
    'invoice_created',
    'invoices',
    v_invoice.id::text,
    v_invoice.contract_id,
    v_customer_id,
    v_product_name,
    v_period_start,
    v_period_end,
    (v_invoice_date::timestamp AT TIME ZONE 'UTC'),
    ROUND(COALESCE(v_invoice.net_amount, 0)::numeric, 2),
    ROUND(COALESCE(v_invoice.tax_amount, 0)::numeric, 2),
    ROUND(COALESCE(v_invoice.gross_amount, 0)::numeric, 2),
    'EUR',
    'approved',
    'open',
    'Rechnung ' || v_invoice.invoice_number || ' – ' || v_invoice.customer_name,
    v_uid,
    jsonb_build_object(
      'invoice_id', v_invoice.id,
      'invoice_number', v_invoice.invoice_number,
      'contract_id', v_invoice.contract_id,
      'hfx_customer_number', COALESCE(v_hfx_nr, v_invoice.customer_number),
      'manual', true,
      'usage_charge_id', p_usage_charge_id
    )
  )
  ON CONFLICT (source_reference_id, event_type)
    WHERE (source_reference_id IS NOT NULL AND correction_of_event_id IS NULL)
  DO NOTHING
  RETURNING id INTO v_fibu_id;

  IF p_usage_charge_id IS NOT NULL THEN
    UPDATE public.usage_charges
    SET status = 'invoiced', invoice_id = v_invoice.id
    WHERE id = p_usage_charge_id;
  END IF;

  RETURN jsonb_build_object(
    'invoice_id', v_invoice.id,
    'invoice_number', v_invoice.invoice_number,
    'invoice_date', v_invoice.invoice_date,
    'fibu_event_id', v_fibu_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_manual_invoice(text, jsonb, numeric, numeric, numeric, numeric, uuid, text, text, text, text, text, date, text, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_manual_invoice(text, jsonb, numeric, numeric, numeric, numeric, uuid, text, text, text, text, text, date, text, uuid, date, date) TO authenticated, service_role;

-- Direktes INSERT auf invoices über Data API für authenticated sperren
DROP POLICY IF EXISTS "Admins can insert invoices" ON public.invoices;

-- Vollständigkeitsprüfung um invoice_created erweitern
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

  WITH missing_rev AS (
    SELECT i.invoice_number, i.invoice_date
    FROM public.invoices i
    WHERE i.document_type = 'rechnung'
      AND NOT EXISTS (
        SELECT 1
        FROM public.fibu_events fe
        WHERE fe.source_module = 'invoices'
          AND fe.event_type IN ('invoice_base_fee_created', 'invoice_usage_created', 'invoice_created')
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

  WITH missing_orig AS (
    SELECT
      COALESCE(fe.metadata->>'storno_invoice_number', fe.source_reference_id, fe.id::text) AS ref_label,
      fe.occurred_at
    FROM public.fibu_events fe
    WHERE fe.source_module = 'invoices'
      AND fe.event_type IN ('invoice_base_fee_created', 'invoice_usage_created', 'invoice_created')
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