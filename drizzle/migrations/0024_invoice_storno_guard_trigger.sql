-- Phase 1 (C2): Erweiterter Sperr-Trigger für Stornobelege, Unveränderbarkeit & Einmaligkeit von Erstattungen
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
  -- 1. Unveränderbare Beleg-, Kunden-, Betrags- und Stornofelder sperren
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

  -- C2: Belegtyp, Bezug zur Originalrechnung und Stornogrund sind unveränderbar
  IF NEW.document_type IS DISTINCT FROM OLD.document_type THEN
    RAISE EXCEPTION 'Belegtyp von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.cancels_invoice_id IS DISTINCT FROM OLD.cancels_invoice_id THEN
    RAISE EXCEPTION 'Bezug auf die Originalrechnung von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.storno_reason IS DISTINCT FROM OLD.storno_reason THEN
    RAISE EXCEPTION 'Stornogrund von % ist unveränderbar.', OLD.invoice_number USING ERRCODE = 'check_violation';
  END IF;

  -- C2: refunded_at und refund_reference sind nur einmal setzbar (von NULL auf Wert)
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

  -- Akteur für Protokoll ermitteln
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

  -- 2. Gleicher Status: erlaubt (z. B. email_sent_at oder Erstattungsvermerk)
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    IF v_refund_newly_set THEN
      INSERT INTO public.invoice_status_log (
        invoice_id,
        old_status,
        new_status,
        changed_by,
        changed_by_label,
        source,
        note
      ) VALUES (
        OLD.id,
        OLD.status,
        NEW.status,
        v_uid,
        v_actor_label,
        v_source,
        'Erstattung vermerkt: ' || COALESCE(NULLIF(btrim(NEW.refund_reference), ''), '–')
      );
    END IF;
    RETURN NEW;
  END IF;

  -- 3. Stornobelege sind nicht stornierbar
  IF OLD.document_type = 'stornorechnung' AND NEW.status = 'storniert' THEN
    RAISE EXCEPTION 'Stornobeleg % kann nicht storniert werden.', OLD.invoice_number
      USING ERRCODE = 'check_violation';
  END IF;

  -- 4. Vorwärts-Statusmatrix prüfen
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

  -- 5. Statusänderung automatisch in invoice_status_log protokollieren
  INSERT INTO public.invoice_status_log (
    invoice_id,
    old_status,
    new_status,
    changed_by,
    changed_by_label,
    source,
    note
  ) VALUES (
    OLD.id,
    OLD.status,
    NEW.status,
    v_uid,
    v_actor_label,
    v_source,
    v_note
  );

  RETURN NEW;
END;
$function$;

-- Anlage-Protokollierung für Stornobelege präzisieren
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
    changed_by,
    changed_by_label,
    source,
    note
  ) VALUES (
    NEW.id,
    NULL,
    NEW.status,
    v_uid,
    v_actor_label,
    v_source,
    v_note
  );

  RETURN NEW;
END;
$function$;