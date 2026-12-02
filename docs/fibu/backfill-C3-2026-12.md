# Auftrag C3 – Dokumentation Nachtrag `C3-2026-12` & Zeitplan-Bestand

- **Ausführungszeitpunkt (UTC):** `2026-12-02T08:34:49Z`
- **Kennzeichnung in `fibu_events.metadata`:** `backfill = 'C3-2026-12'`
- **Unberührt gelassen:** `auto-invoice`, unverknüpfter 0-€-Zahlungsentwurf `in_1TYk8r50U5wLsXk2rxEOkmHD`, fehlende `contracts.customer_id` bei einzelnen Altverträgen.

---

## 1. Genau ausgeführtes SQL (47 Vorfälle & 6 Verknüpfungen)

```sql
WITH missing_invoices AS (
  SELECT
    i.id,
    i.invoice_number,
    i.invoice_date,
    i.contract_id,
    i.customer_number,
    i.billing_period_month,
    i.stripe_invoice_id,
    ROUND(i.net_amount::numeric, 2) AS net_amount,
    ROUND(i.tax_amount::numeric, 2) AS tax_amount,
    ROUND(i.gross_amount::numeric, 2) AS gross_amount,
    c.customer_id AS contract_customer_id,
    c.product_name AS contract_product_name,
    COALESCE(c.hfx_customer_number, i.customer_number) AS hfx_customer_number,
    COALESCE(c.base_fee_waived, false) AS waiver_active,
    CASE
      WHEN i.billing_period_month ~ '^\d{4}-\d{2}$' THEN to_date(i.billing_period_month || '-01', 'YYYY-MM-DD')
      ELSE date_trunc('month', i.invoice_date)::date
    END AS p_start,
    CASE
      WHEN i.billing_period_month ~ '^\d{4}-\d{2}$' THEN (to_date(i.billing_period_month || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date
      ELSE (date_trunc('month', i.invoice_date) + interval '1 month' - interval '1 day')::date
    END AS p_end,
    EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(i.positions, '[]'::jsonb)) elem
      WHERE (elem->>'description') ILIKE '%Grundgebühr%'
         OR (elem->>'description') ILIKE '%Schnittstelle%'
    ) AS has_base_position
  FROM public.invoices i
  LEFT JOIN public.contracts c ON c.id = i.contract_id
  WHERE i.document_type = 'rechnung'
    AND NOT EXISTS (
      SELECT 1 FROM public.fibu_events fe
      WHERE fe.source_module = 'invoices'
        AND fe.event_type IN ('invoice_base_fee_created', 'invoice_usage_created')
        AND (
          fe.source_reference_id = i.id::text
          OR fe.source_reference_id = i.id::text || ':usage'
          OR fe.metadata->>'invoice_id' = i.id::text
        )
    )
),
ins_base AS (
  INSERT INTO public.fibu_events (
    event_type,
    source_module,
    source_reference_id,
    contract_id,
    customer_id,
    product_name,
    period_start,
    period_end,
    occurred_at,
    amount_net,
    tax_amount,
    amount_gross,
    currency,
    status,
    export_status,
    description,
    created_by,
    metadata
  )
  SELECT
    'invoice_base_fee_created',
    'invoices',
    mi.id::text,
    mi.contract_id,
    mi.contract_customer_id,
    mi.contract_product_name,
    mi.p_start,
    mi.p_end,
    (mi.invoice_date::timestamp AT TIME ZONE 'UTC'),
    0.00,
    0.00,
    0.00,
    'EUR',
    'approved',
    'open',
    'Grundgebühr ' || mi.invoice_number || ' – ' || COALESCE(mi.contract_product_name, 'HFX GOÄ') || ' – ' || COALESCE(mi.billing_period_month, to_char(mi.invoice_date, 'YYYY-MM')) || CASE WHEN mi.waiver_active THEN ' (Waiver 0 €)' ELSE '' END,
    NULL,
    jsonb_build_object(
      'backfill', 'C3-2026-12',
      'invoice_id', mi.id,
      'invoice_number', mi.invoice_number,
      'contract_id', mi.contract_id,
      'hfx_customer_number', mi.hfx_customer_number,
      'stripe_invoice_id', mi.stripe_invoice_id,
      'period_month', mi.billing_period_month,
      'waiver_active', mi.waiver_active
    )
  FROM missing_invoices mi
  WHERE mi.has_base_position
  ON CONFLICT (source_reference_id, event_type)
    WHERE (source_reference_id IS NOT NULL AND correction_of_event_id IS NULL)
  DO NOTHING
  RETURNING id, source_reference_id
),
ins_usage AS (
  INSERT INTO public.fibu_events (
    event_type,
    source_module,
    source_reference_id,
    contract_id,
    customer_id,
    product_name,
    period_start,
    period_end,
    occurred_at,
    amount_net,
    tax_amount,
    amount_gross,
    currency,
    status,
    export_status,
    description,
    created_by,
    metadata
  )
  SELECT
    'invoice_usage_created',
    'invoices',
    mi.id::text || ':usage',
    mi.contract_id,
    mi.contract_customer_id,
    mi.contract_product_name,
    mi.p_start,
    mi.p_end,
    (mi.invoice_date::timestamp AT TIME ZONE 'UTC'),
    mi.net_amount,
    mi.tax_amount,
    mi.gross_amount,
    'EUR',
    'approved',
    'open',
    'Nutzungsgebühren ' || mi.invoice_number || ' – Geprüfte GOÄ-Rechnungen – ' || COALESCE(mi.billing_period_month, to_char(mi.invoice_date, 'YYYY-MM')),
    NULL,
    jsonb_build_object(
      'backfill', 'C3-2026-12',
      'invoice_id', mi.id,
      'invoice_number', mi.invoice_number,
      'contract_id', mi.contract_id,
      'hfx_customer_number', mi.hfx_customer_number,
      'stripe_invoice_id', mi.stripe_invoice_id,
      'period_month', mi.billing_period_month,
      'usage_net_amount', mi.net_amount
    )
  FROM missing_invoices mi
  WHERE mi.net_amount > 0
  ON CONFLICT (source_reference_id, event_type)
    WHERE (source_reference_id IS NOT NULL AND correction_of_event_id IS NULL)
  DO NOTHING
  RETURNING id, source_reference_id
)
UPDATE public.fibu_events storno
SET
  correction_of_event_id = orig.id,
  metadata = COALESCE(storno.metadata, '{}'::jsonb) || jsonb_build_object(
    'original_missing', false,
    'original_missing_resolved_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'original_missing_resolved_by', 'C3-2026-12'
  )
FROM ins_usage orig
WHERE (storno.metadata->>'original_missing')::boolean = true
  AND storno.correction_of_event_id IS NULL
  AND orig.source_reference_id = (storno.metadata->>'original_invoice_id') || ':usage';
```

---

## 2. Freigegebene Vorschau-Tabelle (47 Vorfälle aus 39 Rechnungen)

| # | Rechnungsdatum (`occurred_at`) | Rechnung | Status | Kundennr. | Kunde | `event_type` | Netto (€) | USt (€) | Brutto (€) | Hinweis |
|---:|---|---|---|---|---|---|---:|---:|---:|---|
| 1 | 2026-04-14 | RE-2026-0011 | storniert | HFX-I01070 | Peter Test | `invoice_usage_created` | 29,70 | 5,64 | 35,34 | Testrechnung, Storno-Link #1 |
| 2 | 2026-05-19 | RE-2026-0012 | storniert | HFX-I01070 | Peter Test | `invoice_usage_created` | 19,80 | 3,76 | 23,56 | Testrechnung, Storno-Link #2 |
| 3 | 2026-06-01 | RE-2026-0014 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 4 | 2026-06-01 | RE-2026-0014 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_usage_created` | 30,69 | 5,83 | 36,52 | |
| 5 | 2026-06-01 | RE-2026-0015 | versendet | HFX-I01070 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 6 | 2026-07-01 | RE-2026-0017 | versendet | HFX-I01070-02 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 7 | 2026-07-01 | RE-2026-0018 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 8 | 2026-07-01 | RE-2026-0018 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_usage_created` | 18,81 | 3,57 | 22,38 | |
| 9 | 2026-07-01 | RE-2026-0019 | storniert | HFX-I01130 | HNO-Praxis Eidelstedter Platz GbR | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 10 | 2026-07-01 | RE-2026-0019 | storniert | HFX-I01130 | HNO-Praxis Eidelstedter Platz GbR | `invoice_usage_created` | 191,07 | 36,30 | 227,37 | Storno-Link #3 |
| 11 | 2026-07-01 | RE-2026-0020 | storniert | HFX-I01079 | Dr. Frauke Wiegand-Pape | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 12 | 2026-07-01 | RE-2026-0020 | storniert | HFX-I01079 | Dr. Frauke Wiegand-Pape | `invoice_usage_created` | 150,48 | 28,59 | 179,07 | Storno-Link #4 |
| 13 | 2026-07-01 | RE-2026-0021 | versendet | HFX-I01070-03 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 14 | 2026-07-01 | RE-2026-0022 | storniert | HFX-I01101 | Dr. Andreas Hegelmaier | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 15 | 2026-07-01 | RE-2026-0022 | storniert | HFX-I01101 | Dr. Andreas Hegelmaier | `invoice_usage_created` | 156,42 | 29,72 | 186,14 | `customer_id = NULL`, Storno-Link #5 |
| 16 | 2026-07-01 | RE-2026-0023 | versendet | HFX-I01070-04 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 17 | 2026-07-01 | RE-2026-0024 | versendet | HFX-I01070 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 18 | 2026-08-01 | RE-2026-0028 | versendet | HFX-I01070-02 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 19 | 2026-08-01 | RE-2026-0029 | ohne_versand | HFX-I01132 | Thorben Hintze | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 20 | 2026-08-01 | RE-2026-0030 | ohne_versand | HFX-I01137 | Jannik Schweim-Günther | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 21 | 2026-08-01 | RE-2026-0031 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 22 | 2026-08-01 | RE-2026-0031 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_usage_created` | 34,65 | 6,58 | 41,23 | |
| 23 | 2026-08-01 | RE-2026-0033 | ohne_versand | HFX-I01130 | HNO-Praxis Eidelstedter Platz GbR | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 24 | 2026-08-01 | RE-2026-0034 | storniert | HFX-I01129 | Pawel Bralla | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 25 | 2026-08-01 | RE-2026-0034 | storniert | HFX-I01129 | Pawel Bralla | `invoice_usage_created` | 105,93 | 20,13 | 126,06 | `customer_id = NULL`, Storno-Link #6 |
| 26 | 2026-08-01 | RE-2026-0035 | versendet | HFX-I01070-01 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 27 | 2026-08-01 | RE-2026-0036 | versendet | HFX-I01070-04 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 28 | 2026-08-01 | RE-2026-0037 | ohne_versand | HFX-I01070 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 29 | 2026-08-01 | RE-2026-0038 | versendet | HFX-I01070-03 | Peter Test | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Standort 0 € |
| 30 | 2026-08-01 | RE-2026-0039 | ohne_versand | HFX-I01101 | Dr. Andreas Hegelmaier | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 31 | 2026-08-01 | RE-2026-0040 | ohne_versand | HFX-I01136 | Lennart Gutke | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 32 | 2026-08-01 | RE-2026-0041 | ohne_versand | HFX-I01112 | Timur Wiesel-Yenerim | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 33 | 2026-09-01 | RE-2026-0043 | ohne_versand | HFX-I01132 | Thorben Hintze | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 34 | 2026-09-01 | RE-2026-0044 | ohne_versand | HFX-I01137 | Jannik Schweim-Günther | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 35 | 2026-09-01 | RE-2026-0045 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | Waiver 0 € |
| 36 | 2026-09-01 | RE-2026-0045 | bezahlt | HFX-I01030 | Elisabeth Freitag | `invoice_usage_created` | 60,39 | 11,47 | 71,86 | |
| 37 | 2026-09-01 | RE-2026-0046 | ohne_versand | HFX-I01079 | Dr. Frauke Wiegand-Pape | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 38 | 2026-09-01 | RE-2026-0047 | ohne_versand | HFX-I01130 | HNO-Praxis Eidelstedter Platz GbR | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 39 | 2026-09-01 | RE-2026-0048 | ohne_versand | HFX-I01129 | Pawel Bralla | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 40 | 2026-09-01 | RE-2026-0049 | ohne_versand | HFX-I01129 | Pawel Bralla | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 41 | 2026-09-01 | RE-2026-0050 | ohne_versand | HFX-I01128 | Michael Scheel | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 42 | 2026-09-01 | RE-2026-0051 | ohne_versand | HFX-I01101 | Dr. Andreas Hegelmaier | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 43 | 2026-09-01 | RE-2026-0052 | ohne_versand | HFX-I01136 | Lennart Gutke | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 44 | 2026-09-01 | RE-2026-0053 | ohne_versand | HFX-I01112 | Timur Wiesel-Yenerim | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 45 | 2026-09-01 | RE-2026-0054 | ohne_versand | HFX-I01112 | Timur Wiesel-Yenerim | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | |
| 46 | 2026-09-15 | RE-2026-0055 | ohne_versand | HFX-I01129 | Pawel Bralla | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |
| 47 | 2026-09-15 | RE-2026-0056 | ohne_versand | HFX-I01101 | Dr. Andreas Hegelmaier | `invoice_base_fee_created` | 0,00 | 0,00 | 0,00 | `customer_id = NULL` |

**Summe Nachtrag:** **47 Vorfälle** (37 × `invoice_base_fee_created`, 10 × `invoice_usage_created`) | Netto **797,94 €** | USt **151,59 €** | Brutto **949,53 €**

### Monatssummen (Erlös-Vorfälle in `fibu_events`, nach `occurred_at`)

| Monat | Vorher (Anz.) | Vorher Netto (€) | Nachtrag C3 (Anz. Base/Usage) | Nachtrag Netto (€) | Nachtrag USt (€) | Nachtrag Brutto (€) | Nachher (Anz.) | Nachher Netto (€) | Nachher Brutto (€) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-04 | 2 | 0,00 | 1 (0 / 1) | 29,70 | 5,64 | 35,34 | 3 | 29,70 | 35,34 |
| 2026-05 | 1 | 39,60 | 1 (0 / 1) | 19,80 | 3,76 | 23,56 | 2 | 59,40 | 70,68 |
| 2026-06 | 1 | 40,59 | 3 (2 / 1) | 30,69 | 5,83 | 36,52 | 4 | 71,28 | 84,82 |
| 2026-07 | 0 | 0,00 | 12 (8 / 4) | 516,78 | 98,18 | 614,96 | 12 | 516,78 | 614,96 |
| 2026-08 | 4 | 52,47 | 15 (13 / 2) | 140,58 | 26,71 | 167,29 | 19 | 193,05 | 229,73 |
| 2026-09 | 0 | 0,00 | 15 (14 / 1) | 60,39 | 11,47 | 71,86 | 15 | 60,39 | 71,86 |
| 2026-10 | 17 | 208,89 | 0 | 0,00 | 0,00 | 0,00 | 17 | 208,89 | 248,58 |
| 2026-11 | 19 | 506,88 | 0 | 0,00 | 0,00 | 0,00 | 19 | 506,88 | 603,19 |
| 2026-12 | 23 | −502,92 | 0 | 0,00 | 0,00 | 0,00 | 23 | −502,92 | −598,47 |
| **Gesamt** | **67** | **345,51** | **47 (37 / 10)** | **797,94** | **151,59** | **949,53** | **114** | **1.143,45** | **1.360,69** |

### Verknüpfte Storno-Gegenbuchungen (6 Stück)

| # | Storno-Event-ID | Stornobeleg | Originalrechnung | Gegenbuchung Netto (€) | Verknüpftes Original (`correction_of_event_id`) | Original Netto (€) | Saldo (€) | `original_missing` | `resolved_at` |
|---:|---|---|---|---:|---|---:|---:|---|---|
| 1 | `f9dcafb2-9ce8-46ac-9891-508221e24d9b` | RE-2026-0096 | RE-2026-0011 | −29,70 | `44ee9f8a-01c2-401c-a6b2-c8b3d801f7ac` | +29,70 | 0,00 | `false` | `2026-12-02T08:34:49Z` |
| 2 | `7522cf8e-4664-4ec9-8083-9d8a81189c8b` | RE-2026-0097 | RE-2026-0012 | −19,80 | `653bbbf3-da5b-47ac-8648-07efb8166421` | +19,80 | 0,00 | `false` | `2026-12-02T08:34:49Z` |
| 3 | `e65d439d-0116-49c7-b446-69150161f957` | RE-2026-0098 | RE-2026-0019 | −191,07 | `e233eeeb-2ce5-4685-a114-e861e4614983` | +191,07 | 0,00 | `false` | `2026-12-02T08:34:49Z` |
| 4 | `513b6b18-a292-4035-b0ad-0b320c32fca8` | RE-2026-0099 | RE-2026-0020 | −150,48 | `2cd9ebe0-cd0b-4062-b497-8e2e232580ce` | +150,48 | 0,00 | `false` | `2026-12-02T08:34:49Z` |
| 5 | `796a5e9b-4f05-4176-8682-daddd3933295` | RE-2026-0100 | RE-2026-0022 | −156,42 | `593a316b-eed2-41cd-88cf-de4e4da2fc93` | +156,42 | 0,00 | `false` | `2026-12-02T08:34:49Z` |
| 6 | `f0c7b1a0-b402-4650-9c77-ac7c57ed8ba8` | RE-2026-0101 | RE-2026-0034 | −105,93 | `4edba770-1f41-4385-98d7-577b57e0c946` | +105,93 | 0,00 | `false` | `2026-12-02T08:34:49Z` |

---

## 3. Ergebnis der Abnahme (`2026-12-02`)

| Prüfkriterium | Soll | Ist |
|---|---:|---:|
| Rechnungen ohne Erlös-Vorfall | 0 | **0** |
| Bezahlte/erstattete Rechnungen ohne Zahlungsvorfall | 0 | **0** |
| Storno-Gegenbuchungen ohne Original / offenes `original_missing` | 0 | **0** |
| Summe Erlös-Vorfälle 2026 in `fibu_events` (114 Vorfälle) | 1.143,45 € netto | **1.143,45 € netto** |
| Beleg-Saldo 2026 in `invoices` (84 Rechnungen + 7 Stornorechnungen) | 1.143,45 € netto | **1.143,45 € netto** |
| Differenz `invoices` vs. `fibu_events` | 0,00 € | **0,00 €** |

---

## 4. Bestand der geplanten Jobs (`cron.job`, Stand `2026-12-02`)

Abgerufen über die Plattform-Zeitplanliste (direkte `SELECT`-Abfragen auf `cron.job` sind auf der Plattform gesperrt):

| `jobname` | `schedule` | `active` | Verwaltung / Ziel |
|---|---|---:|---|
| `demo-reminder-daily` | `0 8 * * *` | `false` | Bestands-Job (deaktiviert) |
| `salesforce-auto-sync-12h` | `0 */12 * * *` | `true` | Bestands-Job |
| `auto-invoice-monthly` | `0 6 1 * *` | `true` | Bestands-Job |
| `qodia-auto-usage-sync-daily` | `0 4 * * *` | `true` | Bestands-Job |
| `qodia-status-sync-daily` | `30 4 * * *` | `true` | Bestands-Job |
| `qodia-auto-usage-sync-current-daily` | `0 5 * * *` | `true` | Bestands-Job |
| `qodia-lead-usage-sync-daily` | `30 5 * * *` | `true` | Bestands-Job |
| `contract-lifecycle-sweep-daily` | `0 12 * * *` | `true` | Verwalteter HTTP-Zeitplan → `contract-lifecycle-sweep` (Body `{}`) |
| `fibu-completeness-check-monthly` | `0 7 1 * *` | `true` | Verwalteter HTTP-Zeitplan → `fibu-completeness-check` (Body `{}`) |

> **Hinweis zu Migrationen für verwaltete Zeitpläne:** `contract-lifecycle-sweep-daily` und `fibu-completeness-check-monthly` nutzen die verwaltete Plattform-Authentifizierung (`authenticateCronRequest`). Verwaltete HTTP-Zeitpläne dürfen aus Sicherheitsgründen nicht per SQL-Migration (`cron.schedule`) angelegt werden, da Zugangsdaten/Schlüssel nicht in Migrationen gehören und die Plattform die Authentifizierung selbst verwaltet. Beide Jobs sind aktiv eingerichtet und hier vollständig dokumentiert.