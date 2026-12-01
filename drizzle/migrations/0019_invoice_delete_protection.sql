-- Löschsperre auf public.invoices (einzige Ausnahme: TEST-HARNESS%-Testrechnungen)
CREATE OR REPLACE FUNCTION public.prevent_invoice_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.customer_number IS NOT NULL AND OLD.customer_number LIKE 'TEST-HARNESS%' THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'Rechnungen sind revisionssicher und dürfen nicht gelöscht werden (Rechnung %). Korrekturen erfolgen ausschließlich per Storno.', OLD.invoice_number
    USING ERRCODE = 'restrict_violation';
END;
$function$;

DROP TRIGGER IF EXISTS trigger_prevent_invoice_delete ON public.invoices;

CREATE TRIGGER trigger_prevent_invoice_delete
BEFORE DELETE ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.prevent_invoice_delete();

-- Lösch-Policy für Admins entfernen (Admins can update invoices bleibt bestehen)
DROP POLICY IF EXISTS "Admins can delete invoices" ON public.invoices;