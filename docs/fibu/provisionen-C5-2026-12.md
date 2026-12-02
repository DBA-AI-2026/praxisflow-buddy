# C5 – Provisionen vollständig im System, Übersicht „Provisionssummen je AD“ und monatlicher Bericht

Ausgeführt am: 2026-12-02 (UTC)  
Migration: `drizzle/migrations/0032_c5_commissions_backfill_and_report_log.sql`

## Phase 1: Nachzahlungen & Eindeutigkeitsindex

- **Eindeutiger Teilindex**: `commission_payouts_uniq_contract_role_signup` auf `public.commission_payouts (contract_id, commission_role) WHERE payout_trigger = 'contract_signup'`.
- **11 Nachzahlungen** mit `commission_rule_version = 'NACHZAHLUNG-2026-11-30'` und `status = 'pending'` (Summe **618,52 €**):
  - Michael Clement (Elisabeth Freitag, `HFX-I01030`, `usage_revenue`, 10 %): `RE-2026-0014` (`2026-05`, 3,07 €), `RE-2026-0018` (`2026-06`, 1,88 €), `RE-2026-0031` (`2026-07`, 3,47 €), `RE-2026-0045` (`2026-08`, 6,04 €), `RE-2026-0016` (`2026-03`, 4,06 €) → **18,52 €**.
  - Karsten Kuchenbecker (`contract_signup`, 100,00 € fest): Bralla `HFX-I01129` (`RE-2026-0034`, `2026-07`), Hintze `HFX-I01132` (`RE-2026-0029`, `2026-07`), Gutke `HFX-I01136` (`RE-2026-0040`, `2026-07`), Scheel `HFX-I01128` (`RE-2026-0050`, `2026-08`), Schweim-Günther `HFX-I01137` (`RE-2026-0030`, `2026-07`) → **500,00 €**.
  - Mario Hernandez (`contract_signup`, 100,00 € fest): Wiesel-Yenerim `HFX-I01112` (`RE-2026-0041`, `2026-07`) → **100,00 €**.
- **11 zugehörige FiBu-Vorfälle**: `event_type = 'internal_sales_bonus_reference'`, `source_module = 'commission_payouts'`, `status = 'draft'`, `export_status = 'open'`, `source_reference_id = '<invoice_id>:ad-usage'` bzw. `'<invoice_id>:ad-signup'`.

### Abnahme-Gegenprobe (Gesamt bis `2026-10`, ohne Testcluster `HFX-I01070%`)

| AD | Laufend (€) | Abschluss (€) | Nachzahlung (€) | Storno (€) | Gesamt (€) | Ausstehend (€) | Freigegeben (€) | Ausgezahlt (€) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Daniel Beer | 14,55 | 100,00 | 0,00 | 0,00 | **114,55** | 0,00 | 114,55 | 0,00 |
| Jan Bünzel | 18,91 | 100,00 | 0,00 | 0,00 | **118,91** | 0,00 | 118,91 | 0,00 |
| Karsten Kuchenbecker | 30,09 | 300,00 | 500,00 | 0,00 | **830,09** | 500,00 | 330,09 | 0,00 |
| Mario Hernandez | 0,00 | 0,00 | 100,00 | 0,00 | **100,00** | 100,00 | 0,00 | 0,00 |
| Michael Adolph | 6,14 | 100,00 | 0,00 | 0,00 | **106,14** | 0,00 | 106,14 | 0,00 |
| Michael Clement | 7,13 | 100,00 | 18,52 | 0,00 | **125,65** | 18,52 | 107,13 | 0,00 |
| **Gesamt** | **76,82** | **700,00** | **618,52** | **0,00** | **1.395,34** | **618,52** | **776,82** | **0,00** |

## Phase 2: Übersicht „Provisionssummen je AD“

- Eingebunden in `src/pages/Buchhaltung.tsx` (Reiter **Provisionen**, ganz oben) über `src/components/accounting/CommissionAdSummarySection.tsx`.
- Nur lesend für `admin` und `fibu`, Auswertung nach `period_month` (Monat, freier Zeitraum, Jahr, Gesamt), alle Status inkl. `pending`, Testcluster `HFX-I01070%` ausgeschlossen.
- Umschaltbar zwischen „Je AD“ und „Je AD und Monat“, sortierbar, mit Summenzeile, Drill-Down-Dialog für Einzelpositionen und deutschem CSV-Export (UTF-8 BOM, `;`, `,` Dezimaltrennzeichen).

## Phase 3: Monatlicher Provisionsbericht per Mail

- Edge Function: `commission-monthly-report` (Authentifizierung via `authenticateCronRequest` für geplante Läufe, `requireActiveRole(req, ["admin"])` für Testversand und erneuten Versand mit Pflichtgrund).
- Verwalteter HTTP-Zeitplan:
  - Name: `commission-monthly-report-15th` (Job-ID `27`)
  - Zeitplan: `0 6 15 * *` (UTC, entspricht 07:00 MEZ / 08:00 MESZ am 15. jedes Monats)
  - Ziel: Edge Function `commission-monthly-report`, Body `{"mode":"scheduled"}`
  - Aktiv: `true`
- Empfänger-Einstellung: `app_settings.key = 'commission_report_settings'` (Standard: `["personal@carecapital.de"]`, mehrere Adressen möglich).
- Doppelversandschutz & Protokoll: `public.commission_report_log` (max. 1 automatischer Lauf mit `status = 'sent'` je `period_month`; Admin & Fibu lesend).