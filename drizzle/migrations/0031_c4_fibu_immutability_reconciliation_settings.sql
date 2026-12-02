-- Phase 1: Immutability & no-delete trigger on public.fibu_events
CREATE OR REPLACE FUNCTION public.guard_fibu_events_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Löschen von FiBu-Vorfällen ist nicht zulässig. Korrekturen erfolgen ausschließlich über neue Gegenbuchungen mit correction_of_event_id.';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.export_status = 'exported' THEN
    RAISE EXCEPTION 'Exportierte FiBu-Vorfälle sind unveränderbar (Event %). Korrekturen erfolgen ausschließlich über neue Gegenbuchungen mit correction_of_event_id.', OLD.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_fibu_events_immutability ON public.fibu_events;
CREATE TRIGGER trg_guard_fibu_events_immutability
  BEFORE UPDATE OR DELETE ON public.fibu_events
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_fibu_events_immutability();

-- Phase 2: FiBu-Abgleich auf fibu_events (Erlös-Vorfälle inkl. Storno-Gegenbuchungen, ohne customer_revenues)
CREATE OR REPLACE VIEW public.v_combined_fibu_reconciliation AS
SELECT
  i.id AS record_id,
  i.invoice_number AS record_number,
  i.invoice_date AS record_date,
  i.customer_name,
  i.customer_number,
  i.contract_id,
  i.net_amount AS source_net,
  i.tax_amount AS source_tax,
  i.gross_amount AS source_gross,
  i.status AS source_status,
  i.created_at AS source_created_at,
  'invoices'::text AS data_source,
  false AS is_legacy,
  COALESCE(fe.fibu_event_count, 0) AS fibu_event_count,
  fe.fibu_net_total,
  fe.fibu_tax_total,
  fe.fibu_gross_total,
  fe.fibu_event_types,
  CASE
    WHEN COALESCE(fe.fibu_event_count, 0) = 0 THEN 'missing'::text
    WHEN abs(i.net_amount - COALESCE(fe.fibu_net_total, 0::numeric)) > 0.01
      OR abs(i.gross_amount - COALESCE(fe.fibu_gross_total, 0::numeric)) > 0.01
    THEN 'amount_mismatch'::text
    ELSE 'ok'::text
  END AS reconciliation_status,
  i.net_amount - COALESCE(fe.fibu_net_total, 0::numeric) AS delta_net,
  i.gross_amount - COALESCE(fe.fibu_gross_total, 0::numeric) AS delta_gross
FROM public.invoices i
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS fibu_event_count,
    sum(f.amount_net) AS fibu_net_total,
    sum(f.tax_amount) AS fibu_tax_total,
    sum(f.amount_gross) AS fibu_gross_total,
    array_agg(DISTINCT f.event_type) AS fibu_event_types
  FROM public.fibu_events f
  WHERE f.event_type IN ('invoice_base_fee_created', 'invoice_usage_created', 'invoice_created')
    AND (
      (
        i.cancels_invoice_id IS NULL
        AND f.correction_of_event_id IS NULL
        AND split_part(COALESCE(f.source_reference_id, ''), ':', 1) = i.id::text
      )
      OR (
        i.cancels_invoice_id IS NOT NULL
        AND f.correction_of_event_id IS NOT NULL
        AND (
          split_part(COALESCE(f.source_reference_id, ''), ':', 1) = i.id::text
          OR split_part(COALESCE(f.source_reference_id, ''), ':', 1) = i.cancels_invoice_id::text
        )
      )
    )
) fe ON true;

-- Phase 3: Default settings for monthly FiBu mail export
INSERT INTO public.app_settings (key, value)
VALUES (
  'fibu_export_settings',
  '{"recipient_email": "peters@carecapital.de", "locking_enabled": false}'::jsonb
)
ON CONFLICT (key) DO NOTHING;