-- 1. Bestehende automatisch erzeugte 0-€-Entwürfe auf 'ohne_versand' umstellen
UPDATE public.invoices
SET status = 'ohne_versand'
WHERE status = 'entwurf'
  AND gross_amount = 0
  AND created_by IS NULL
  AND billing_period_month IS NOT NULL
  AND email_sent_at IS NULL;

-- 2. Erlaubte Rechnungsstatus technisch absichern
ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_status_check;

ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_status_check
  CHECK (status IN ('entwurf', 'versendet', 'bezahlt', 'zahlung_fehlgeschlagen', 'ohne_versand', 'storniert'));