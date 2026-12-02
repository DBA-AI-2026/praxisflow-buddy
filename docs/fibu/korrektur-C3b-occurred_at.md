# Auftrag C3b – Korrektur `occurred_at` vor erstem FiBu-Export

- **Ausführungszeitpunkt (UTC):** `2026-12-02T08:59:55Z`
- **Grund:** Soll-Versteuerung: Erlösdatum = Rechnungsdatum
- **Betroffene Vorfälle:** 2 Original-Erlös-Vorfälle zu `RE-2026-0032` (`export_status = 'open'`, entstanden über den alten Retry-Pfad am 04.08.2026)
- **Unberührt:** Die 7 Storno-Gegenbuchungen bleiben unverändert (Klärung durch FiBu folgt separat).

---

## 1. Ausgeführtes SQL

```sql
UPDATE public.fibu_events
SET
  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
    'occurred_at_corrected_from', to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'occurred_at_correction_reason', 'Soll-Versteuerung: Erlösdatum = Rechnungsdatum',
    'occurred_at_corrected_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  ),
  occurred_at = TIMESTAMPTZ '2026-08-01 00:00:00+00'
WHERE id IN (
  'eb43d589-71e2-4b77-a16a-dcf7ee8d14e0',
  'aede1dee-9739-4dc9-ad97-6793a50d0401'
);
```

---

## 2. Liste vorher und nachher

| Event-ID | Rechnung | `event_type` | Netto (€) | Brutto (€) | `occurred_at` vorher (UTC) | `occurred_at` nachher (UTC) | `metadata.occurred_at_corrected_from` |
|---|---|---|---:|---:|---|---|---|
| `eb43d589-71e2-4b77-a16a-dcf7ee8d14e0` | RE-2026-0032 | `invoice_base_fee_created` | 0,00 | 0,00 | `2026-08-04 16:44:11.093021+00` | `2026-08-01 00:00:00+00` | `2026-08-04T16:44:11.093021Z` |
| `aede1dee-9739-4dc9-ad97-6793a50d0401` | RE-2026-0032 | `invoice_usage_created` | 52,47 | 62,44 | `2026-08-04 16:44:11.190127+00` | `2026-08-01 00:00:00+00` | `2026-08-04T16:44:11.190127Z` |