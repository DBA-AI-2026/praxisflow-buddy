# Kündigungsmanagement Phase B — Schritt A

Abnahme: 02.12.2026. Ausschließlich Datenbankmigration und zwei ausdrücklich freigegebene manuelle Einträge. Kein Edge-Function-/Sweep-Code, kein Anbieter-Aufruf, kein Deploy oder Publish.

## Bestand und angewendete Migration

- Die vier Felder existierten vor der Migration nicht.
- HFX-I01130: bestehende Qodia-Zeile `7dcc8477-6a7c-4b73-ae84-ca98c88200a9`.
- HFX-I01216: bestehende Qodia-Zeile `cfdcdcf6-6d2e-4e61-a354-04939c8ab6a6`.
- Keine neue Provider-Zeile erforderlich; Gesamtzahl bleibt 27.
- Angewendet: `drizzle/migrations/0036_qodia_deactivation_state.sql`.
- Ein erster Übertragungsversuch hatte einen falschen Spaltennamen ausschließlich im Kommentarstatement. Er wurde vollständig zurückgerollt; der korrigierte Versuch wurde erfolgreich angewendet. Die angewendete SQL entspricht der isoliert getesteten Vorlage bis auf den abschließenden Zeilenumbruch.
- Automatisch regeneriert: Datenbanktypen und Migrationsmetadaten.

## Felder

Alle vier Felder sind nullable, ohne Default; kein pauschaler pending-Backfill.

| Feld | Typ |
|---|---|
| qodia_deactivation_status | text |
| qodia_deactivation_attempted_at | timestamptz |
| qodia_deactivated_at | timestamptz |
| qodia_deactivation_error | text |

`cps_qodia_deactivation_status_allowed` erlaubt ausschließlich NULL oder `pending`, `sent`, `failed`, `manual`, `not_applicable`. Die Regel ist statisch, nicht zeitabhängig.

## Feldschutz und bestehende Policies

RLS bleibt aktiviert. Alle sieben bestehenden Row-Policies sind unverändert; RLS entscheidet über Zeilen, nicht über einzelne Spalten.

Die bisherigen tabellenweiten INSERT/UPDATE-Grants für anon/authenticated wurden durch Spalten-Grants auf alle 23 ursprünglichen Felder ersetzt. Keine Erweiterung der Row-Policies oder anonymen Zugriffsrechte. service_role behält seine Tabellenrechte. SELECT-Rechte bleiben unverändert.

Live geprüft mit `has_column_privilege` für jedes der vier neuen Felder:

| Datenbankrolle | INSERT auf neue Felder | UPDATE auf neue Felder |
|---|---|---|
| anon | false | false |
| authenticated (einschließlich App-Admins und Vertriebsrollen) | false | false |
| service_role | true | true |

Für alte Felder, exemplarisch metadata und registration_status, bleiben INSERT/UPDATE für diese Rollen unverändert vorhanden; die bestehenden RLS-Policies bleiben zusätzlich erforderlich.

Zusätzlich schützt `trg_guard_qodia_deactivation_fields` vor indirekten Änderungen. Die Triggerfunktion ist SECURITY INVOKER, mit festem search_path=public. Sie prüft die echte PostgreSQL-Rolle `current_user`, nicht App-Rollen oder frei gesetzte JWT-Claims. Nur service_role darf neue Werte setzen, ändern oder entfernen. Geschützte Zeilen dürfen von anderen Rollen weder gelöscht noch zu einem anderen Vertrag/Provider verschoben werden. Änderungen an alten Sachfeldern bleiben möglich.

## Backfill

In Daten und zugänglicher Projekthistorie war kein belegtes Datum der manuellen Qodia-Abmeldung durch Karl auffindbar. Daher wurde ausdrücklich der freigegebene Ersatztermin „sonst heute“ verwendet, nicht das Vertrags-Kündigungsdatum.

| HFX | Status | Datum Europe/Berlin | Gespeicherter UTC-Zeitpunkt | attempted_at / error |
|---|---|---|---|---|
| HFX-I01130 | manual | 02.12.2026 00:00 | 2026-12-01 23:00:00+00 | NULL / NULL |
| HFX-I01216 | manual | 02.12.2026 00:00 | 2026-12-01 23:00:00+00 | NULL / NULL |

Das ist ein dokumentierter Ersatztermin, kein durch den Anbieter bestätigter Abmeldezeitpunkt. Alle anderen 25 Provider-Zeilen haben in allen vier neuen Feldern NULL.

## Unverändertheitsbelege

Vorher/Nachher identische, geordnet aggregierte MD5-Fingerprints:

| Bestand | Fingerprint |
|---|---|
| contracts, sämtliche Felder | fad35110e0905f0b578662f7da357908 |
| bestehende Provider-Felder, ohne updated_at | 4f998e960c51ce69eff1d2dc8674dffd |
| sieben Provider-Policies | 99fda34adafec619c23e6e12f717d63d |

`updated_at` der beiden befüllten Provider-Zeilen wird durch den bereits bestehenden Timestamp-Trigger aktualisiert; andere bestehende Provider-Felder wurden nicht verändert.

## Tests und Grenzen

- `src/test/qodia-deactivation-migration.test.ts`: 41/41 Tests, echte angewendete Migration in isoliertem PGlite. Autorisierte Row-Policy-Fixtures prüfen alle vier Felder für admin, sales_lead, regional_lead, user, sales_partner und vertragsabteilung; diese nutzen alle die authenticated-Datenbankrolle. Zusätzlich Service-Schreibrechte, Statuswerte, Alt-Feld-Rechte, Backfill, Lösch-/Verschiebeschutz und indirekte Schreibsperre.
- `src/test/contract-lifecycle-sweep.test.ts`: 16/16 Regressionstests unverändert grün.
- Keine live schreibenden Berechtigungstests; Live-Abnahme durch SELECT auf Schema, Grants, Trigger, Constraint und gespeicherte Werte.
- Vorschauprüfung: letzter beobachteter Build-Eintrag `build OK`.
- Kein cancel-subscription-Aufruf und kein Deaktivierungsablauf implementiert. STOPP nach Schritt A.