-- Protokolltabelle für Statusänderungen von Rechnungen
CREATE TABLE public.invoice_status_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  old_status text,
  new_status text NOT NULL,
  changed_at timestamp with time zone NOT NULL DEFAULT now(),
  changed_by uuid,
  changed_by_label text NOT NULL DEFAULT 'System',
  source text NOT NULL DEFAULT 'system',
  note text
);

CREATE INDEX idx_invoice_status_log_invoice_changed
  ON public.invoice_status_log (invoice_id, changed_at DESC);

GRANT SELECT ON public.invoice_status_log TO authenticated;
GRANT ALL ON public.invoice_status_log TO service_role;

ALTER TABLE public.invoice_status_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins and fibu can read invoice_status_log"
ON public.invoice_status_log
FOR SELECT
TO authenticated
USING (
  (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
  OR (SELECT public.has_role((SELECT auth.uid()), 'fibu'::public.app_role))
);

-- Unveränderbarkeit: kein UPDATE; kein direktes DELETE (nur FK-Kaskade bei TEST-HARNESS-Bereinigung)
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
    IF pg_trigger_depth() = 0 THEN
      RAISE EXCEPTION 'Einträge im Rechnungs-Statusprotokoll (invoice_status_log) dürfen nicht gelöscht werden.'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER trigger_prevent_invoice_status_log_mutation
BEFORE UPDATE OR DELETE ON public.invoice_status_log
FOR EACH ROW
EXECUTE FUNCTION public.prevent_invoice_status_log_mutation();