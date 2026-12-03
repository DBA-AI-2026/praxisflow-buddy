# Kündigungsmanagement Phase B — Schritt B (nur neue Function)

- [x] Neue `qodia-cancel-subscription`: Admin/Service-Role-Zugang, exakter HFX-Namenslookup, Produkt-Gate, dryRun/verify und Service-Role-Statusschreibung.
- [x] 86 reale Handler-/Migration-/Sweep-Regressionstests für Dubletten, unvollständige Pagination, Mapping, fehlenden Key, Timeout und schreibfreie Modi; bestehende Qodia-/Sweep-Pfade unverändert.
- [x] Batch-Dry-Run live: 183 Konten auf vier Seiten vollständig; 16 aktive Qodia-Verträge, 12 eindeutig und vier mit null exakten Treffern (I01070-01/-02/-04/-T4), Platzhalter 2026-12-31, kein Cancel/Write.
- [x] Nur neue Function bereitgestellt; verify I01130 lieferte abweichend 200 success statt erwartetem 404, als sent gemappt, ohne Statusschreibung; manueller DB-Status und alle übrigen Zeilen unverändert. Kein Sweep, keine automatische Aktivierung, kein Publish.

# Kündigungsmanagement Phase B — Schritt A (nur DB)

- [x] Vier fehlende Felder und bestehende Qodia-Zeilen für I01130/I01216 prüfen; kein belegtes Karl-Abmeldedatum, freigegebener Ersatztermin 02.12.2026.
- [x] 41 isolierte Migrationstests für Service-Role-Feldschutz, bisherige Vertriebsrechte, Statuswerte und exakt zwei manuelle Einträge; 16 Sweep-Regressionstests grün.
- [x] Eine Migration angewendet; vier nullable Felder, Feldrechte und Trigger live geprüft. Sieben Policies und Verträge unverändert; Provider-Zahl 27, davon exakt zwei manuell und 25 mit NULL-Feldern. Bericht in docs/system/qodia-deactivation-schritt-a.md. Kein Function-/Sweep-Code, Anbieteraufruf oder Deploy.

# Security phase 1

- [x] A: Revoke direct usage RPC execution; verify privileges and trigger.
- [x] B: Change only Salesforce cron headers; verify definition and schedule.
- [x] C: Add nullable notification claim timestamp; verify schema and unchanged policies.
- [x] D: Guard six approved functions; preserve excluded files and frontend callers.
- [x] Run offline security tests and checks, deploy only six functions without live invocations, report evidence.

# Betreut durch

- [x] Apply approved idempotent BEFORE INSERT trigger; no backfill.
- [x] Change only three internal contract labels.
- [x] Verify trigger order, offline rule tests and read-only SQL simulation; record label lines.
- [x] Prepare publish request and report automatic sync verification limits (repository status is not exposed).

# creditreform-check abschalten

- [x] Function aus supabase/functions entfernen, Code als Vorlage unter docs/vorlagen behalten.
- [x] Deployment löschen.
- [x] api-referenz.md: Hinweis + Anforderungen für echte Anbindung.

# Auftrag 2: Bezahlseite und Admin-Functions

- [x] create-contract-subscription: Rolle + Zuständigkeit, feste Rücksprungadresse, 400/401/403/404.
- [x] reset-user-mfa, salesforce-disconnect: requireActiveRole(["admin"]).
- [x] api-referenz.md: offene Punkte Link-Ablauf, Kampagnen-Code nach Einlösung.
- [x] Nur lesen: letzte Nutzung initiate-booking/salesforce-disconnect, Verlinkung alte Buchung.
- [x] Lokale Tests, Deploy, Publish.

# initiate-booking abschalten

- [x] Verweise geprüft (keine), Code nach docs/vorlagen, Deployment löschen, Referenz.

# Auftrag 3: capture-lead

- [x] Plan nach SAFE_CHANGE_PLAN (nur Plan).
- [x] Texte (erneuter Versand, AD-Hinweis Qodia-Fehlschlag) zur Freigabe vorlegen.
- [x] Nach Text-Freigabe bauen: Qodia zuerst, 24h-Sperre, IP-Grenze still 200, schlankes Protokoll, Dubletten, Migration.
- [x] api-referenz.md: Qodia-Einladungslink (Weg c) anfragen, dann Passwort aus Erstmail entfernen.

# Login-E-Mail ändern — Schritt 2

- [x] Neue Function: aktive Rollen, JWT/RLS vor Kundendaten mit Service-Zugang, exakte HFX-Prüfungen, Anbieterwechsel und Rückabwicklung, customer_events.
- [x] Gemeinsamer Dialog an drei freigegebenen E-Mail-Feldern; Sperren und Rechnungs-E-Mail unverändert.
- [x] Lokale Regressionstests (69/69) und angemeldete Browserprüfung; Desktop und kleines Display.
- [x] Standort -02: 4c/4b protokolliert ohne Anbieteraufruf, Wechsel und Rückstellung über Knopf, SQL-Endzustand und Anbieter-Konten bestätigt. SQL-Zwischenzustand nicht separat abgefragt; isolierter Standortwechsel lokal getestet.
- [ ] Hauptnummer: Abnahme offen wegen gemeinsamer Adresse mit -01; nichts bereinigt. Anbieter-Liste gelesen: ein gemeinsamer Adresseintrag mit Name HFX-I01070, kein separat identifizierbares -01-Konto.
- [x] Publish angefordert für https://sales.hfx-honorarfuchs.de; GitHub-Sync-Status nicht durch Agent einsehbar.

# Kündigungsmanagement 2a

- [x] Neue Function: UTC-Enddatum, FiBu → Verlauf → Status, Fehler je Vertrag isolieren; keine weiteren Nebenwirkungen.
- [x] 16 isolierte Handler-Tests bestanden; nur die neue Function deployed. Geschützter Live-Aufruf HTTP 200 bei 0 Treffern, keine Datenänderung; ein echter Kipp bleibt zur Verifikation offen.
- [x] Nach Deploy verwalteten täglichen Zeitplan 12:00 UTC erstellt (Job 24); bestehende Jobs unverändert geprüft.
- [x] Publish angefordert für https://sales.hfx-honorarfuchs.de; Code-Sicherung per Commit, GitHub-Sync nicht separat einsehbar. STOPP zur Verifikation.
- Folgepunkt (nicht bauen): Vor dem ersten kostenpflichtigen Kündiger fehlgeschlagene Vormonatsabrechnung berücksichtigen.

# Auftrag B — Rolle fibu und Konten ohne aktive Rolle

- [x] Bestandsbericht geliefert; Phase 1 mit Ergänzung usage_charges freigegeben.
- [x] Phase 1: 0012_add_fibu_role.sql und 0013_fibu_select_policies.sql angewendet; sieben reine SELECT-Regeln live bestätigt, bestehende Policies bytegleich unverändert; 44 isolierte Migrationstests bestanden. STOPP zur Abnahme, kein Publish und keine Rollenzuweisung.
- Phase 1 Kompatibilität: Automatisch aktualisierte Typen; in roles.ts, Sidebar.tsx und admin/Users.tsx jeweils nur Record-Typ für noch nicht im Frontend freigegebene fibu-Rolle angepasst; kein Laufzeitverhalten geändert. Build OK.
- Benannt, nicht geändert: Bestehende contracts-UPDATE-Policy erlaubt Erstellern Änderungen unabhängig von der Rolle (auch fibu nach späterer Zuweisung); diese Migration fügt keine Schreibrechte hinzu, entzieht aber keine vorhandenen. Sieben Performance-Hinweise wegen überlappender SELECT-Policies bleiben unverändert.
- [x] Phase 2: Rollen/Label, fünf Seiten, Login-Ziel, Pflicht-2FA, Admin-Schreibgrenzen, Rollenreaktivierung und Reiter ohne aktive Rolle umgesetzt; Sektionenbericht in docs/fibu-phase2-abnahme.md; 26 Frontend- und 44 isolierte Migrationstests bestanden, Build OK. Keine Live-Datenänderung oder Rollenzuweisung.
- [ ] Phase 2 Abnahme: Christoph übernimmt den physischen Test und die Prüfung im Repo; Veröffentlichung und Code-Sicherung werden angefordert, externer GitHub-Sync nicht separat nachweisbar. Danach STOPP.
- Vorgabe für Phase 2: Seiten /buchhaltung, /rechnungen, /vertrieb/provisionen, /sicherheit und /mein-konto; Login-Ziel /buchhaltung; Pflicht-2FA und Label „Finanzbuchhaltung“.
- Vorgabe für Phase 2: Alle schreibenden Knöpfe in Buchhaltung.tsx und Rechnungen.tsx nur mit echter isAdmin-Prüfung (jede Nicht-Admin-Rolle); Lexware-Tab für fibu unsichtbar; useLexwareIntegration ruft get-settings nur für Admins auf.
- Vorgabe für Phase 2: Jede Sektion auf vollständige Lesbarkeit prüfen und Ergebnis berichten; unvollständig lesbare Sektionen ausblenden (insbesondere Abschlussprovisionsvorschau, Provisionsprognose, Tippgeber-Meilensteine).
- Vorgabe für Phase 2: „Rolle zuweisen“ reaktiviert vorhandene inaktive Rollen-Zeilen mit is_active=true statt INSERT; Protokoll ROLE_GRANT.
- Vorgabe für Phase 2: Reiter „Ohne aktive Rolle“ zeigt nur früher berechtigte Konten ohne aktive Rolle mit Name, E-Mail, letzter Anmeldung, früherer Rolle und bestehender Zuweisungsaktion; Hauptliste unverändert, Konten ohne jemals vorhandene Rolle ausgeschlossen.
- Vorgabe für Phase 2: `/export` nicht für `fibu` freigeben; Attrappe (Downloadmeldung ohne Datei) nur benennen, nicht anfassen.
- Vorgabe für Phase 2: In Buchhaltung die drei direkten CSV-Exporte Erlöse, Provisionen und Kosten für `fibu` sichtbar lassen.
- Vorgabe für Phase 2: Schreibenden FiBu-Stapelexport (Exportnummer und Status „exportiert“) für `fibu` vorerst ausblenden; spätere Freigabe als eigener Auftrag.

# Auftrag D — Schritt 1 (nur Migration)

- [x] Zwei lesende Umsatz-RPCs mit Berliner Grenzen und engeren Rollenrechten ergänzen (0037).
- [x] 41 isolierte Regel-/Berechtigungstests und Live-Summen des Admin-Abfragekerns dokumentieren; Sollwerte und Teilsummen stimmen.
- [ ] Physische Rollenabnahme mit echten Logins durch den Auftraggeber in Schritt 2; kein temporäres Konto und keine Impersonation.
- [x] Publish angefordert und Code-Sicherung vorbereitet; STOPP vor Schritt 2.

# Auftrag D — Schritt 2 (Frontend und Excel, keine Migration)

- [x] `/umsaetze` vollständig auf die beiden lesenden RPCs umstellen; Handliste und Schreibaktionen nur aus dieser Seite entfernen.
- [x] Zeiträume, rollenabhängige Filter, Kennzahlen, Monatsdiagramm, AD-/Team-Tabelle und Rechnungsdialog umsetzen.
- [x] Gemeinsames reines Berichtsmodul und ExcelJS-Export mit zwei Blättern, Zahlen-/Datumsformaten und aktuellem Filterstand ergänzen.
- [x] `/umsaetze` für user/regional_lead/sales_lead/fibu/admin freigeben; sales_partner entfernen und Rollenübersicht angleichen.
- [x] 536 Regressionstests, Excel-Gegenprobe und Browser-Oberflächentest mit RPC-Fixtures; Admin-Sollsummen 2026 und Excel-Summen stimmen. Commit, Publish/GitHub-Sync und STOPP.

# Auftrag D — Schritt 3b (Monats-Mail, Zeitplan, Admin-Bereich)

- [x] Excel-Schreiblogik nach `supabase/functions/_shared/umsatzExcelWriter.ts` verlagert (`src/lib/umsatzExcelExport.ts` dünner Einstieg).
- [x] Edge Function `umsatz-monthly-report` (`index.ts` + `handler.ts`) mit Berlin-Zeitfenster (5., 07:xx), atomarer `auto`-Reservierung, wörtlichem Mailtext, Base64-XLSX und Admin-Vorschau ausschließlich an den Aufrufer.
- [x] Zwei Managed HTTP Schedules (`0 5 5 * *` und `0 6 5 * *` UTC, Body `{"trigger":"cron"}`) auf `umsatz-monthly-report` angelegt.
- [x] Admin-Bereich „Monats-Mail“ auf `/umsaetze` mit Empfängerpflege, Versandverlauf inkl. deutlicher Fehlerhervorhebung und „Vorschau an mich senden“.
- [x] Offline-Tests grün, keine echte Mail an die Empfängerliste, bestehende Functions/Migrationen/RPCs unverändert.
