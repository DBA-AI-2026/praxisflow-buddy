-- Phase 1 (C2): Neue Spalten für Stornobelege und Erstattungen auf public.invoices
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS document_type text NOT NULL DEFAULT 'rechnung',
  ADD COLUMN IF NOT EXISTS cancels_invoice_id uuid REFERENCES public.invoices(id),
  ADD COLUMN IF NOT EXISTS storno_reason text,
  ADD COLUMN IF NOT EXISTS refunded_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS refund_reference text;

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_document_type_check;

ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_document_type_check
  CHECK (document_type IN ('rechnung', 'stornorechnung'));

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_storno_fields_check;

ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_storno_fields_check
  CHECK (
    (document_type = 'rechnung' AND cancels_invoice_id IS NULL)
    OR (
      document_type = 'stornorechnung'
      AND cancels_invoice_id IS NOT NULL
      AND storno_reason IS NOT NULL
      AND btrim(storno_reason) <> ''
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_cancels_invoice_id
  ON public.invoices (cancels_invoice_id)
  WHERE cancels_invoice_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invoices_storno_open_refunds
  ON public.invoices (status, refunded_at)
  WHERE status = 'storniert';