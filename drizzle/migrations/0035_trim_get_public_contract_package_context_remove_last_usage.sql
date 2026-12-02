DROP FUNCTION IF EXISTS public.get_public_contract_package_context(uuid);

CREATE OR REPLACE FUNCTION public.get_public_contract_package_context(p_contract_id uuid)
RETURNS TABLE(
  contract_id uuid,
  contract_created_at timestamp with time zone,
  package_tier text,
  lead_created_at timestamp with time zone,
  lead_credentials_sent_at timestamp with time zone,
  qodia_invoice_count_total integer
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
    l.qodia_invoice_count_total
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