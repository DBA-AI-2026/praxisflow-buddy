-- AFTER-INSERT-Trigger auf public.invoices: protokolliert den Anfangsstatus jeder neuen Rechnung
-- Testrechnungen (TEST-HARNESS%) bleiben ausgenommen.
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
    'Rechnung angelegt'
  );

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trigger_log_invoice_insert_status ON public.invoices;

CREATE TRIGGER trigger_log_invoice_insert_status
AFTER INSERT ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.log_invoice_insert_status();