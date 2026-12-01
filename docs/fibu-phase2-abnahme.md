# Auftrag B – Phase 2: Sektionenbericht

Stand: 01.12.2026. Rein lesende Rolle `fibu` / **Finanzbuchhaltung**; keine Rolle zugewiesen und keine Live-Daten geändert. Keine neuen Migrationen oder Function-Deployments in Phase 2.

## Buchhaltung.tsx

| Sektion | Was sieht fibu? | Ausgeblendet und warum |
|---|---|---|
| Zeitraum / Kennzahlen | Monatswahl, freie Datumswahl, Erlöse brutto, externe Provisionen, Kosten brutto | Nichts; zugrunde liegende Rechnungen, Payouts und Kosten vollständig per SELECT lesbar. |
| Abrechnungs-Aktionsleiste | Keine schreibenden Aktionen | Test-Verbrauch, Zwischenabrechnung, manueller Rechnungslauf: ausschließlich echte Admins. |
| Erlöse | Gesamte vorhandene Rechnungstabelle und CSV-Direktexport | Keine zusätzlichen Einschränkungen; invoices lesbar. |
| Provisionen | Externe Provisionen, interner AD-Vertrieb, Umschalter für interne Positionen im CSV und CSV-Direktexport | Keine zusätzlichen Einschränkungen; commission_payouts lesbar. Bestehende Status-/Zeitraumfilter unverändert. |
| Kosten | Kostenliste und CSV-Direktexport | CSV-Import und Kostenposten erfassen: schreiben Kosten/Vorfälle, deshalb nur Admin. |
| Geschäftsvorfälle | Tabelle, Status, Exportstatus, Typ-/Status-/Exportfilter | Freigeben, Sperren, Korrektur: nur Admin; neuer Stapel-Export für fibu unsichtbar, weil er Batch und Exportstatus schreibt. |
| Zahlungseingänge | Vorhandene Stripe-Zahlungseinträge inklusive Rechnungsnummer, Produkt, Netto, Brutto, Exportstatus | Nichts; aus fibu_events vollständig lesbar. Bestehende Filter bleiben unverändert. |
| Export-Protokoll | Exportbatches, Beträge, Status, Aktualisieren und erneutes Herunterladen bereits vorhandener CSV-Batches | Kein neuer Stapel-Export. Erneuter Download liest nur fibu_export_batches, fibu_events und invoices; keine Schreibwirkung. |
| Integrationen / Lexware | Komplett ausgeblendet | Lexware-Einstellungen und Übertragungshistorie nicht vollständig für fibu lesbar; Verbindung, Auto-Sync und Übertragung schreiben bzw. rufen Admin-Functions auf. get-settings wird nur für echte Admins geladen. |
| DATEV-Untertab | Mit dem Integrationsbereich ausgeblendet | Bestehende Attrappe im Integrationsbereich, kein tatsächlich lesbarer Datenbereich; nicht überarbeitet. |
| Schreibdialoge | Keine | Lexware-Vorschau/-Übergabe, neuer Stapel-Export, Korrektur, Rechnungslauf, Test-Verbrauch, Zwischenrechnung, Kosten erfassen und Kostenimport nur mit isAdmin geöffnet. |

## Rechnungen.tsx

| Sektion | Was sieht fibu? | Ausgeblendet und warum |
|---|---|---|
| Kopf / PDF-Auswahl | Auswahl der beiden bestehenden PDF-Designs | Neue Rechnung nur Admin, weil INSERT. |
| Rechnungskennzahlen | Gesamt, Entwürfe, versendet, Gesamtvolumen | Nichts; invoices vollständig lesbar. |
| Rechnungsliste | Suche, Aktualisieren, Kunde/HFX-Nummer, Datum, Brutto, Zahlungsweg, Status, Details und PDF-Download | E-Mail-Versand, Einzug wiederholen und Löschen nur mit echter isAdmin-Prüfung: Versand bzw. schreibende/geldwirksame Aktionen. |
| Rechnungsdetails | Kunde, HFX-Nummer, gespeicherte Rechnungs-E-Mail als Text, Rechnungs-/Fälligkeitsdatum, Positionen, Netto/Steuer/Brutto, Statusanzeige, Notizen, PDF-Download und Schließen | Alternative Versandadresse, bearbeitbarer Status und Versandknopf nur Admin; fibu sieht hier keine bearbeitbaren Felder. |
| Nutzungsgebühren / Warnung / Kennzahlen | Vollständige bestehende Gebührenliste, ungeklärte Einträge, offen/ungeklärt/abgerechnet und offener Nettobetrag | Nichts aus den vorhandenen Datenanzeigen; usage_charges vollständig lesbar. |
| Nutzungsgebühren-Tabelle | Suche, Aktualisieren, HFX-Nummer, Beschreibung, Periode, Menge, Netto, Status und bestehender Hinweis auf verknüpfte Rechnung | Manuell abrechnen und Vertrag zuordnen nur Admin; beide schreiben Daten. |
| Schreibdialoge | Keine | Neue Rechnung, Löschbestätigung, Einzugsbestätigung und Vertragszuordnung ausschließlich Admin. |

## Provisionen.tsx

| Sektion | Was sieht fibu? | Ausgeblendet und warum |
|---|---|---|
| Verbindliche Kennzahlen | Gesamt, ausstehend, freigegeben, ausgezahlt und aktive Partner mit vorhandenen Provisionen | Nichts; tatsächliche commission_payouts vollständig lesbar. |
| Prognose-Kennzahlen | Komplett ausgeblendet | Abschluss-/Verbrauchsprognosen sind nicht vollständig lesbar. Keine teilweise berechneten Werte. |
| Provisionsauszahlungen | Gruppen nach Monat/Vertriebler, Beträge, Status, Aufklappen und bestehende Detailpositionen mit Vertrags-/Rechnungsbezug | Freigeben, Auszahlung markieren, Zurücksetzen und Testlauf bleiben Admin-only; bestehender PDF-Knopf befindet sich ebenfalls im Admin-Aktionsblock. CSV „freigegeben“ auf dieser Seite behält bisherige Admin/Vertriebsleitung-Grenze. Die drei ausdrücklich freigegebenen Direktexporte liegen in Buchhaltung. |
| Abschlussprovisionsvorschau | Komplett ausgeblendet; Abfrage deaktiviert | Benötigt fremde user_roles und customers/base_fee_contract_id, die fibu nicht vollständig lesen darf. |
| Bestandskunden / Verbrauchsprognose | Komplett ausgeblendet; Function-Aufruf deaktiviert | commission-forecast lässt fibu serverseitig nicht zu; keine leere oder unvollständige Ersatzansicht. |
| Provisionssätze | Produkt, Modell, Satz, Beschreibung, Aktivstatus | Neu/Bearbeiten/Löschen nur nach bestehender Admin/Vertriebsleitung-Regel. product_commissions hat bereits eine vollständige SELECT-Regel für angemeldete Nutzer; keine neue Datenbankfreigabe nötig. |
| HFX GOÄ Regelwerk | Ausgeblendet | Bestehende Rollenbegrenzung Admin/Tippgeber bleibt; keine zusätzliche Freigabe für fibu. Statischer Inhalt, keine Teilansicht. |
| Tippgeber-Meilensteine | Komplett ausgeblendet; Abfrage deaktiviert | Milestone-Daten und Tippgeberprofile nicht vollständig lesbar; Auszahlung bleibt Admin-only. |
| Bearbeitungs-/Bestätigungsdialoge | Keine erreichbar | Keine freigegebenen Schreibknöpfe für reine fibu-Nutzer; bestehende Verwaltungsaktionen unverändert rollenbegrenzt. |

## Weitere Umsetzung

- Genau fünf Seiten für fibu freigegeben: `/buchhaltung`, `/rechnungen`, `/vertrieb/provisionen`, `/sicherheit`, `/mein-konto`; `/export` bleibt gesperrt und unverändert.
- Primäre Rolle fibu landet nach Anmeldung auf `/buchhaltung`; andere bestehende Rollen behalten ihre Priorität/Startseite.
- Pflicht-2FA wie Admin/Vertriebsleitung, anhand tatsächlich aktiver Rollen, nicht der Admin-Rollenvorschau.
- `Exclude<AppRole, "fibu">` in roles.ts, Sidebar.tsx und admin/Users.tsx entfernt. Label überall ergänzt, inklusive Rollenmatrix und Zuweisungsauswahl.
- „Ohne aktive Rolle“ liest frühere Rollen und Profile; zeigt Name, E-Mail, bisherigen letzten Aktivitätszeitpunkt und frühere Rollen. Personen mit irgendeiner aktiven Rolle oder ohne jemals vorhandene Rolle sind ausgeschlossen. Bestehende Hauptliste bleibt unverändert.
- Zuweisung reaktiviert vorhandene Rollen-Zeile per ID mit `is_active=true`, statt erneut zu inserieren. Neue Rolle wird weiterhin angelegt; `ROLE_GRANT` wird protokolliert. Während dieser Umsetzung keine Rolle vergeben.

## Benannt, nicht bereinigt

- `/export` ist weiterhin die bekannte Download-Attrappe.
- Andere veraltete Zellen der statischen Rollenmatrix wurden nicht korrigiert; nur fibu und die notwendige Mein-Konto-Zeile ergänzt.
- Bestehende Datum-/Filterlogik in Buchhaltung, insbesondere geteilte Vorfall-/Zahlungsfilter, bleibt unverändert.
- DATEV-Hinweis „Geplant: Q2 2024“ bleibt unverändert.
- Bestehende contracts-UPDATE-Policy für Ersteller und überlappende SELECT-Policies aus Phase 1 bleiben unverändert.
- Rechnungsdialoge erzeugen im lokalen Test bestehende Hinweise zu fehlenden Dialogbeschreibungen; keine autonome Bereinigung.
- „Letzte Anmeldung“ verwendet den vorhandenen profiles.last_seen_at-Wert (letzte Aktivität), keine neu eingeführte Auth-Admin-Abfrage.

## Verifikation / STOPP

- Lokale Regressionstests: 26 Frontend-/Rollenzuweisungstests und 44 isolierte Migrationstests, insgesamt 70 bestanden.
- Testabläufe nutzen reale Seiten/Hook/Zuweisungshelfer mit vollständig gemockten Daten und Functions; keine externen Aufrufe oder Live-Schreibaktionen.
- Physischer Test im echten fibu-Konto wird ausdrücklich von Christoph durchgeführt; durch Agent nicht durchgeführt oder als bestanden ausgegeben.
- Veröffentlichung wird nach Abschluss der Checks angefordert; Code-Sicherung per Commit. Der externe GitHub-Sync ist nicht separat durch den Agent nachweisbar.
