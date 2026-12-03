import { evaluateQodiaDeactivationGate, QODIA_PROVIDER } from "../_shared/qodiaGate.ts";

const SOURCE = "contract_lifecycle_sweep";
const PROVIDER = QODIA_PROVIDER;
const PAGE_SIZE = 200;

export const ALERT_RECIPIENTS = [
  "dbarth@carecapital.de",
  "herffs@carecapital.de",
] as const;

export interface CancelInvokeParams {
  contractId: string;
  dryRun: boolean;
}

export interface CancelInvokeResult {
  ok: boolean;
  httpStatus: number;
  status?: string;
  detail?: string;
  error?: string;
  email?: string | null;
  endDate?: string | null;
  mapping?: string;
  statusWrite?: boolean;
  providerCalled?: boolean;
}

export function parseQodiaAutoCancelEnabled(value: string | undefined): boolean {
  return value === "true";
}

export interface SweepHandlerDeps {
  corsHeaders?: Record<string, string>;
  isQodiaAutoCancelEnabled: () => boolean;
  authenticateCron: (req: Request) => Response | null;
  isServiceRole: (req: Request) => boolean;
  requireAdmin: (req: Request) => Promise<{ userId: string } | Response>;
  createAdminClient: () => any;
  invokeCancelSubscription: (params: CancelInvokeParams) => Promise<CancelInvokeResult>;
  sendAlertMail: (params: { to: string[]; subject: string; html: string }) => Promise<void>;
  now?: () => Date;
  logger?: Pick<Console, "log" | "error">;
}

interface FailedDeactivationItem {
  contract_id: string;
  hfx_customer_number: string | null;
  praxis: string;
  effective_end_date: string | null;
  source: "ending" | "retry";
  reason: string;
}

interface SweepContractRow {
  id: string;
  customer_id?: string | null;
  product_name?: string | null;
  praxis?: string | null;
  customer_name?: string | null;
  contract_number?: string | null;
  hfx_customer_number?: string | null;
  effective_end_date?: string | null;
  status?: string | null;
}

const esc = (s: string) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function cleanReason(value: unknown): string {
  const cleaned = String(value ?? "Unbekannter Fehler")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "Unbekannter Fehler").slice(0, 500);
}

function buildAlertEmailHtml(todayUtc: string, items: FailedDeactivationItem[]): string {
  const rows = items.map((item) => `
    <tr>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-family:monospace;">${esc(item.hfx_customer_number || item.contract_id)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${esc(item.praxis || "–")}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${esc(item.effective_end_date || "–")}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${item.source === "retry" ? "Retry" : "Kipp"}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;color:#b91c1c;">${esc(item.reason)}</td>
    </tr>
  `).join("");

  return `
    <div style="font-family:Arial,sans-serif;color:#1f2937;max-width:860px;">
      <h2 style="margin-bottom:8px;color:#b91c1c;">Qodia-Abmeldung fehlgeschlagen (${items.length})</h2>
      <p style="margin:0 0 14px;font-size:14px;">Beim täglichen Vertragslauf am <strong>${esc(todayUtc)}</strong> (UTC) konnten ${items.length} Qodia-Abmeldung(en) nicht abgeschlossen werden. Die betroffenen Verträge bleiben <strong>beendet</strong> und werden täglich erneut geprüft.</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;margin-bottom:16px;">
        <thead>
          <tr style="background:#f3f4f6;">
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">HFX-Nummer</th>
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">Praxis / Kunde</th>
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">Vertragsende</th>
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">Auslöser</th>
            <th style="padding:8px;text-align:left;border-bottom:2px solid #d1d5db;">Grund</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="font-size:13px;color:#4b5563;">Details: HFX-Dashboard → Kunden &amp; Verträge → Praxen-Journey (Admin-Hinweis).</p>
    </div>
  `;
}

async function markDeactivationPending(db: any, contractId: string): Promise<"pending" | "already_done"> {
  const { data: existing, error: readErr } = await db
    .from("contract_provider_status")
    .select("qodia_deactivation_status")
    .eq("contract_id", contractId)
    .eq("provider", PROVIDER)
    .maybeSingle();
  if (readErr) throw readErr;
  if (existing?.qodia_deactivation_status === "sent" || existing?.qodia_deactivation_status === "manual") {
    return "already_done";
  }
  if (!existing) {
    const { error: upsertErr } = await db
      .from("contract_provider_status")
      .upsert(
        { contract_id: contractId, provider: PROVIDER, qodia_deactivation_status: "pending" },
        { onConflict: "contract_id,provider", ignoreDuplicates: true },
      );
    if (upsertErr) throw upsertErr;
  }
  const { error: updateErr } = await db
    .from("contract_provider_status")
    .update({ qodia_deactivation_status: "pending" })
    .eq("contract_id", contractId)
    .eq("provider", PROVIDER);
  if (updateErr) throw updateErr;
  return "pending";
}

async function persistDeactivationFailure(db: any, contractId: string, reason: string, attemptedAt: string) {
  const { error: upsertErr } = await db
    .from("contract_provider_status")
    .upsert(
      { contract_id: contractId, provider: PROVIDER },
      { onConflict: "contract_id,provider", ignoreDuplicates: true },
    );
  if (upsertErr) throw upsertErr;
  const { error: updateErr } = await db
    .from("contract_provider_status")
    .update({
      qodia_deactivation_status: "failed",
      qodia_deactivation_attempted_at: attemptedAt,
      qodia_deactivation_error: cleanReason(reason),
    })
    .eq("contract_id", contractId)
    .eq("provider", PROVIDER);
  if (updateErr) throw updateErr;
}

async function loadRetryCandidates(db: any, excludeIds: Set<string>) {
  const { data: statusRows, error: statusErr } = await db
    .from("contract_provider_status")
    .select("contract_id, qodia_deactivation_status")
    .eq("provider", PROVIDER)
    .in("qodia_deactivation_status", ["pending", "failed"])
    .order("contract_id");
  if (statusErr) throw statusErr;

  const statusByContract = new Map<string, string>();
  for (const row of statusRows ?? []) {
    if (row?.contract_id && !excludeIds.has(row.contract_id)) {
      statusByContract.set(row.contract_id, row.qodia_deactivation_status);
    }
  }
  const ids = Array.from(statusByContract.keys());
  if (ids.length === 0) return [] as Array<{ contract: SweepContractRow; currentStatus: string }>;

  const { data: contracts, error: contractsErr } = await db
    .from("contracts")
    .select("id, customer_id, product_name, praxis, customer_name, contract_number, hfx_customer_number, effective_end_date, status")
    .eq("status", "beendet")
    .in("id", ids)
    .order("id");
  if (contractsErr) throw contractsErr;

  return ((contracts ?? []) as SweepContractRow[]).map((contract) => ({
    contract,
    currentStatus: statusByContract.get(contract.id) ?? "pending",
  }));
}

export function createContractLifecycleSweepHandler(deps: SweepHandlerDeps) {
  const headers = deps.corsHeaders ?? {};
  const log = deps.logger ?? console;

  return async (req: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, "Content-Type": "application/json" },
      });

    if (req.method === "OPTIONS") return new Response("ok", { headers });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const cronDenied = deps.authenticateCron(req);
    const isCron = cronDenied === null;

    let dryRun = false;
    let parsedBody: Record<string, unknown> | null = null;
    let invalidBodyError: string | null = null;
    try {
      const text = await req.text();
      const parsed = text ? JSON.parse(text) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        invalidBodyError = "Expected {} or { dryRun: true }";
      } else {
        const keys = Object.keys(parsed);
        if (keys.length === 0) {
          parsedBody = {};
        } else if (keys.length === 1 && keys[0] === "dryRun" && typeof (parsed as Record<string, unknown>).dryRun === "boolean") {
          parsedBody = parsed as Record<string, unknown>;
          dryRun = (parsed as { dryRun: boolean }).dryRun;
        } else {
          invalidBodyError = "Expected {} or { dryRun: true }";
        }
      }
    } catch {
      invalidBodyError = "Invalid JSON";
    }

    if (!isCron) {
      // Non-cron callers may ONLY invoke dryRun: true (with service role or active admin role).
      if (invalidBodyError || !dryRun) {
        return new Response(cronDenied.body, {
          status: cronDenied.status,
          headers: { ...headers, "Content-Type": "text/plain" },
        });
      }
      if (!deps.isServiceRole(req)) {
        const adminCheck = await deps.requireAdmin(req);
        if (adminCheck instanceof Response) return adminCheck;
      }
    } else if (invalidBodyError || !parsedBody) {
      return json({ error: invalidBodyError ?? "Invalid JSON" }, 400);
    }

    let db: any;
    try {
      db = deps.createAdminClient();
    } catch {
      return json({ error: "Server configuration error" }, 500);
    }

    const nowDate = (deps.now ?? (() => new Date()))();
    const now = nowDate.toISOString();
    const todayUtc = now.slice(0, 10);

    if (dryRun) {
      try {
        const endingContracts: SweepContractRow[] = [];
        let cursor: string | undefined;
        while (true) {
          let query = db.from("contracts")
            .select("id, customer_id, product_name, praxis, customer_name, contract_number, hfx_customer_number, effective_end_date, status")
            .eq("status", "aktiv").not("effective_end_date", "is", null)
            .lt("effective_end_date", todayUtc).order("id").limit(PAGE_SIZE);
          if (cursor) query = query.gt("id", cursor);
          const { data: batch, error: listErr } = await query;
          if (listErr) throw listErr;
          if (!batch?.length) break;
          endingContracts.push(...(batch as SweepContractRow[]));
          cursor = batch[batch.length - 1]?.id;
          if (batch.length < PAGE_SIZE) break;
        }

        const endingIds = new Set(endingContracts.map((c) => c.id));
        const retryCandidates = await loadRetryCandidates(db, endingIds);

        const allCandidates: Array<{
          contract: SweepContractRow;
          source: "ending" | "retry";
          currentDeactivationStatus: string | null;
        }> = [
          ...endingContracts.map((contract) => ({ contract, source: "ending" as const, currentDeactivationStatus: null })),
          ...retryCandidates.map(({ contract, currentStatus }) => ({ contract, source: "retry" as const, currentDeactivationStatus: currentStatus })),
        ];

        const items: Record<string, unknown>[] = [];
        for (const entry of allCandidates) {
          const c = entry.contract;
          const gate = await evaluateQodiaDeactivationGate(db, c.id, c.product_name);
          if (gate.decision === "not_applicable") {
            items.push({
              contractId: c.id,
              hfxCustomerNumber: c.hfx_customer_number ?? null,
              praxis: c.praxis || c.customer_name || null,
              source: entry.source,
              currentContractStatus: c.status ?? (entry.source === "retry" ? "beendet" : "aktiv"),
              currentDeactivationStatus: entry.currentDeactivationStatus,
              endDate: c.effective_end_date ?? null,
              gate: {
                provider: PROVIDER,
                applicable: false,
                hasProviderRow: false,
                hasQodiaProductFlag: false,
              },
              resolvedEmail: null,
              previewStatus: "not_applicable",
              mappingPreview: "skip_not_applicable",
              detail: gate.reason,
              providerCalled: false,
              statusWrite: false,
            });
            continue;
          }
          if (gate.decision === "missing_provider_row") {
            items.push({
              contractId: c.id,
              hfxCustomerNumber: c.hfx_customer_number ?? null,
              praxis: c.praxis || c.customer_name || null,
              source: entry.source,
              currentContractStatus: c.status ?? (entry.source === "retry" ? "beendet" : "aktiv"),
              currentDeactivationStatus: entry.currentDeactivationStatus,
              endDate: c.effective_end_date ?? null,
              gate: {
                provider: PROVIDER,
                applicable: true,
                hasProviderRow: false,
                hasQodiaProductFlag: true,
              },
              resolvedEmail: null,
              previewStatus: "failed",
              mappingPreview: "missing_provider_row",
              detail: gate.reason,
              providerCalled: false,
              statusWrite: false,
            });
            continue;
          }

          let preview: CancelInvokeResult;
          try {
            preview = await deps.invokeCancelSubscription({ contractId: c.id, dryRun: true });
          } catch (err) {
            preview = { ok: false, httpStatus: 500, status: "failed", detail: cleanReason(err) };
          }
          const ready = preview.ok && preview.status === "ready";
          items.push({
            contractId: c.id,
            hfxCustomerNumber: c.hfx_customer_number ?? null,
            praxis: c.praxis || c.customer_name || null,
            source: entry.source,
            currentContractStatus: c.status ?? (entry.source === "retry" ? "beendet" : "aktiv"),
            currentDeactivationStatus: entry.currentDeactivationStatus,
            endDate: preview.endDate ?? c.effective_end_date ?? null,
            gate: {
              provider: PROVIDER,
              applicable: true,
              hasProviderRow: true,
              hasQodiaProductFlag: gate.hasQodiaProductFlag,
            },
            resolvedEmail: preview.email ?? null,
            previewStatus: ready ? "ready" : "failed",
            mappingPreview: ready ? "would_cancel_subscription" : "would_fail",
            detail: cleanReason(preview.detail ?? preview.error ?? (ready ? "Dry-Run bereit" : `HTTP ${preview.httpStatus}`)),
            providerCalled: false,
            statusWrite: false,
          });
        }

        return json({
          success: true,
          dryRun: true,
          auto_cancel_enabled: deps.isQodiaAutoCancelEnabled(),
          today_utc: todayUtc,
          providerCalled: false,
          statusWrite: false,
          alert_mail_sent: false,
          summary: {
            total: items.length,
            ending: endingContracts.length,
            retry: retryCandidates.length,
            ready: items.filter((i) => i.previewStatus === "ready").length,
            failed: items.filter((i) => i.previewStatus === "failed").length,
            not_applicable: items.filter((i) => i.previewStatus === "not_applicable").length,
          },
          items,
        });
      } catch (err) {
        log.error(`[${SOURCE}] dryRun failed: ${cleanReason(err)}`);
        return json({ success: false, dryRun: true, error: cleanReason(err), providerCalled: false, statusWrite: false }, 500);
      }
    }

    const qodiaAutoCancelEnabled = deps.isQodiaAutoCancelEnabled();
    const summary = {
      today_utc: todayUtc, candidates: 0, ended: 0, skipped: 0, failed: 0,
      fibu_created: 0, customer_events_created: 0,
      errors: [] as { contract_id: string; stage: string; code: string }[],
      qodia: {
        enabled: qodiaAutoCancelEnabled,
        skipped_disabled: 0,
        attempted: 0,
        retried: 0,
        sent: 0,
        failed: 0,
        not_applicable: 0,
        skipped_done: 0,
        alert_mail_sent: false,
        alert_mail_error: null as string | null,
      },
    };

    const attemptedQodiaIds = new Set<string>();
    const failedDeactivations: FailedDeactivationItem[] = [];

    const runQodiaDeactivation = async (contract: SweepContractRow, source: "ending" | "retry") => {
      try {
        const gate = await evaluateQodiaDeactivationGate(db, contract.id, contract.product_name);
        if (gate.decision === "not_applicable") {
          summary.qodia.not_applicable++;
          return;
        }
        if (gate.decision === "missing_provider_row") {
          attemptedQodiaIds.add(contract.id);
          const reason = cleanReason(gate.reason);
          try {
            await persistDeactivationFailure(db, contract.id, reason, (deps.now ?? (() => new Date()))().toISOString());
          } catch (persistErr) {
            log.error(`[${SOURCE}] qodia persist failed contract_id=${contract.id}: ${cleanReason(persistErr)}`);
          }
          summary.qodia.failed++;
          failedDeactivations.push({
            contract_id: contract.id,
            hfx_customer_number: contract.hfx_customer_number ?? null,
            praxis: contract.praxis || contract.customer_name || "–",
            effective_end_date: contract.effective_end_date ?? null,
            source,
            reason,
          });
          log.error(`[${SOURCE}] qodia deactivation missing_provider_row contract_id=${contract.id} source=${source} reason=${reason}`);
          return;
        }
        attemptedQodiaIds.add(contract.id);
        if (source === "retry") summary.qodia.retried++;
        else summary.qodia.attempted++;

        const state = await markDeactivationPending(db, contract.id);
        if (state === "already_done") {
          summary.qodia.skipped_done++;
          return;
        }

        let res: CancelInvokeResult;
        try {
          res = await deps.invokeCancelSubscription({ contractId: contract.id, dryRun: false });
        } catch (err) {
          res = { ok: false, httpStatus: 500, status: "failed", detail: cleanReason(err), statusWrite: false };
        }

        if (res.ok && res.status === "sent") {
          summary.qodia.sent++;
          return;
        }
        if (res.ok && res.status === "not_applicable") {
          summary.qodia.not_applicable++;
          return;
        }

        const reason = cleanReason(res.detail ?? res.error ?? `HTTP ${res.httpStatus}`);
        if (res.statusWrite !== true) {
          try {
            await persistDeactivationFailure(db, contract.id, reason, (deps.now ?? (() => new Date()))().toISOString());
          } catch (persistErr) {
            log.error(`[${SOURCE}] qodia persist failed contract_id=${contract.id}: ${cleanReason(persistErr)}`);
          }
        }
        summary.qodia.failed++;
        failedDeactivations.push({
          contract_id: contract.id,
          hfx_customer_number: contract.hfx_customer_number ?? null,
          praxis: contract.praxis || contract.customer_name || "–",
          effective_end_date: contract.effective_end_date ?? null,
          source,
          reason,
        });
        log.error(`[${SOURCE}] qodia deactivation failed contract_id=${contract.id} source=${source} reason=${reason}`);
      } catch (err) {
        const reason = cleanReason(err);
        summary.qodia.failed++;
        failedDeactivations.push({
          contract_id: contract.id,
          hfx_customer_number: contract.hfx_customer_number ?? null,
          praxis: contract.praxis || contract.customer_name || "–",
          effective_end_date: contract.effective_end_date ?? null,
          source,
          reason,
        });
        log.error(`[${SOURCE}] qodia deactivation error contract_id=${contract.id} source=${source} reason=${reason}`);
      }
    };

    try {
      let cursor: string | undefined;
      while (true) {
        let query = db.from("contracts")
          .select("id, customer_id, product_name, praxis, customer_name, contract_number, hfx_customer_number, effective_end_date")
          .eq("status", "aktiv").not("effective_end_date", "is", null)
          .lt("effective_end_date", todayUtc).order("id").limit(PAGE_SIZE);
        if (cursor) query = query.gt("id", cursor);
        const { data: contracts, error: listError } = await query;
        if (listError) throw listError;
        if (!contracts?.length) break;

        for (const contract of contracts as SweepContractRow[]) {
          summary.candidates++;
          let stage = "fibu";
          let endedNow = false;
          try {
            const lookupFibu = () => db.from("fibu_events").select("id, metadata")
              .eq("event_type", "cancellation_created").eq("source_reference_id", contract.id)
              .is("correction_of_event_id", null).maybeSingle();
            let { data: existingFibu, error: fibuReadError } = await lookupFibu();
            if (fibuReadError) throw fibuReadError;
            if (!existingFibu) {
              const { error: fibuInsertError } = await db.from("fibu_events").insert({
                event_type: "cancellation_created", source_module: "contracts",
                source_reference_id: contract.id, contract_id: contract.id,
                customer_id: contract.customer_id ?? null, product_name: contract.product_name ?? null,
                amount_net: 0, tax_amount: 0, amount_gross: 0, currency: "EUR",
                status: "draft", export_status: "open", occurred_at: now,
                description: `Vertrag beendet – ${contract.praxis || contract.customer_name} – ${contract.product_name}${contract.contract_number ? ` (${contract.contract_number})` : ""}`,
                created_by: null,
                metadata: {
                  contract_id: contract.id, contract_number: contract.contract_number ?? null,
                  product_name: contract.product_name ?? null,
                  hfx_customer_number: contract.hfx_customer_number ?? null,
                  new_status: "beendet", changed_by: null,
                },
              });
              if (fibuInsertError) {
                if (fibuInsertError.code !== "23505") throw fibuInsertError;
                const retry = await lookupFibu();
                if (retry.error) throw retry.error;
                existingFibu = retry.data;
                if (!existingFibu) throw fibuInsertError;
              } else {
                summary.fibu_created++;
              }
            }
            if (existingFibu && existingFibu.metadata?.new_status !== "beendet") {
              throw { code: "FIBU_STATUS_CONFLICT" };
            }

            stage = "customer_event";
            const { data: history, error: historyReadError } = await db.from("customer_events")
              .select("id").eq("event_type", "CONTRACT_STATUS_CHANGED")
              .eq("entity_type", "contract").eq("entity_id", contract.id)
              .eq("event_data->>source", SOURCE).eq("event_data->>new_status", "beendet")
              .limit(1);
            if (historyReadError) throw historyReadError;
            if (!history?.length) {
              const { error: historyInsertError } = await db.from("customer_events").insert({
                event_type: "CONTRACT_STATUS_CHANGED", entity_type: "contract",
                entity_id: contract.id, contract_id: contract.id,
                hfx_customer_number: contract.hfx_customer_number ?? null,
                lead_id: null, created_by: null,
                event_data: { old_status: "aktiv", new_status: "beendet", source: SOURCE },
              });
              if (historyInsertError) throw historyInsertError;
              summary.customer_events_created++;
            }

            stage = "status_update";
            const { data: updated, error: updateError } = await db.from("contracts")
              .update({ status: "beendet" }).eq("id", contract.id).eq("status", "aktiv")
              .eq("effective_end_date", contract.effective_end_date)
              .lt("effective_end_date", todayUtc).select("id");
            if (updateError) throw updateError;
            if (updated?.length) {
              summary.ended++;
              endedNow = true;
              log.log(`[${SOURCE}] ended contract_id=${contract.id}`);
            } else {
              summary.skipped++;
            }
          } catch (error) {
            summary.failed++;
            const code = typeof error === "object" && error && "code" in error
              ? String(error.code) : "UNEXPECTED_ERROR";
            summary.errors.push({ contract_id: contract.id, stage, code });
            log.error(`[${SOURCE}] failed contract_id=${contract.id} stage=${stage} code=${code}`);
          }

          if (endedNow) {
            if (qodiaAutoCancelEnabled) {
              await runQodiaDeactivation(contract, "ending");
            } else {
              summary.qodia.skipped_disabled++;
            }
          }
        }
        cursor = contracts[contracts.length - 1]?.id;
        if (contracts.length < PAGE_SIZE) break;
      }

      // Phase 2: Retry-Selektion nur bei ausdrücklich aktivierter Auto-Abmeldung.
      if (qodiaAutoCancelEnabled) {
        try {
          const retryCandidates = await loadRetryCandidates(db, attemptedQodiaIds);
          for (const { contract } of retryCandidates) {
            await runQodiaDeactivation(contract, "retry");
          }
        } catch (retryErr) {
          log.error(`[${SOURCE}] qodia retry selection failed: ${cleanReason(retryErr)}`);
        }
      }

      // Phase 3: Sammel-Alarmmail nur bei failed-Fällen
      if (failedDeactivations.length > 0) {
        try {
          const subject = `HFX Alarm: ${failedDeactivations.length} fehlgeschlagene Qodia-Abmeldung(en) (${todayUtc})`;
          const html = buildAlertEmailHtml(todayUtc, failedDeactivations);
          await deps.sendAlertMail({ to: [...ALERT_RECIPIENTS], subject, html });
          summary.qodia.alert_mail_sent = true;
        } catch (mailErr) {
          summary.qodia.alert_mail_error = cleanReason(mailErr);
          log.error(`[${SOURCE}] alert mail failed: ${summary.qodia.alert_mail_error}`);
        }
      }

      log.log(`[${SOURCE}] summary ${JSON.stringify(summary)}`);
      return json({ success: summary.failed === 0, ...summary }, summary.failed ? 207 : 200);
    } catch {
      log.error(`[${SOURCE}] contract selection failed`);
      return json({ success: false, error: "Contract selection failed", ...summary }, 500);
    }
  };
}