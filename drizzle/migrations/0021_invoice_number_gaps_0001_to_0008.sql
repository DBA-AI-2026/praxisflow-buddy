-- Nachtrag C1: Dokumentierte Nummernlücken RE-2026-0001 bis RE-2026-0008 (Einrichtung & Tests vor 01.04.2026)
INSERT INTO public.invoice_number_gaps (invoice_number, period_description, reason, recorded_by_label)
VALUES
  (
    'RE-2026-0001',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0002',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0003',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0004',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0005',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0006',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0007',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  ),
  (
    'RE-2026-0008',
    'Vor 01.04.2026 (Einrichtung & Tests)',
    'Vor dem ersten produktiven Rechnungslauf (01.04.2026) bei Einrichtung und Tests verbraucht. Kein Beleg vorhanden, an keinen Kunden versendet, kein Zahlungsvorgang. Einziger Stripe-Vorgang aus diesem Zeitraum: interne Testrechnung über 0,00 € vom 27.03.2026 an die Geschäftsführung (Stripe MYMT4WNR-0001).',
    'System (C1)'
  )
ON CONFLICT (invoice_number) DO NOTHING;