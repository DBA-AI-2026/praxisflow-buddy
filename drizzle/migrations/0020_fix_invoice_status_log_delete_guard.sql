CREATE OR REPLACE FUNCTION public.prevent_invoice_status_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Einträge im Rechnungs-Statusprotokoll (invoice_status_log) dürfen nicht geändert werden.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Direkter DELETE hat innerhalb des Triggers pg_trigger_depth() = 1;
    -- nur eine FK-Kaskade aus einem zulässigen TEST-HARNESS-DELETE auf invoices hat depth > 1.
    IF pg_trigger_depth() <= 1 THEN
      RAISE EXCEPTION 'Einträge im Rechnungs-Statusprotokoll (invoice_status_log) dürfen nicht gelöscht werden.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$;