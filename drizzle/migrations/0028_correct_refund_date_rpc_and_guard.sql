CREATE OR REPLACE FUNCTION public.guard_invoice_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_allow_storno_c2 boolean := (COALESCE(current_setting('app.allow_storno_c2', true), '') = 'true');
  v_allow_refund_date_correction boolean := (COALESCE(current_setting('app.allow_refund_date_correction', true), '') = 'true');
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

CREATE OR REPLACE FUNCTION public.correct_refund_date(
  p_invoice_id uuid,
  p_new_date date,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_label text;
  v_clean_reason text;
  v_inv public.invoices%ROWTYPE;
  v_old_date_str text;
  v_new_date_str text;
  v_new_ts timestamptz;
BEGIN
  IF v_uid IS NOT NULL AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Nur Administratoren dürfen das Erstattungsdatum berichtigen.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_new_date IS NULL THEN
    RAISE EXCEPTION 'Ein neues Erstattungsdatum ist erforderlich.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'Ein Grund für die Berichtigung ist erforderlich.'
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

  IF v_inv.refunded_at IS NULL THEN
    RAISE EXCEPTION 'Für Rechnung % ist noch kein Erstattungsdatum gesetzt.', v_inv.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  v_old_date_str := to_char(v_inv.refunded_at AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD');
  v_new_date_str := to_char(p_new_date, 'YYYY-MM-DD');
  v_new_ts := (p_new_date::timestamp AT TIME ZONE 'UTC');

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

  PERFORM set_config('app.allow_refund_date_correction', 'true', true);

  UPDATE public.invoices
  SET refunded_at = v_new_ts
  WHERE id = v_inv.id;

  PERFORM set_config('app.allow_refund_date_correction', 'false', true);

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
    v_inv.id,
    v_inv.status,
    v_inv.status,
    clock_timestamp(),
    v_uid,
    v_actor_label,
    'correct_refund_date',
    'Erstattungsdatum berichtigt: ' || v_old_date_str || ' -> ' || v_new_date_str || ' | Grund: ' || v_clean_reason
  );

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'old_refunded_at', v_inv.refunded_at,
    'new_refunded_at', v_new_ts,
    'refund_reference', v_inv.refund_reference,
    'reason', v_clean_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.correct_refund_date(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.correct_refund_date(uuid, date, text) TO authenticated, service_role;