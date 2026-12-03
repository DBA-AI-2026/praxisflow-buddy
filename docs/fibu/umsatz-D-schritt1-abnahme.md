# Auftrag D — Schritt 1: rein lesende Umsatzabfragen

Stand: 03.12.2026. Kein Frontend-Code, keine Änderung von Geschäftsdaten, bestehenden Tabellen, Policies, Triggern oder Funktionen; keine Bereinigung der benannten Altzugriffe.

## Migration

Angewendet: `drizzle/migrations/0037_umsatz_live_readonly_rpcs.sql`.

- `get_umsatz_uebersicht(date,date,uuid[],text,text)` liefert Person/Monat, Team, Erlösbestandteile, Stornos, Geldbewegungen, Vertragszahlen und Provisionen inklusive Quote.
- `get_umsatz_rechnungen(date,date,uuid,text,text)` liefert Rechnungen/Stornos mit Zahlungsvorfallsdatum, Erstattungsdatum und eigenen bzw. rollenberechtigt sichtbaren Provisionen; unzugeordnete Zahlungsvorfälle bleiben separate Zeilen für Gesamtleserollen.
- Beide Funktionen sind `STABLE`, `SECURITY DEFINER`, `search_path=public`.
- Anwendungsrollen: `EXECUTE` ausschließlich `authenticated`; `PUBLIC`, `anon` und `service_role` entzogen. Eigentümer und von Lovable automatisch verwaltete Migrationsrechte bleiben systembedingt erhalten.
- Rollenprüfung berücksichtigt aktive Rollen. Admin/Vertriebsleitung/FiBu lesen alles, Regionalleiter eigene und Teamdaten, interne AD eigene Verträge (Betreuer oder Ersteller) und ausschließlich eigene Provisionen. Tippgeber-Provisionen nur für Gesamtleserollen. Andere Rollen erhalten leer.
- Berliner Kalenderdaten: `p_from` und `p_to` inklusive; Zeitstempelintervall `[p_from 00:00 Berlin, (p_to+1) 00:00 Berlin)`.
- Testnummern `HFX-I01070%` und `TEST-HARNESS%` ausgeschlossen.
- Zahlungszuordnung: Stripe-Rechnungs-ID, historische Rechnungs-UUID (auch vor `:`), `metadata.invoice_id`, `metadata.hfx_invoice_id`, Rechnungsnummer und entsprechende Metadaten. Ein Treffer auf eine Kundennummer allein genügt nicht. Bei widersprüchlichen Referenzen keine beliebige Zuordnung.

## a) Ausgeschlossene Vertragsstatus für Aktiv am Monatsende

`entwurf`, `eingegangen`, `gezeichnet`, `wartend_auf_mandat`, `abgelehnt`, `storniert`.

`start_date <= Monatsende` und `effective_end_date IS NULL OR effective_end_date > Monatsende`. Aktueller Status `beendet`, `gekuendigt` oder `gesperrt` schließt einen historischen Monat nicht pauschal aus. Bewusste Näherung ohne Historie. Die beiden derzeit belegten Vorstufen sind über den Statuskatalog abgesichert; zusätzlich berücksichtigt wird der vorhandene Sonderpfad `wartend_auf_mandat` sowie die explizit verlangten Ablehnungs-/Stornowerte.

Neuverträge nach `created_at`, Kündigungen nach `cancellation_date`; eine widerrufene Kündigung mit geleertem Feld zählt nicht.

Erstattungen werden mit vollem Brutto der Originalrechnung nach `refunded_at` eingeordnet. Teil- und Mehrfacherstattungen werden nicht unterstützt; diese Einschränkung steht auch im SQL-Kommentar.

## b/c) Live-Gegenprobe des Abfragekerns (Admin-Gesamtsicht)

Zeitraum `2026-01-01` bis einschließlich `2026-12-31`:

| Kennzahl | Ergebnis |
|---|---:|
| Umsatz netto | 1.103,85 € |
| Umsatz brutto | 1.313,57 € |
| Vereinnahmt brutto (nach Erstattungen) | 1.134,50 € |
| Erstattet brutto | 1.317,12 € |
| Offen brutto | 179,07 € |
| Vereinnahmt + offen | 1.313,57 € |
| Provision angelegt | 1.410,39 € |
| Grundgebühr netto | 0,00 € |
| Nutzung netto | 1.103,85 € |
| Sonstige netto | 0,00 € |
| Teil-Summen minus Umsatz netto | 0,00 € |

**Prüfgrenze:** Diese Live-Zahlen stammen aus dem unveränderten SELECT-Kern der angewendeten Übersicht mit expliziter Admin-Gesamtsicht. Die internen Berechtigungshelfer wurden für diesen rein lesenden Vergleich durch die äquivalenten Tabellenleseausdrücke ersetzt. Der direkte RPC-Aufruf über das Diagnosekonto wurde korrekt mangels EXECUTE-Recht abgewiesen. `auth-session --self` fand kein zugehöriges App-Konto; es wurde kein Testkonto und keine temporäre Rolle angelegt. Eine echte angemeldete Admin-RPC-Gegenprobe bleibt bis zur Zustimmung zu einem temporären Admin-Testkonto bzw. einem Test durch den Auftraggeber offen. Diese SQL-Gegenprobe ist ausdrücklich keine Sitzungsabnahme.

## Regressionstests

`src/test/umsatz-rpcs.test.ts`: **41/41 Tests grün**. Führt die tatsächliche Migration in isoliertem PGlite aus, ohne Live-Schreibungen oder externe Dienste. Abgedeckt: Rollen/Teams/Ersteller, Tippgeber-Sperre, inaktive/nicht berechtigte Rollen, EXECUTE-ACLs, echte Ausführung als authenticated ohne direkte Tabellenrechte, Berliner Winter-/Sommergrenzen, Erstattung, Testausschluss, negative Stornos, Teil-Summen, Quellen ohne Zuordnung, historische und widersprüchliche Zahlungsreferenzen, Filter, Vertragsstichtage, Provisionsquote und schreibfreie Ausführung.

## Stoppgrenze

Schritt 2/3, ExcelJS, Excel-Aufbau, Mailzeitplan und Versandprotokoll nicht gebaut. `/umsaetze`, Buchhaltung, FiBu-Export, Provisionen und Lexware bleiben unverändert. Veröffentlichung betrifft keine neue sichtbare Oberfläche; die neue Umsatzseite folgt erst nach Repo-Prüfung und separater Freigabe.