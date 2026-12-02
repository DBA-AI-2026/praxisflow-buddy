-- 1. Eindeutiger Teilindex auf commission_payouts für contract_signup je Vertrag & Rolle
CREATE UNIQUE INDEX IF NOT EXISTS commission_payouts_uniq_contract_role_signup
  ON public.commission_payouts (contract_id, commission_role)
  WHERE payout_trigger = 'contract_signup';

-- 2. Versandprotokoll für monatliche Provisionsberichte
CREATE TABLE IF NOT EXISTS public.commission_report_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_month text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('scheduled', 'test', 'manual')),
  recipients text[] NOT NULL DEFAULT '{}'::text[],
  total_amount numeric NOT NULL DEFAULT 0,
  row_count integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('sent', 'error', 'skipped')),
  reason text,
  error_message text,
  triggered_by uuid,
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_commission_report_log_period_mode
  ON public.commission_report_log (period_month, mode, status);

GRANT SELECT ON public.commission_report_log TO authenticated;
GRANT ALL ON public.commission_report_log TO service_role;

ALTER TABLE public.commission_report_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins and fibu can read commission_report_log" ON public.commission_report_log;
CREATE POLICY "Admins and fibu can read commission_report_log"
  ON public.commission_report_log
  FOR SELECT
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'fibu')
  );

-- 3. Standard-Empfänger für den monatlichen Provisionsbericht
INSERT INTO public.app_settings (key, value)
VALUES (
  'commission_report_settings',
  jsonb_build_object('recipients', jsonb_build_array('personal@carecapital.de'))
)
ON CONFLICT (key) DO NOTHING;

-- 4. Phase 1: 11 freigegebene Nachzahlungen (Summe 618,52 €)
INSERT INTO public.commission_payouts (
  sales_partner_id,
  sales_partner_name,
  contract_id,
  invoice_id,
  product_name,
  commission_type,
  commission_rate,
  commission_amount,
  commission_base_amount,
  commission_rule_version,
  period_month,
  status,
  commission_role,
  payout_trigger,
  contract_start_date
)
VALUES
  -- Michael Clement – Elisabeth Freitag (HFX-I01030) – usage_revenue (10 %)
  ('2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'Michael Clement', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'e0c4a529-b297-41ef-afca-71910a2fae8b', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'prozent', 10, 3.07, 30.69, 'NACHZAHLUNG-2026-11-30', '2026-05', 'pending', 'ad', 'usage_revenue', '2026-03-05'),
  ('2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'Michael Clement', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', '62056ec1-6fa6-4289-b681-889c14877e0d', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'prozent', 10, 1.88, 18.81, 'NACHZAHLUNG-2026-11-30', '2026-06', 'pending', 'ad', 'usage_revenue', '2026-03-05'),
  ('2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'Michael Clement', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'b53d15a2-a88f-4003-b7c8-d48f5f635509', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'prozent', 10, 3.47, 34.65, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'usage_revenue', '2026-03-05'),
  ('2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'Michael Clement', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', '8c393836-d6be-4913-94a3-364700f19c4b', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'prozent', 10, 6.04, 60.39, 'NACHZAHLUNG-2026-11-30', '2026-08', 'pending', 'ad', 'usage_revenue', '2026-03-05'),
  ('2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'Michael Clement', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'afb9d6fd-2648-451f-9c9a-26fc09bbc14e', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'prozent', 10, 4.06, 40.59, 'NACHZAHLUNG-2026-11-30', '2026-03', 'pending', 'ad', 'usage_revenue', '2026-03-05'),
  -- Karsten Kuchenbecker – contract_signup (100 € fest)
  ('008e96f9-1dab-47f6-a44a-bac0ef26310e', 'Karsten Kuchenbecker', '2262f0a8-0de3-4761-a02b-9970979b081e', '69d748fa-c717-4ec9-a846-746f1af2f12e', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'contract_signup', '2026-06-29'),
  ('008e96f9-1dab-47f6-a44a-bac0ef26310e', 'Karsten Kuchenbecker', '3342e846-ca5e-446d-a5f9-882a5c14000f', '82a18521-8dbe-48e2-b811-84d3652fd018', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'contract_signup', '2026-07-07'),
  ('008e96f9-1dab-47f6-a44a-bac0ef26310e', 'Karsten Kuchenbecker', 'c39665eb-2513-416b-a5f7-9cc31a0517c2', '214d12a7-3fa7-4074-bce0-eb91fba58bf1', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'contract_signup', '2026-06-30'),
  ('008e96f9-1dab-47f6-a44a-bac0ef26310e', 'Karsten Kuchenbecker', '999af04a-8476-484d-9a74-ed24b063e9a6', '09b0cbb5-b407-4999-ba61-8d523041f177', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-08', 'pending', 'ad', 'contract_signup', '2026-06-29'),
  ('008e96f9-1dab-47f6-a44a-bac0ef26310e', 'Karsten Kuchenbecker', 'b6fe3a7e-4175-4e4d-a58d-f095f35d8316', '007af88d-17f0-45da-a40e-3df3b532da3c', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'contract_signup', '2026-07-22'),
  -- Mario Hernandez – Wiesel-Yenerim (HFX-I01112) – contract_signup (100 € fest)
  ('82d4a01d-d35b-4566-aba7-5d55310e5c7a', 'Mario Hernandez', '2ae899ef-0a01-428d-91ac-826c70407934', 'a78396be-29b4-4f98-b8d1-5c16e3419206', 'HFX GOÄ - die KI für ihre Privatabrechnung', 'festbetrag', 100, 100.00, 100.00, 'NACHZAHLUNG-2026-11-30', '2026-07', 'pending', 'ad', 'contract_signup', '2026-06-24')
ON CONFLICT DO NOTHING;

-- 5. Zugehörige 11 FiBu-Vorfälle (analog Abrechnungsmotor: internal_sales_bonus_reference, draft/open)
INSERT INTO public.fibu_events (
  event_type,
  source_module,
  source_reference_id,
  contract_id,
  customer_id,
  product_name,
  period_start,
  period_end,
  amount_net,
  tax_amount,
  amount_gross,
  currency,
  commission_type,
  commission_base_amount,
  commission_rate,
  commission_amount,
  commission_rule_version,
  beneficiary_type,
  beneficiary_id,
  status,
  export_status,
  description,
  created_by,
  metadata
)
VALUES
  ('internal_sales_bonus_reference', 'commission_payouts', 'e0c4a529-b297-41ef-afca-71910a2fae8b:ad-usage', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'd713f89c-c6f3-4f49-9e26-883c7e50b622', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-05-01', '2026-05-31', 3.07, 0, 3.07, 'EUR', 'prozent', 30.69, 10, 3.07, 'NACHZAHLUNG-2026-11-30', 'ad', '2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'draft', 'open', 'AD-Verbrauchsbonus Michael Clement – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-05 (3.07 €)', NULL, '{"invoice_id":"e0c4a529-b297-41ef-afca-71910a2fae8b","invoice_number":"RE-2026-0014","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-05","payout_trigger":"usage_revenue","usage_net_amount":30.69,"hfx_customer_number":"HFX-I01030","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '62056ec1-6fa6-4289-b681-889c14877e0d:ad-usage', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'd713f89c-c6f3-4f49-9e26-883c7e50b622', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-06-01', '2026-06-30', 1.88, 0, 1.88, 'EUR', 'prozent', 18.81, 10, 1.88, 'NACHZAHLUNG-2026-11-30', 'ad', '2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'draft', 'open', 'AD-Verbrauchsbonus Michael Clement – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-06 (1.88 €)', NULL, '{"invoice_id":"62056ec1-6fa6-4289-b681-889c14877e0d","invoice_number":"RE-2026-0018","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-06","payout_trigger":"usage_revenue","usage_net_amount":18.81,"hfx_customer_number":"HFX-I01030","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', 'b53d15a2-a88f-4003-b7c8-d48f5f635509:ad-usage', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'd713f89c-c6f3-4f49-9e26-883c7e50b622', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 3.47, 0, 3.47, 'EUR', 'prozent', 34.65, 10, 3.47, 'NACHZAHLUNG-2026-11-30', 'ad', '2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'draft', 'open', 'AD-Verbrauchsbonus Michael Clement – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (3.47 €)', NULL, '{"invoice_id":"b53d15a2-a88f-4003-b7c8-d48f5f635509","invoice_number":"RE-2026-0031","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"usage_revenue","usage_net_amount":34.65,"hfx_customer_number":"HFX-I01030","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '8c393836-d6be-4913-94a3-364700f19c4b:ad-usage', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'd713f89c-c6f3-4f49-9e26-883c7e50b622', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-08-01', '2026-08-31', 6.04, 0, 6.04, 'EUR', 'prozent', 60.39, 10, 6.04, 'NACHZAHLUNG-2026-11-30', 'ad', '2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'draft', 'open', 'AD-Verbrauchsbonus Michael Clement – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-08 (6.04 €)', NULL, '{"invoice_id":"8c393836-d6be-4913-94a3-364700f19c4b","invoice_number":"RE-2026-0045","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-08","payout_trigger":"usage_revenue","usage_net_amount":60.39,"hfx_customer_number":"HFX-I01030","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', 'afb9d6fd-2648-451f-9c9a-26fc09bbc14e:ad-usage', '9a5cc5f9-2067-431e-a505-9602dc93bc3f', 'd713f89c-c6f3-4f49-9e26-883c7e50b622', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-03-01', '2026-03-31', 4.06, 0, 4.06, 'EUR', 'prozent', 40.59, 10, 4.06, 'NACHZAHLUNG-2026-11-30', 'ad', '2a9ffe78-b997-461b-9302-7fa5b3073b5d', 'draft', 'open', 'AD-Verbrauchsbonus Michael Clement – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-03 (4.06 €)', NULL, '{"invoice_id":"afb9d6fd-2648-451f-9c9a-26fc09bbc14e","invoice_number":"RE-2026-0016","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-03","payout_trigger":"usage_revenue","usage_net_amount":40.59,"hfx_customer_number":"HFX-I01030","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '69d748fa-c717-4ec9-a846-746f1af2f12e:ad-signup', '2262f0a8-0de3-4761-a02b-9970979b081e', NULL, 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '008e96f9-1dab-47f6-a44a-bac0ef26310e', 'draft', 'open', 'AD-Signup-Bonus Karsten Kuchenbecker – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (100 €)', NULL, '{"invoice_id":"69d748fa-c717-4ec9-a846-746f1af2f12e","invoice_number":"RE-2026-0034","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01129","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '82a18521-8dbe-48e2-b811-84d3652fd018:ad-signup', '3342e846-ca5e-446d-a5f9-882a5c14000f', NULL, 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '008e96f9-1dab-47f6-a44a-bac0ef26310e', 'draft', 'open', 'AD-Signup-Bonus Karsten Kuchenbecker – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (100 €)', NULL, '{"invoice_id":"82a18521-8dbe-48e2-b811-84d3652fd018","invoice_number":"RE-2026-0029","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01132","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '214d12a7-3fa7-4074-bce0-eb91fba58bf1:ad-signup', 'c39665eb-2513-416b-a5f7-9cc31a0517c2', NULL, 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '008e96f9-1dab-47f6-a44a-bac0ef26310e', 'draft', 'open', 'AD-Signup-Bonus Karsten Kuchenbecker – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (100 €)', NULL, '{"invoice_id":"214d12a7-3fa7-4074-bce0-eb91fba58bf1","invoice_number":"RE-2026-0040","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01136","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '09b0cbb5-b407-4999-ba61-8d523041f177:ad-signup', '999af04a-8476-484d-9a74-ed24b063e9a6', 'e4f0e708-2dff-464a-bbea-07c8fa3dfeac', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-08-01', '2026-08-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '008e96f9-1dab-47f6-a44a-bac0ef26310e', 'draft', 'open', 'AD-Signup-Bonus Karsten Kuchenbecker – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-08 (100 €)', NULL, '{"invoice_id":"09b0cbb5-b407-4999-ba61-8d523041f177","invoice_number":"RE-2026-0050","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-08","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01128","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', '007af88d-17f0-45da-a40e-3df3b532da3c:ad-signup', 'b6fe3a7e-4175-4e4d-a58d-f095f35d8316', 'cbd0da06-661a-4871-bb52-053c0bea4f7e', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '008e96f9-1dab-47f6-a44a-bac0ef26310e', 'draft', 'open', 'AD-Signup-Bonus Karsten Kuchenbecker – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (100 €)', NULL, '{"invoice_id":"007af88d-17f0-45da-a40e-3df3b532da3c","invoice_number":"RE-2026-0030","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01137","backfill":"C5-2026-12"}'::jsonb),
  ('internal_sales_bonus_reference', 'commission_payouts', 'a78396be-29b4-4f98-b8d1-5c16e3419206:ad-signup', '2ae899ef-0a01-428d-91ac-826c70407934', 'ba43e150-90d1-4355-bba6-89afaee7e24d', 'HFX GOÄ - die KI für ihre Privatabrechnung', '2026-07-01', '2026-07-31', 100.00, 0, 100.00, 'EUR', 'festbetrag', 100.00, 100, 100.00, 'NACHZAHLUNG-2026-11-30', 'ad', '82d4a01d-d35b-4566-aba7-5d55310e5c7a', 'draft', 'open', 'AD-Signup-Bonus Mario Hernandez – HFX GOÄ - die KI für ihre Privatabrechnung – 2026-07 (100 €)', NULL, '{"invoice_id":"a78396be-29b4-4f98-b8d1-5c16e3419206","invoice_number":"RE-2026-0041","commission_rule_version":"NACHZAHLUNG-2026-11-30","period_month":"2026-07","payout_trigger":"contract_signup","hfx_customer_number":"HFX-I01112","backfill":"C5-2026-12"}'::jsonb)
ON CONFLICT (source_reference_id, event_type)
  WHERE (source_reference_id IS NOT NULL AND correction_of_event_id IS NULL)
DO NOTHING;