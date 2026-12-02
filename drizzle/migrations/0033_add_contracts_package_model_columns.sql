ALTER TABLE public.contracts
  ADD COLUMN package_tier TEXT NULL,
  ADD COLUMN package_price_net NUMERIC NULL,
  ADD COLUMN package_included_units INTEGER NULL,
  ADD COLUMN package_overage_unit_price NUMERIC NULL,
  ADD COLUMN package_effective_from DATE NULL,
  ADD COLUMN overage_price_cap NUMERIC NULL;

ALTER TABLE public.contracts
  ADD CONSTRAINT contracts_package_tier_check
    CHECK (package_tier IS NULL OR package_tier IN ('basis', 'pro', 'max')),
  ADD CONSTRAINT contracts_package_price_net_check
    CHECK (package_price_net IS NULL OR package_price_net >= 0),
  ADD CONSTRAINT contracts_package_included_units_check
    CHECK (package_included_units IS NULL OR package_included_units >= 0),
  ADD CONSTRAINT contracts_package_overage_unit_price_check
    CHECK (package_overage_unit_price IS NULL OR package_overage_unit_price >= 0),
  ADD CONSTRAINT contracts_overage_price_cap_check
    CHECK (overage_price_cap IS NULL OR overage_price_cap >= 0);

COMMENT ON COLUMN public.contracts.package_tier IS 'HFX GOAE Paketstufe: basis, pro oder max (NULL = kein Paketmodell aktiv).';
COMMENT ON COLUMN public.contracts.package_price_net IS 'Monatlicher Paket-Nettopreis in EUR.';
COMMENT ON COLUMN public.contracts.package_included_units IS 'Im Paket enthaltene monatliche Nutzungseinheiten.';
COMMENT ON COLUMN public.contracts.package_overage_unit_price IS 'Nettopreis je zusaetzlicher Einheit ueber den Inklusiv-Einheiten.';
COMMENT ON COLUMN public.contracts.package_effective_from IS 'Datum, ab dem das Paketmodell fuer diesen Vertrag gilt.';
COMMENT ON COLUMN public.contracts.overage_price_cap IS 'Besitzstand-Preisdeckel je zusaetzlicher Einheit (z. B. 0.99 fuer Bestandskunden).';