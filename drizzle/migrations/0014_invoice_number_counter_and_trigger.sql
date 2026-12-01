-- 1. Jahresbezogene Zählertabelle für lückenlose Rechnungsnummern
CREATE TABLE public.invoice_number_counter (
  year integer PRIMARY KEY,
  last_number integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT ON public.invoice_number_counter TO authenticated;
GRANT ALL ON public.invoice_number_counter TO service_role;

ALTER TABLE public.invoice_number_counter ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins and fibu can read invoice_number_counter"
ON public.invoice_number_counter
FOR SELECT
TO authenticated
USING (
  (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
  OR (SELECT public.has_role((SELECT auth.uid()), 'fibu'::public.app_role))
);

-- 2026 ab der höchsten vorhandenen Rechnungsnummer initialisieren
INSERT INTO public.invoice_number_counter (year, last_number, updated_at)
VALUES (
  2026,
  COALESCE(
    (
      SELECT MAX(substring(invoice_number FROM '^RE-2026-(\d+)$')::integer)
      FROM public.invoices
      WHERE invoice_number ~ '^RE-2026-\d+$'
    ),
    0
  ),
  now()
)
ON CONFLICT (year) DO NOTHING;

-- 2. Eigene Sequenz ausschließlich für Testrechnungen (TEST-HARNESS%)
CREATE SEQUENCE IF NOT EXISTS public.invoice_test_number_seq START WITH 1 INCREMENT BY 1;

-- 3. Trigger-Funktion: transaktionale Nummernvergabe ohne Lücken
CREATE OR REPLACE FUNCTION public.auto_assign_invoice_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_year integer;
  v_next integer;
BEGIN
  -- Von außen vorgegebene Nummern werden nicht akzeptiert
  IF NEW.invoice_number IS NOT NULL AND btrim(NEW.invoice_number) <> '' THEN
    RAISE EXCEPTION 'Externe Rechnungsnummern werden nicht akzeptiert. Nummern werden ausschließlich automatisch vergeben.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Testrechnungen (commission-testrun) erhalten eine eigene Nummer ohne produktiven Zähler
  IF NEW.customer_number IS NOT NULL AND NEW.customer_number LIKE 'TEST-HARNESS%' THEN
    NEW.invoice_number := 'TEST-' || LPAD(nextval('public.invoice_test_number_seq')::text, 4, '0');
    RETURN NEW;
  END IF;

  -- Produktive Nummernvergabe in derselben Transaktion (Rollback bei INSERT-Fehler verhindert Lücken)
  v_year := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Berlin'))::integer;

  INSERT INTO public.invoice_number_counter (year, last_number, updated_at)
  VALUES (v_year, 1, now())
  ON CONFLICT (year) DO UPDATE
    SET last_number = public.invoice_number_counter.last_number + 1,
        updated_at = now()
  RETURNING last_number INTO v_next;

  NEW.invoice_number := 'RE-' || v_year::text || '-' || LPAD(v_next::text, 4, '0');
  RETURN NEW;
END;
$function$;