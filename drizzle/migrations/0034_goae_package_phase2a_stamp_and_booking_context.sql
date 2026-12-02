UPDATE public.contracts
SET
  package_tier = 'basis',
  package_price_net = 29,
  package_included_units = 25,
  package_overage_unit_price = 0.99,
  overage_price_cap = 0.99,
  package_effective_from = DATE '2027-01-01'
WHERE status = 'aktiv'
  AND product_name = 'HFX GOÄ - die KI für ihre Privatabrechnung'
  AND hfx_customer_number IN (
    'HFX-I01030',
    'HFX-I01079',
    'HFX-I01095',
    'HFX-I01101',
    'HFX-I01112',
    'HFX-I01128',
    'HFX-I01129',
    'HFX-I01132',
    'HFX-I01136',
    'HFX-I01137',
    'HFX-I01187'
  );

CREATE OR REPLACE FUNCTION public.get_public_contract_package_context(p_contract_id uuid)
RETURNS TABLE(
  contract_id uuid,
  contract_created_at timestamp with time zone,
  package_tier text,
  lead_created_at timestamp with time zone,
  lead_credentials_sent_at timestamp with time zone,
  qodia_invoice_count_total integer,
  qodia_last_usage_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    c.id AS contract_id,
    c.created_at AS contract_created_at,
    c.package_tier,
    l.created_at AS lead_created_at,
    l.credentials_sent_at AS lead_credentials_sent_at,
    l.qodia_invoice_count_total,
    l.qodia_last_usage_at
  FROM public.contracts c
  LEFT JOIN public.leads l
    ON l.hfx_customer_number = c.hfx_customer_number
  WHERE c.id = p_contract_id
    AND c.status = 'eingegangen'
  ORDER BY l.created_at DESC NULLS LAST
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_contract_package_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_contract_package_context(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.get_public_contract_package_context(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_contract_package_context(uuid) TO service_role;