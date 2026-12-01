-- Lückenprotokoll für Rechnungsnummern (unveränderbar, nur lesbar für admin und fibu)
CREATE TABLE public.invoice_number_gaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  period_description text NOT NULL,
  reason text NOT NULL,
  recorded_at timestamp with time zone NOT NULL DEFAULT now(),
  recorded_by uuid,
  recorded_by_label text NOT NULL DEFAULT 'System'
);

GRANT SELECT ON public.invoice_number_gaps TO authenticated;
GRANT ALL ON public.invoice_number_gaps TO service_role;

ALTER TABLE public.invoice_number_gaps ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins and fibu can read invoice_number_gaps"
ON public.invoice_number_gaps
FOR SELECT
TO authenticated
USING (
  (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
  OR (SELECT public.has_role((SELECT auth.uid()), 'fibu'::public.app_role))
);

-- Unveränderbarkeit: kein UPDATE und kein DELETE erlaubt
CREATE OR REPLACE FUNCTION public.prevent_invoice_number_gaps_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'Einträge im Lückenprotokoll (invoice_number_gaps) dürfen weder geändert noch gelöscht werden.'
    USING ERRCODE = 'restrict_violation';
END;
$function$;

CREATE TRIGGER trigger_prevent_invoice_number_gaps_mutation
BEFORE UPDATE OR DELETE ON public.invoice_number_gaps
FOR EACH ROW
EXECUTE FUNCTION public.prevent_invoice_number_gaps_mutation();

-- Initiale Einträge für RE-2026-0025, RE-2026-0026 und RE-2026-0027
INSERT INTO public.invoice_number_gaps (invoice_number, period_description, reason, recorded_by_label)
VALUES
  (
    'RE-2026-0025',
    '01.07.2026 06:00 – 01.08.2026 06:00',
    'Im Juli 2026 vergeben (zwischen 01.07.2026 06:00 und 01.08.2026 06:00). Kein Beleg vorhanden, nicht versendet, kein Zahlungsvorgang, keine Stripe-Rechnung. Ursache: gelöschter Entwurf oder von der Datenbank abgewiesene Doppelanlage. Nicht mehr eindeutig feststellbar, da Löschungen damals nicht protokolliert wurden. Seit C1 technisch ausgeschlossen.',
    'System (C1)'
  ),
  (
    'RE-2026-0026',
    '01.07.2026 06:00 – 01.08.2026 06:00',
    'Im Juli 2026 vergeben (zwischen 01.07.2026 06:00 und 01.08.2026 06:00). Kein Beleg vorhanden, nicht versendet, kein Zahlungsvorgang, keine Stripe-Rechnung. Ursache: gelöschter Entwurf oder von der Datenbank abgewiesene Doppelanlage. Nicht mehr eindeutig feststellbar, da Löschungen damals nicht protokolliert wurden. Seit C1 technisch ausgeschlossen.',
    'System (C1)'
  ),
  (
    'RE-2026-0027',
    '01.07.2026 06:00 – 01.08.2026 06:00',
    'Im Juli 2026 vergeben (zwischen 01.07.2026 06:00 und 01.08.2026 06:00). Kein Beleg vorhanden, nicht versendet, kein Zahlungsvorgang, keine Stripe-Rechnung. Ursache: gelöschter Entwurf oder von der Datenbank abgewiesene Doppelanlage. Nicht mehr eindeutig feststellbar, da Löschungen damals nicht protokolliert wurden. Seit C1 technisch ausgeschlossen.',
    'System (C1)'
  )
ON CONFLICT (invoice_number) DO NOTHING;