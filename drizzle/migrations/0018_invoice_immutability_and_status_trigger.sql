-- Revisionssicherheits-Trigger für public.invoices (BEFORE UPDATE)
CREATE OR REPLACE FUNCTION public.guard_invoice_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  -- Platzhalter für C2 (Storno-Flow): noch nicht freigeschaltet
  v_allow_storno_c2 CONSTANT boolean := false;
  v_allowed boolean := false;
  v_uid uuid;
  v_actor_label text;
  v_source text;
BEGIN
  -- 1. Unveränderbare Beleg-, Kunden- und Betragsfelder sperren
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

  -- 2. Gleicher Status bleibt erlaubt (z. B. Aktualisierung von email_sent_at) und wird nicht protokolliert
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- 3. Vorwärts-Statusmatrix prüfen
  IF OLD.status = 'entwurf' AND NEW.status IN ('versendet', 'ohne_versand', 'zahlung_fehlgeschlagen', 'bezahlt') THEN
    v_allowed := true;
  ELSIF OLD.status = 'versendet' AND NEW.status IN ('bezahlt', 'zahlung_fehlgeschlagen') THEN
    v_allowed := true;
  ELSIF OLD.status = 'zahlung_fehlgeschlagen' AND NEW.status = 'bezahlt' THEN
    v_allowed := true;
  ELSIF v_allow_storno_c2 AND NEW.status = 'storniert' THEN
    -- Platzhalter für C2-Storno-Flow (aktuell deaktiviert)
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Unzulässiger Rechnungs-Statuswechsel für %: % -> %', OLD.invoice_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  -- 4. Statusänderung automatisch in invoice_status_log protokollieren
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

  INSERT INTO public.invoice_status_log (
    invoice_id,
    old_status,
    new_status,
    changed_by,
    changed_by_label,
    source
  ) VALUES (
    OLD.id,
    OLD.status,
    NEW.status,
    v_uid,
    v_actor_label,
    v_source
  );

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trigger_guard_invoice_update ON public.invoices;

CREATE TRIGGER trigger_guard_invoice_update
BEFORE UPDATE ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.guard_invoice_update();