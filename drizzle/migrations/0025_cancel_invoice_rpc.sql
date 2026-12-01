-- Phase 1 (C2): Transaktionale Storno-RPC cancel_invoice(p_invoice_id, p_reason)
CREATE OR REPLACE FUNCTION public.cancel_invoice(
  p_invoice_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_reason text;
  v_orig public.invoices%ROWTYPE;
  v_storno public.invoices%ROWTYPE;
  v_neg_positions jsonb;
  v_storno_status text;
  v_storno_notes text;
  v_is_testcluster boolean := false;
  v_fe record;
  v_found_orig_fibu boolean := false;
  v_fibu_created integer := 0;
  v_cp record;
  v_comm_created integer := 0;
  v_customer_id uuid;
  v_product_name text;
  v_period_month text := to_char(now() AT TIME ZONE 'Europe/Berlin', 'YYYY-MM');
BEGIN
  -- 1. Berechtigungsprüfung: nur Admin (oder Service-Role ohne auth.uid())
  IF v_uid IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Nur Administratoren dürfen Rechnungen stornieren.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'Ein Stornogrund ist erforderlich.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- 2. Originalrechnung sperren und prüfen
  SELECT * INTO v_orig
  FROM public.invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rechnung % nicht gefunden.', p_invoice_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_orig.document_type <> 'rechnung' THEN
    RAISE EXCEPTION 'Stornobeleg % kann nicht storniert werden.', v_orig.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_orig.status NOT IN ('versendet', 'bezahlt', 'zahlung_fehlgeschlagen', 'ohne_versand') THEN
    RAISE EXCEPTION 'Rechnung % mit Status % kann nicht storniert werden.', v_orig.invoice_number, v_orig.status
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM public.invoices WHERE cancels_invoice_id = v_orig.id) THEN
    RAISE EXCEPTION 'Für Rechnung % existiert bereits ein Stornobeleg.', v_orig.invoice_number
      USING ERRCODE = 'unique_violation';
  END IF;

  -- 3. Positionen negieren (exaktes Vorzeichen-Umkehren je Position)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'description', elem->>'description',
        'quantity', COALESCE((elem->>'quantity')::numeric, 1),
        'unit_price', -(COALESCE((elem->>'unit_price')::numeric, 0))
      )
    ),
    '[]'::jsonb
  )
  INTO v_neg_positions
  FROM jsonb_array_elements(COALESCE(v_orig.positions, '[]'::jsonb)) AS elem;

  v_is_testcluster := (v_orig.customer_number = 'HFX-I01070');
  v_storno_status := CASE
    WHEN v_is_testcluster OR v_orig.email_sent_at IS NULL THEN 'ohne_versand'
    ELSE 'entwurf'
  END;
  v_storno_notes := CASE
    WHEN v_is_testcluster THEN 'Testcluster – Stornorechnung zu ' || v_orig.invoice_number
    ELSE 'Stornorechnung zu ' || v_orig.invoice_number
  END;

  PERFORM set_config('app.invoice_status_source', 'cancel_invoice', true);

  -- 4. Stornobeleg anlegen (Nummer kommt automatisch über auto_assign_invoice_number)
  INSERT INTO public.invoices (
    invoice_number,
    document_type,
    cancels_invoice_id,
    storno_reason,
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
    billing_period_month,
    status,
    notes,
    created_by
  ) VALUES (
    NULL,
    'stornorechnung',
    v_orig.id,
    v_clean_reason,
    v_orig.contract_id,
    v_orig.customer_name,
    v_orig.customer_number,
    v_orig.rechnungs_email,
    v_orig.adresse,
    v_orig.plz,
    v_orig.ort,
    v_neg_positions,
    -v_orig.net_amount,
    v_orig.tax_rate,
    -v_orig.tax_amount,
    -v_orig.gross_amount,
    (now() AT TIME ZONE 'Europe/Berlin')::date,
    NULL,
    NULL,
    v_storno_status,
    v_storno_notes,
    v_uid
  )
  RETURNING * INTO v_storno;

  -- 5. Originalrechnung auf 'storniert' setzen (ausschließlich über den C2-Trigger-Schalter)
  PERFORM set_config('app.allow_storno_c2', 'true', true);
  PERFORM set_config('app.invoice_status_note', 'Storniert durch ' || v_storno.invoice_number || ': ' || v_clean_reason, true);

  UPDATE public.invoices
  SET status = 'storniert',
      updated_at = now()
  WHERE id = v_orig.id;

  PERFORM set_config('app.allow_storno_c2', 'false', true);
  PERFORM set_config('app.invoice_status_note', '', true);

  -- 6. FiBu-Gegenbuchung(en) anlegen
  FOR v_fe IN
    SELECT *
    FROM public.fibu_events
    WHERE event_type IN ('invoice_usage_created', 'invoice_base_fee_created', 'invoice_created')
      AND correction_of_event_id IS NULL
      AND (
        source_reference_id = v_orig.id::text
        OR source_reference_id LIKE v_orig.id::text || ':%'
        OR metadata->>'invoice_id' = v_orig.id::text
      )
    ORDER BY occurred_at ASC
  LOOP
    v_found_orig_fibu := true;

    -- Bereits vorhandene Gegenbuchung zu diesem Original-Vorfall nicht duplizieren
    IF NOT EXISTS (
      SELECT 1 FROM public.fibu_events WHERE correction_of_event_id = v_fe.id
    ) THEN
      INSERT INTO public.fibu_events (
        event_type,
        source_module,
        source_reference_id,
        customer_id,
        contract_id,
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
        correction_of_event_id,
        description,
        created_by,
        metadata
      ) VALUES (
        v_fe.event_type,
        'invoices',
        v_storno.id::text || ':storno:' || v_fe.id::text,
        v_fe.customer_id,
        COALESCE(v_fe.contract_id, v_orig.contract_id),
        v_fe.product_name,
        v_fe.period_start,
        v_fe.period_end,
        now(),
        -v_fe.amount_net,
        -v_fe.tax_amount,
        -v_fe.amount_gross,
        COALESCE(v_fe.currency, 'EUR'),
        'approved',
        'open',
        v_fe.id,
        'Stornorechnung ' || v_storno.invoice_number || ' zu ' || v_orig.invoice_number,
        v_uid,
        jsonb_build_object(
          'original_invoice_id', v_orig.id,
          'original_invoice_number', v_orig.invoice_number,
          'storno_invoice_id', v_storno.id,
          'storno_invoice_number', v_storno.invoice_number,
          'storno_of_event_id', v_fe.id,
          'reason', v_clean_reason
        )
      );
      v_fibu_created := v_fibu_created + 1;
    END IF;
  END LOOP;

  -- Fehlt der Original-Erlös-Vorfall (z. B. Juli–September), Gegenbuchung mit C3-Hinweis anlegen
  IF NOT v_found_orig_fibu THEN
    IF v_orig.contract_id IS NOT NULL THEN
      SELECT c.customer_id, c.product_name
        INTO v_customer_id, v_product_name
      FROM public.contracts c
      WHERE c.id = v_orig.contract_id
      LIMIT 1;
    END IF;

    IF v_customer_id IS NULL AND v_orig.customer_number IS NOT NULL THEN
      SELECT cu.id INTO v_customer_id
      FROM public.customers cu
      WHERE cu.hfx_customer_number = v_orig.customer_number
      LIMIT 1;
    END IF;

    INSERT INTO public.fibu_events (
      event_type,
      source_module,
      source_reference_id,
      customer_id,
      contract_id,
      product_name,
      occurred_at,
      amount_net,
      tax_amount,
      amount_gross,
      currency,
      status,
      export_status,
      correction_of_event_id,
      description,
      created_by,
      metadata
    ) VALUES (
      'invoice_usage_created',
      'invoices',
      v_storno.id::text || ':storno',
      v_customer_id,
      v_orig.contract_id,
      v_product_name,
      now(),
      -v_orig.net_amount,
      -v_orig.tax_amount,
      -v_orig.gross_amount,
      'EUR',
      'approved',
      'open',
      NULL,
      'Stornorechnung ' || v_storno.invoice_number || ' zu ' || v_orig.invoice_number || ' (Original fehlt, siehe C3)',
      v_uid,
      jsonb_build_object(
        'original_missing', true,
        'note', 'Original fehlt, siehe C3',
        'original_invoice_id', v_orig.id,
        'original_invoice_number', v_orig.invoice_number,
        'storno_invoice_id', v_storno.id,
        'storno_invoice_number', v_storno.invoice_number,
        'reason', v_clean_reason
      )
    );
    v_fibu_created := v_fibu_created + 1;
  END IF;

  -- 7. Laufende Verbrauchsprovision (usage_revenue) als negative Gegenbuchung anlegen
  --    Abschlussprovisionen (contract_signup) bleiben ausdrücklich unberührt.
  FOR v_cp IN
    SELECT *
    FROM public.commission_payouts
    WHERE invoice_id = v_orig.id
      AND payout_trigger = 'usage_revenue'
      AND commission_amount > 0
  LOOP
    INSERT INTO public.commission_payouts (
      sales_partner_id,
      sales_partner_name,
      contract_id,
      invoice_id,
      product_name,
      commission_type,
      commission_role,
      payout_trigger,
      commission_rate,
      commission_base_amount,
      commission_amount,
      period_month,
      status,
      contract_start_date,
      commission_rule_version
    ) VALUES (
      v_cp.sales_partner_id,
      v_cp.sales_partner_name,
      v_cp.contract_id,
      v_storno.id,
      v_cp.product_name,
      v_cp.commission_type,
      v_cp.commission_role,
      v_cp.payout_trigger,
      v_cp.commission_rate,
      -ABS(COALESCE(v_cp.commission_base_amount, 0)),
      -ABS(v_cp.commission_amount),
      v_period_month,
      'approved',
      v_cp.contract_start_date,
      COALESCE(v_cp.commission_rule_version, 'goae-v1') || ':storno:' || v_orig.invoice_number
    )
    ON CONFLICT DO NOTHING;

    IF FOUND THEN
      v_comm_created := v_comm_created + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'storno_invoice_id', v_storno.id,
    'storno_invoice_number', v_storno.invoice_number,
    'original_invoice_id', v_orig.id,
    'original_invoice_number', v_orig.invoice_number,
    'original_was_paid', (v_orig.status = 'bezahlt'),
    'original_was_sent', (v_orig.email_sent_at IS NOT NULL),
    'is_testcluster', v_is_testcluster,
    'fibu_events_created', v_fibu_created,
    'commission_reversals_created', v_comm_created
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.cancel_invoice(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cancel_invoice(uuid, text) TO authenticated, service_role;