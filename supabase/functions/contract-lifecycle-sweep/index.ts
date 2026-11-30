import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";

const SOURCE = "contract_lifecycle_sweep";
const PAGE_SIZE = 200;

// Once daily at 12:00 UTC. On the 1st this MUST follow auto-invoice (06:00 UTC),
// otherwise the final month can disappear from billing. Six hours is only a
// buffer, NOT a check that billing succeeded; revisit before a paid cancellation.
Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const denied = authenticateCronRequest(req);
  if (denied) return new Response(denied.body, {
    status: denied.status, headers: { ...corsHeaders, "Content-Type": "text/plain" },
  });

  // No client-controlled dates, contract ids or modes. Managed callback sends {}.
  try {
    const text = await req.text();
    const body = text ? JSON.parse(text) : {};
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length) {
      return json({ error: "Expected an empty JSON object" }, 400);
    }
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "Server configuration error" }, 500);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const now = new Date().toISOString();
  // Explicit UTC calendar day; strict '<' leaves the contract active on end day.
  const todayUtc = now.slice(0, 10);
  const summary = {
    today_utc: todayUtc, candidates: 0, ended: 0, skipped: 0, failed: 0,
    fibu_created: 0, customer_events_created: 0,
    errors: [] as { contract_id: string; stage: string; code: string }[],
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

      for (const contract of contracts) {
        summary.candidates++;
        let stage = "fibu";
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
              // A concurrent run may have inserted first. Only a confirmed
              // non-correction event for 'beendet' permits the next step.
              const retry = await lookupFibu();
              if (retry.error) throw retry.error;
              existingFibu = retry.data;
              if (!existingFibu) throw fibuInsertError;
            } else {
              summary.fibu_created++;
            }
          }
          // Named legacy conflict: do not alter a 'gekuendigt' event or silently
          // count it as 'beendet'. Model A never creates that legacy status.
          if (existingFibu && existingFibu.metadata?.new_status !== "beendet") {
            throw { code: "FIBU_STATUS_CONFLICT" };
          }

          stage = "customer_event";
          // Best-effort retry deduplication, not a new unique constraint/lock.
          // Concurrent runs may still duplicate history; FiBu remains unique.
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
            console.log(`[${SOURCE}] ended contract_id=${contract.id}`);
          } else {
            summary.skipped++;
          }
        } catch (error) {
          summary.failed++;
          const code = typeof error === "object" && error && "code" in error
            ? String(error.code) : "UNEXPECTED_ERROR";
          summary.errors.push({ contract_id: contract.id, stage, code });
          console.error(`[${SOURCE}] failed contract_id=${contract.id} stage=${stage} code=${code}`);
        }
      }
      cursor = contracts[contracts.length - 1]?.id;
      if (contracts.length < PAGE_SIZE) break;
    }
    console.log(`[${SOURCE}] summary ${JSON.stringify(summary)}`);
    return json({ success: summary.failed === 0, ...summary }, summary.failed ? 207 : 200);
  } catch {
    console.error(`[${SOURCE}] contract selection failed`);
    return json({ success: false, error: "Contract selection failed", ...summary }, 500);
  }
});