# Architecture rules

- Security phase 1 keeps role authorization in the existing shared guard and cron-secret comparisons local to each scheduled function, to preserve excluded shared code and caller status codes.
- Public access-request notification authorization is an atomic conditional database update before mail, with no claim reset, to prevent repeated or concurrent delivery attempts.
- Security regression tests execute real function handlers with mocked database, auth and mail dependencies; they must never invoke deployed functions or external delivery services.
- Contract caretaker fallback belongs exclusively in the BEFORE INSERT database trigger; preserve explicit selections and validate lead-assigned internal roles so all creation paths share the rule without backfill. Regression tests execute the migration in isolated PGlite, never inserting live contracts.- User-path contract actions in edge functions check responsibility via `_shared/contractAccess.ts` after `requireActiveRole`; service-key paths bypass both, so internal callers keep working unchanged.
- capture-lead creates the Qodia account before sending access mail and sends nothing to the lead on Qodia failure, so no lead ever holds unusable credentials.
- Login email changes use a dedicated handler with caller-JWT/RLS reads before service-side customer reads, strict cross-table consistency checks, provider-first mutation and a single compensating provider call on database failure; one reusable dialog refreshes existing views without changing their field locks.
- The lifecycle sweep uses managed cron authentication and writes FiBu, then customer history, then a conditional status update; this keeps partial failures eligible for retry without changing existing status-action code.
- Role-enum extensions and policies using the new value run in separate migrations; permission regression tests execute those migrations in isolated PGlite to verify read access without adding write access.

- Role-aware login targets and mandatory MFA classification use the shared roles utilities; MFA uses actual active roles so role preview cannot remove the requirement.
- Admin role grants reuse existing user_roles rows by ID and log ROLE_GRANT; the roleless-user list derives only from role history, excluding never-authorized profiles.
- Finance pages gate writes with actual isAdmin and disable queries for hidden incomplete sections; database and function authorization remain authoritative.
- FiBu completeness checks share one read-only database RPC (`get_fibu_completeness_check`, restricted to admin, fibu and service_role) between the accounting UI and the monthly managed-cron check, which emails active admins only on non-zero deviations.
- Under Soll-Versteuerung, revenue `fibu_events` are created at invoice creation with `occurred_at = invoice_date` before Stripe collection (never in retries); manual invoices go exclusively through the admin-only `create_manual_invoice` RPC with direct `authenticated` INSERT on `invoices` removed.
- Exported `fibu_events` rows are immutable and all deletes are blocked by a BEFORE UPDATE/DELETE trigger; accounting revenue views, CSVs and the monthly managed-cron mail export (`fibu-monthly-export`) share one German CSV format (UTF-8 BOM, `;`, `,` decimal, `DD.MM.YYYY`, original accounts with negative amounts on stornos, `correction_created` excluded).
