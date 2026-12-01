-- Vorab-Korrektur C2 Phase 2:
-- 1. Fortlaufende Spalte seq (bigint identity) + clock_timestamp() Default auf invoice_status_log
ALTER TABLE public.invoice_status_log
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;

ALTER TABLE public.invoice_status_log
  ALTER COLUMN changed_at SET DEFAULT clock_timestamp();

CREATE INDEX IF NOT EXISTS idx_invoice_status_log_invoice_seq
  ON public.invoice_status_log (invoice_id, seq DESC);

-- 2. Trigger guard_invoice_update: explizit clock_timestamp() für changed_at
CREATE OR REPLACE FUNCTION public.guard_invoice_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_allow_storno_c2 boolean := (COALESCE(current_setting('app.allow_storno_c2', true), '') = 'true');
  v_allowed boolean := false;
  v_uid uuid;
  v_actor_label text;
  v_source text;
  v_note text;
  v_refund_newly_set boolean := false;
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

  IF OLD.refunded_at IS NOT NULL AND NEW.refunded_at IS DISTINCT FROM OLD.refunded_at THEN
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

-- 3. Trigger log_invoice_insert_status: explizit clock_timestamp() für changed_at
CREATE OR REPLACE FUNCTION public.log_invoice_insert_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid;
  v_actor_label text;
  v_source text;
  v_note text;
BEGIN
  IF NEW.customer_number IS NOT NULL AND NEW.customer_number LIKE 'TEST-HARNESS%' THEN
    RETURN NEW;
  END IF;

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

  v_note := CASE
    WHEN NEW.document_type = 'stornorechnung' THEN 'Stornorechnung angelegt'
    ELSE 'Rechnung angelegt'
  END;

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
    NEW.id,
    NULL,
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

-- 4. cancel_invoice: Testcluster-Erkennung über LIKE 'HFX-I01070%'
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
  IF v_uid IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Nur Administratoren dürfen Rechnungen stornieren.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'Ein Stornogrund ist erforderlich.'
      USING ERRCODE = 'check_violation';
  END IF;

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

  v_is_testcluster := (COALESCE(v_orig.customer_number, '') LIKE 'HFX-I01070%');
  v_storno_status := CASE
    WHEN v_is_testcluster OR v_orig.email_sent_at IS NULL THEN 'ohne_versand'
    ELSE 'entwurf'
  END;
  v_storno_notes := CASE
    WHEN v_is_testcluster THEN 'Testcluster – Stornorechnung zu ' || v_orig.invoice_number
    ELSE 'Stornorechnung zu ' || v_orig.invoice_number
  END;

  PERFORM set_config('app.invoice_status_source', 'cancel_invoice', true);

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

  PERFORM set_config('app.allow_storno_c2', 'true', true);
  PERFORM set_config('app.invoice_status_note', 'Storniert durch ' || v_storno.invoice_number || ': ' || v_clean_reason, true);

  UPDATE public.invoices
  SET status = 'storniert',
      updated_at = now()
  WHERE id = v_orig.id;

  PERFORM set_config('app.allow_storno_c2', 'false', true);
  PERFORM set_config('app.invoice_status_note', '', true);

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

-- 5. backfill_storno_documents: Testcluster-Erkennung über LIKE 'HFX-I01070%' + clock_timestamp()
CREATE OR REPLACE FUNCTION public.backfill_storno_documents()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_label text;
  v_reason CONSTANT text := 'Nachträglicher Stornobeleg zu bereits storniertem Beleg';
  v_orig public.invoices%ROWTYPE;
  v_storno public.invoices%ROWTYPE;
  v_neg_positions jsonb;
  v_storno_status text;
  v_storno_notes text;
  v_is_testcluster boolean;
  v_fe record;
  v_found_orig_fibu boolean;
  v_fibu_created integer;
  v_cp record;
  v_comm_created integer;
  v_customer_id uuid;
  v_product_name text;
  v_period_month text := to_char(now() AT TIME ZONE 'Europe/Berlin', 'YYYY-MM');
  v_items jsonb := '[]'::jsonb;
  v_total_created integer := 0;
BEGIN
  IF v_uid IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Nur Administratoren dürfen fehlende Stornobelege nachbelegen.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(full_name), ''), NULLIF(btrim(email), ''), v_uid::text)
      INTO v_actor_label
    FROM public.profiles
    WHERE user_id = v_uid
    LIMIT 1;
    v_actor_label := COALESCE(v_actor_label, v_uid::text);
  ELSE
    v_actor_label := 'System';
  END IF;

  PERFORM set_config('app.invoice_status_source', 'backfill_storno_documents', true);

  FOR v_orig IN
    SELECT i.*
    FROM public.invoices i
    WHERE i.status = 'storniert'
      AND i.document_type = 'rechnung'
      AND NOT EXISTS (
        SELECT 1 FROM public.invoices s WHERE s.cancels_invoice_id = i.id
      )
    ORDER BY i.invoice_number ASC
    FOR UPDATE OF i
  LOOP
    v_is_testcluster := (COALESCE(v_orig.customer_number, '') LIKE 'HFX-I01070%');
    v_found_orig_fibu := false;
    v_fibu_created := 0;
    v_comm_created := 0;
    v_customer_id := NULL;
    v_product_name := NULL;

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

    v_storno_status := CASE
      WHEN v_is_testcluster OR v_orig.email_sent_at IS NULL THEN 'ohne_versand'
      ELSE 'entwurf'
    END;

    v_storno_notes := CASE
      WHEN v_is_testcluster THEN 'Testcluster – Nachträglicher Stornobeleg zu ' || v_orig.invoice_number
      ELSE 'Nachträglicher Stornobeleg zu ' || v_orig.invoice_number
    END;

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
      v_reason,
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
      v_orig.id,
      'storniert',
      'storniert',
      clock_timestamp(),
      v_uid,
      v_actor_label,
      'backfill_storno_documents',
      'Nachträglicher Stornobeleg ' || v_storno.invoice_number || ' angelegt'
    );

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
            'reason', v_reason,
            'backfill', true
          )
        );
        v_fibu_created := v_fibu_created + 1;
      END IF;
    END LOOP;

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
          'reason', v_reason,
          'backfill', true
        )
      );
      v_fibu_created := v_fibu_created + 1;
    END IF;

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

    v_total_created := v_total_created + 1;
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'original_invoice_id', v_orig.id,
        'original_invoice_number', v_orig.invoice_number,
        'storno_invoice_id', v_storno.id,
        'storno_invoice_number', v_storno.invoice_number,
        'is_testcluster', v_is_testcluster,
        'original_was_sent', (v_orig.email_sent_at IS NOT NULL),
        'fibu_events_created', v_fibu_created,
        'commission_reversals_created', v_comm_created
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'created_count', v_total_created,
    'items', v_items
  );
END;
$function$;