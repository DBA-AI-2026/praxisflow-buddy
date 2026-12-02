// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import {
  buildFibuCsvRows,
  buildRevenueCsvRows,
  hasDoubleInversion,
  isExportableFibuEvent,
  serializeCsvWithBom,
  summarizeRevenueEvents,
  type FibuEventLike,
  type InvoiceMetadata,
} from "@/lib/fibuExport";

// Test the real C4 Phase 1 immutability & delete-block trigger in isolated PGlite
describe("C4 Phase 1: fibu_events immutability & delete protection (PGlite)", () => {
  const migrationSql = readFileSync(
    resolve("drizzle/migrations/0031_c4_fibu_immutability_reconciliation_settings.sql"),
    "utf8",
  );
  // Extract only the trigger function + trigger creation block (before the view)
  const triggerSql = migrationSql.split("-- Phase 2:")[0];

  async function setupDb() {
    const db = new PGlite();
    await db.exec(`
      CREATE TABLE public.fibu_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text NOT NULL,
        source_module text NOT NULL DEFAULT 'billing',
        occurred_at timestamptz NOT NULL DEFAULT now(),
        amount_net numeric NOT NULL DEFAULT 0,
        tax_amount numeric NOT NULL DEFAULT 0,
        amount_gross numeric NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'approved',
        export_status text NOT NULL DEFAULT 'open',
        export_batch_id uuid,
        exported_at timestamptz,
        correction_of_event_id uuid REFERENCES public.fibu_events(id)
      );
    `);
    await db.exec(triggerSql);
    return db;
  }

  it("allows open -> exported transition, then blocks any subsequent UPDATE", async () => {
    const db = await setupDb();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO public.fibu_events (event_type, amount_net, tax_amount, amount_gross)
       VALUES ('invoice_usage_created', 100.00, 19.00, 119.00)
       RETURNING id;`,
    );
    const id = rows[0]!.id;

    // Transition open -> exported in one UPDATE succeeds
    await db.query(
      `UPDATE public.fibu_events
       SET export_status = 'exported', exported_at = now()
       WHERE id = $1;`,
      [id],
    );

    // Any subsequent UPDATE on an exported row MUST fail
    await expect(
      db.query(`UPDATE public.fibu_events SET amount_net = 200.00 WHERE id = $1;`, [id]),
    ).rejects.toThrow(/unveränderbar/i);

    await expect(
      db.query(`UPDATE public.fibu_events SET export_status = 'open' WHERE id = $1;`, [id]),
    ).rejects.toThrow(/unveränderbar/i);
  });

  it("blocks DELETE on both open and exported fibu_events rows", async () => {
    const db = await setupDb();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO public.fibu_events (event_type, amount_net, tax_amount, amount_gross)
       VALUES ('invoice_base_fee_created', 0, 0, 0)
       RETURNING id;`,
    );
    const id = rows[0]!.id;

    await expect(
      db.query(`DELETE FROM public.fibu_events WHERE id = $1;`, [id]),
    ).rejects.toThrow(/nicht zulässig/i);

    await db.query(`UPDATE public.fibu_events SET export_status = 'exported' WHERE id = $1;`, [id]);

    await expect(
      db.query(`DELETE FROM public.fibu_events WHERE id = $1;`, [id]),
    ).rejects.toThrow(/nicht zulässig/i);
  });

  it("allows inserting a counter-entry referencing an exported event via correction_of_event_id", async () => {
    const db = await setupDb();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO public.fibu_events (event_type, amount_net, tax_amount, amount_gross, export_status)
       VALUES ('invoice_usage_created', 100.00, 19.00, 119.00, 'exported')
       RETURNING id;`,
    );
    const origId = rows[0]!.id;

    const { rows: counterRows } = await db.query<{ id: string }>(
      `INSERT INTO public.fibu_events (event_type, amount_net, tax_amount, amount_gross, correction_of_event_id)
       VALUES ('invoice_usage_created', -100.00, -19.00, -119.00, $1)
       RETURNING id;`,
      [origId],
    );
    expect(counterRows).toHaveLength(1);
  });
});

// Phase 2 & 3 CSV formatting & Storno account rules
describe("C4 Phases 2–3: FiBu CSV format, comma decimals, and no double inversion", () => {
  const origInvoiceId = "f4d7ea6d-fd30-4570-b171-98d0db42074d";
  const invoiceLookup: Record<string, InvoiceMetadata> = {
    [origInvoiceId]: {
      id: origInvoiceId,
      invoice_number: "RE-2026-0042",
      invoice_date: "2026-08-04",
      customer_number: "HFX-I01099",
      customer_name: "Praxis Muster",
    },
  };

  const positiveEvent: FibuEventLike = {
    id: "ecb8d71c-4cd4-4fcb-8d25-6bec68907332",
    event_type: "invoice_usage_created",
    source_reference_id: `${origInvoiceId}:usage`,
    product_name: "HFX GOÄ",
    occurred_at: "2026-08-04T00:00:00Z",
    amount_net: 950.4,
    tax_amount: 180.58,
    amount_gross: 1130.98,
    currency: "EUR",
    status: "approved",
    export_status: "open",
    correction_of_event_id: null,
    description: "Verbrauchsrechnung RE-2026-0042",
  };

  const stornoEvent: FibuEventLike = {
    id: "7e11c1fe-1c18-4e8f-aae4-2dd050f4d8a4",
    event_type: "invoice_usage_created",
    source_reference_id: `${origInvoiceId}:usage:storno`,
    product_name: "HFX GOÄ",
    occurred_at: "2026-08-04T14:52:05Z",
    amount_net: -950.4,
    tax_amount: -180.58,
    amount_gross: -1130.98,
    currency: "EUR",
    status: "approved",
    export_status: "open",
    correction_of_event_id: positiveEvent.id,
    description: "Storno RE-2026-0042",
  };

  it("keeps 1200/8400 with negative amount on storno counter-entries (no double inversion) and uses German CSV format", () => {
    const rows = buildFibuCsvRows([positiveEvent, stornoEvent], "VORSCHAU", invoiceLookup);
    expect(rows).toHaveLength(3); // header + 2 rows

    const stornoRow = rows[2]!;
    expect(stornoRow[0]).toBe("04.08.2026"); // DD.MM.YYYY
    expect(stornoRow[7]).toBe("1200"); // Konto (Soll) unchanged
    expect(stornoRow[8]).toBe("8400"); // Gegenkonto (Haben) unchanged
    expect(stornoRow[9]).toBe("-950,40"); // Comma decimal
    expect(stornoRow[10]).toBe("19");
    expect(stornoRow[11]).toBe("-180,58");
    expect(stornoRow[12]).toBe("-1130,98");

    // Verify no row combines flipped accounts (8400/1200) with a negative amount
    for (const row of rows.slice(1)) {
      const gross = Number(row[12]!.replace(",", "."));
      expect(hasDoubleInversion(row[7]!, row[8]!, gross)).toBe(false);
    }

    const csv = serializeCsvWithBom(rows);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('";"-950,40";"19";"-180,58";"-1130,98"');
  });

  it("excludes correction_created from exportable events", () => {
    expect(
      isExportableFibuEvent({
        status: "approved",
        export_status: "open",
        event_type: "correction_created",
      }),
    ).toBe(false);
    expect(isExportableFibuEvent(stornoEvent)).toBe(true);
  });

  it("builds Erlöse CSV with Summenzeile and comma decimals matching summarizeRevenueEvents", () => {
    const extraEvent: FibuEventLike = {
      ...positiveEvent,
      id: "11111111-1111-1111-1111-111111111111",
      amount_net: 1143.45,
      tax_amount: 217.24,
      amount_gross: 1360.69,
    };
    const events = [positiveEvent, stornoEvent, extraEvent];
    const summary = summarizeRevenueEvents(events);
    expect(summary.netTotal).toBe(1143.45);
    expect(summary.stornoNetTotal).toBe(-950.4);
    expect(summary.stornoCount).toBe(1);

    const csvRows = buildRevenueCsvRows(events, invoiceLookup);
    const totalRow = csvRows[csvRows.length - 1]!;
    expect(totalRow[0]).toBe("Summe");
    expect(totalRow[5]).toBe("1143,45");
    expect(totalRow[6]).toBe("217,24");
    expect(totalRow[7]).toBe("1360,69");
  });
});

// Phase 3: Edge Function logic (tested cleanly via pure module + mock)
describe("C4 Phase 3: monthly mail export period & subject rules", () => {
  it("computes previous calendar month correctly across year boundaries", async () => {
    const mod = await import("../../supabase/functions/_shared/fibuExport.ts");
    expect(mod.getPreviousMonthPeriod(new Date("2026-12-15T06:00:00Z"))).toEqual({
      periodFrom: "2026-11-01",
      periodTo: "2026-11-30",
      periodLabel: "November 2026",
      startUtc: "2026-10-31T23:00:00.000Z", // 01.11.2026 00:00 CET
      endExclusiveUtc: "2026-11-30T23:00:00.000Z", // 01.12.2026 00:00 CET
    });
    expect(mod.getPreviousMonthPeriod(new Date("2027-01-15T06:00:00Z"))).toEqual({
      periodFrom: "2026-12-01",
      periodTo: "2026-12-31",
      periodLabel: "Dezember 2026",
      startUtc: "2026-11-30T23:00:00.000Z",
      endExclusiveUtc: "2026-12-31T23:00:00.000Z",
    });
    // Summer time (CEST = UTC+2): 01.07.2026 00:00 CEST = 2026-06-30T22:00:00Z
    const julyRun = mod.getPreviousMonthPeriod(new Date("2026-07-15T06:00:00Z"));
    expect(julyRun.startUtc).toBe("2026-05-31T22:00:00.000Z");
    expect(julyRun.endExclusiveUtc).toBe("2026-06-30T22:00:00.000Z");
  });

  it("produces identical CSV rows between frontend lib and edge function shared module", async () => {
    const edgeMod = await import("../../supabase/functions/_shared/fibuExport.ts");
    const sample = [{
      id: "7e11c1fe-1c18-4e8f-aae4-2dd050f4d8a4",
      event_type: "invoice_usage_created",
      source_reference_id: "f4d7ea6d-fd30-4570-b171-98d0db42074d:usage:storno",
      product_name: "HFX GOÄ",
      occurred_at: "2026-08-04T14:52:05Z",
      amount_net: -950.4,
      tax_amount: -180.58,
      amount_gross: -1130.98,
      currency: "EUR",
      status: "approved",
      export_status: "open",
      correction_of_event_id: "ecb8d71c-4cd4-4fcb-8d25-6bec68907332",
      description: "Storno RE-2026-0042",
    }];
    expect(edgeMod.buildFibuCsvRows(sample, "VORSCHAU", {})).toEqual(
      buildFibuCsvRows(sample, "VORSCHAU", {}),
    );
    expect(edgeMod.NON_BOOKABLE_EVENT_TYPES.has("correction_created")).toBe(true);
  });

  it("includes open event from two months ago in the next 15th monthly export, marks it as Nachtrag, and reports carryover separately in mail", async () => {
    const edgeMod = await import("../../supabase/functions/_shared/fibuExport.ts");
    const now = new Date("2026-12-15T06:00:00Z"); // Export on 15 Dec 2026 for November 2026
    const prev = edgeMod.getPreviousMonthPeriod(now);

    // Event 1: open straggler ("Nachzügler") from October 2026 (vorletzter Monat)
    const octoberStraggler = {
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      event_type: "invoice_usage_created",
      source_reference_id: "11111111-1111-1111-1111-111111111111:usage",
      product_name: "HFX GOÄ",
      occurred_at: "2026-10-15T10:00:00.000Z",
      amount_net: 100.0,
      tax_amount: 19.0,
      amount_gross: 119.0,
      currency: "EUR",
      status: "approved",
      export_status: "open",
      correction_of_event_id: null,
      description: "Nachzügler Oktober",
    };
    // Event 2: regular November 2026 event (at 2026-10-31T23:30:00Z = 01.11.2026 00:30 CET!)
    const novemberBerlinBoundaryEvent = {
      id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      event_type: "invoice_usage_created",
      source_reference_id: "22222222-2222-2222-2222-222222222222:usage",
      product_name: "HFX GOÄ",
      occurred_at: "2026-10-31T23:30:00.000Z",
      amount_net: 200.0,
      tax_amount: 38.0,
      amount_gross: 238.0,
      currency: "EUR",
      status: "approved",
      export_status: "open",
      correction_of_event_id: null,
      description: "Regulär November (CET-Grenze)",
    };
    // Event 3: December 2026 event (2026-11-30T23:30:00Z = 01.12.2026 00:30 CET) — MUST be excluded
    const decemberEvent = {
      id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      event_type: "invoice_usage_created",
      source_reference_id: "33333333-3333-3333-3333-333333333333:usage",
      product_name: "HFX GOÄ",
      occurred_at: "2026-11-30T23:30:00.000Z",
      amount_net: 50.0,
      tax_amount: 9.5,
      amount_gross: 59.5,
      currency: "EUR",
      status: "approved",
      export_status: "open",
      correction_of_event_id: null,
      description: "Dezember (nicht im November-Lauf)",
    };

    const allEvents = [octoberStraggler, novemberBerlinBoundaryEvent, decemberEvent];

    // Simulate the cron query: occurred_at < endExclusiveUtc (no lower bound)
    const selected = allEvents.filter(
      (e) =>
        edgeMod.isExportableFibuEvent(e) &&
        new Date(e.occurred_at).getTime() < new Date(prev.endExclusiveUtc).getTime(),
    );
    expect(selected.map((e) => e.id)).toEqual([octoberStraggler.id, novemberBerlinBoundaryEvent.id]);

    // Build CSV with periodStartUtc (01.11.2026 00:00 CET)
    const csvRows = edgeMod.buildFibuCsvRows(selected, "VORSCHAU", {}, { periodStartUtc: prev.startUtc });
    const header = csvRows[0]!;
    const carryoverCol = header.indexOf("Nachtrag aus Vormonat");
    expect(carryoverCol).toBeGreaterThan(-1);

    // October straggler is marked "ja", November CET-boundary event is marked "nein"
    expect(csvRows[1]![carryoverCol]).toBe("ja");
    expect(csvRows[2]![carryoverCol]).toBe("nein");

    // Carryover subset calculation
    const carryoverEvents = selected.filter((e) => edgeMod.isCarryoverEvent(e, prev.startUtc));
    expect(carryoverEvents).toHaveLength(1);
    expect(carryoverEvents[0]!.amount_net).toBe(100.0);
    expect(carryoverEvents[0]!.amount_gross).toBe(119.0);
  });
});