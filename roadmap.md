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

- [x] Bestandsbericht geliefert; Nachtrag zu Exporten aufgenommen, kein Bau freigegeben.
- [ ] Phase 1: separate Enum- und SELECT-Policy-Migrationen; wartet auf ausdrückliche Freigabe.
- [ ] Phase 2: Frontend erst nach Abnahme Phase 1; Login-Ziel und persönliche Kontoseiten noch zu klären.
- Vorgabe für Phase 2: `/export` nicht für `fibu` freigeben; Attrappe (Downloadmeldung ohne Datei) nur benennen, nicht anfassen.
- Vorgabe für Phase 2: In Buchhaltung die drei direkten CSV-Exporte Erlöse, Provisionen und Kosten für `fibu` sichtbar lassen.
- Vorgabe für Phase 2: Schreibenden FiBu-Stapelexport (Exportnummer und Status „exportiert“) für `fibu` vorerst ausblenden; spätere Freigabe als eigener Auftrag.
