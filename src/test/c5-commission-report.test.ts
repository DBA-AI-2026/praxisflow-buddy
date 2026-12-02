import { describe, it, expect, vi } from "vitest";
import {
  aggregateCommissionRows,
  buildDetailsCsv,
  buildSummaryCsv,
  getPreviousBerlinMonth,
  parseRecipients,
  type CommissionPayoutDetailRow,
} from "../lib/commissionReport";
import { createCommissionMonthlyReportHandler } from "../../supabase/functions/commission-monthly-report/handler";

const sampleRows: CommissionPayoutDetailRow[] = [
  {
    id: "p1",
    sales_partner_id: "ad-kuchenbecker",
    sales_partner_name: "Karsten Kuchenbecker",
    commission_role: "ad",
    payout_trigger: "contract_signup",
    commission_rule_version: "GOÄ-AD-SIGNUP-2026-v1",
    commission_type: "festbetrag",
    commission_rate: 100,
    commission_base_amount: 100,
    commission_amount: 100,
    period_month: "2026-07",
    status: "approved",
    product_name: "HFX GOÄ",
    contract_id: "c1",
    invoice_id: "i1",
    invoice_number: "RE-2026-0020",
    customer_number: "HFX-I01100",
    customer_name: "Praxis Alpha",
  },
  {
    id: "p2",
    sales_partner_id: "ad-kuchenbecker",
    sales_partner_name: "Karsten Kuchenbecker",
    commission_role: "ad",
    payout_trigger: "contract_signup",
    commission_rule_version: "NACHZAHLUNG-2026-11-30",
    commission_type: "festbetrag",
    commission_rate: 100,
    commission_base_amount: 100,
    commission_amount: 100,
    period_month: "2026-08",
    status: "pending",
    product_name: "HFX GOÄ",
    contract_id: "c2",
    invoice_id: "i2",
    invoice_number: "RE-2026-0050",
    customer_number: "HFX-I01128",
    customer_name: "Michael Scheel",
  },
  {
    id: "p3",
    sales_partner_id: "ad-clement",
    sales_partner_name: "Michael Clement",
    commission_role: "ad",
    payout_trigger: "usage_revenue",
    commission_rule_version: "GOÄ-AD-USAGE-10PCT-24M-v1",
    commission_type: "prozent",
    commission_rate: 10,
    commission_base_amount: 71.3,
    commission_amount: 7.13,
    period_month: "2026-09",
    status: "paid",
    product_name: "HFX GOÄ",
    contract_id: "c3",
    invoice_id: "i3",
    invoice_number: "RE-2026-0060",
    customer_number: "HFX-I01030",
    customer_name: "Elisabeth Freitag",
  },
  {
    id: "p4",
    sales_partner_id: "ad-clement",
    sales_partner_name: "Michael Clement",
    commission_role: "ad",
    payout_trigger: "usage_revenue",
    commission_rule_version: "STORNO-2026",
    commission_type: "prozent",
    commission_rate: 10,
    commission_base_amount: 10,
    commission_amount: -1.5,
    period_month: "2026-09",
    status: "approved",
    product_name: "HFX GOÄ",
    contract_id: "c3",
    invoice_id: "i4",
    invoice_number: "ST-2026-0001",
    customer_number: "HFX-I01030",
    customer_name: "Elisabeth Freitag",
  },
  {
    id: "p-test-cluster",
    sales_partner_id: "ad-clement",
    sales_partner_name: "Michael Clement",
    commission_role: "ad",
    payout_trigger: "contract_signup",
    commission_rule_version: "GOÄ-AD-SIGNUP-2026-v1",
    commission_type: "festbetrag",
    commission_rate: 100,
    commission_base_amount: 100,
    commission_amount: 100,
    period_month: "2026-09",
    status: "pending",
    product_name: "HFX GOÄ",
    contract_id: "c-test",
    invoice_id: "i-test",
    invoice_number: "RE-2026-9999",
    customer_number: "HFX-I01070-TEST",
    customer_name: "Peter Test",
  },
];

describe("C5 Provisionssummen & CSV-Export", () => {
  it("aggregiert je AD korrekt, trennt Nachzahlungen & Stornos und schließt Testcluster HFX-I01070% aus", () => {
    const { summaries, totals } = aggregateCommissionRows(sampleRows, false);
    expect(summaries).toHaveLength(2);
    expect(totals.count).toBe(4);
    expect(totals.gesamt).toBe(205.63);
    expect(totals.abschluss).toBe(100);
    expect(totals.nachzahlung).toBe(100);
    expect(totals.laufende).toBe(7.13);
    expect(totals.storno).toBe(-1.5);
    expect(totals.ausstehend).toBe(100);
    expect(totals.freigegeben).toBe(98.5);
    expect(totals.ausgezahlt).toBe(7.13);
  });

  it("gruppiert bei Ansicht 'Je AD und Monat' nach AD und period_month", () => {
    const { summaries } = aggregateCommissionRows(sampleRows, true);
    expect(summaries).toHaveLength(3);
    expect(summaries.map((s) => `${s.ad_name}:${s.period_month}`)).toEqual([
      "Karsten Kuchenbecker:2026-07",
      "Karsten Kuchenbecker:2026-08",
      "Michael Clement:2026-09",
    ]);
  });

  it("erzeugt deutsche CSVs (UTF-8 BOM, Semikolon, Komma-Dezimal) ohne Testcluster", () => {
    const { summaries, totals } = aggregateCommissionRows(sampleRows, false);
    const summaryCsv = buildSummaryCsv(summaries, totals, false);
    expect(summaryCsv.startsWith("\uFEFF")).toBe(true);
    expect(summaryCsv).toContain("AD;Rolle;Laufende Provision;Abschlussprovision;Nachzahlung;Storno-Rücknahmen;Gesamt;Ausstehend;Freigegeben;Ausgezahlt");
    expect(summaryCsv).toContain("Karsten Kuchenbecker;AD;0,00;100,00;100,00;0,00;200,00;100,00;100,00;0,00");
    expect(summaryCsv).toContain("Gesamt;;7,13;100,00;100,00;-1,50;205,63;100,00;98,50;7,13");
    expect(summaryCsv).not.toContain("Peter Test");

    const detailsCsv = buildDetailsCsv(sampleRows);
    expect(detailsCsv.startsWith("\uFEFF")).toBe(true);
    expect(detailsCsv).not.toContain("HFX-I01070");
    expect(detailsCsv).toContain("NACHZAHLUNG-2026-11-30");
  });

  it("parst mehrere Empfänger-Adressen und berechnet Vormonat in Europe/Berlin", () => {
    expect(parseRecipients("personal@carecapital.de; dbarth@carecapital.de, invalid")).toEqual([
      "personal@carecapital.de",
      "dbarth@carecapital.de",
    ]);
    const prev = getPreviousBerlinMonth(new Date("2026-12-15T06:00:00Z"));
    expect(prev.periodMonth).toBe("2026-11");
    expect(prev.monthLabel).toBe("November 2026");
  });
});

describe("C5 commission-monthly-report Edge Function", () => {
  function createMockDb(alreadySent = false) {
    const insertedLogs: any[] = [];
    const db = {
      insertedLogs,
      from(table: string) {
        if (table === "commission_report_log") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    limit: async () => ({ data: alreadySent ? [{ id: "log-1" }] : [], error: null }),
                  }),
                }),
              }),
            }),
            insert: async (row: any) => {
              insertedLogs.push(row);
              return { error: null };
            },
          };
        }
        if (table === "app_settings") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { value: { recipients: ["personal@carecapital.de", "dbarth@carecapital.de"] } },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "commission_payouts") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: sampleRows.slice(0, 2), error: null }),
              }),
            }),
          };
        }
        if (table === "invoices") {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  { id: "i1", invoice_number: "RE-2026-0020", customer_number: "HFX-I01100", customer_name: "Praxis Alpha" },
                  { id: "i2", invoice_number: "RE-2026-0050", customer_number: "HFX-I01128", customer_name: "Michael Scheel" },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "contracts") {
          return {
            select: () => ({
              in: async () => ({ data: [], error: null }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };
    return db;
  }

  it("versendet im geplanten Lauf am 15. beide CSV-Anhänge und protokolliert in commission_report_log", async () => {
    const db = createMockDb(false);
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const handler = createCommissionMonthlyReportHandler({
      authenticateCron: () => null,
      requireAdmin: async () => new Response("unused", { status: 401 }),
      createAdminClient: () => db,
      sendMail,
      now: () => new Date("2026-12-15T06:00:00Z"),
    });

    const res = await handler(new Request("http://localhost/commission-monthly-report", { method: "POST", body: JSON.stringify({ mode: "scheduled" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.period_month).toBe("2026-11");
    expect(body.total_amount).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mailCall = sendMail.mock.calls[0][0];
    expect(mailCall.subject).toBe("HFX-Provisionen November 2026: Summen je AD");
    expect(mailCall.to).toEqual(["personal@carecapital.de", "dbarth@carecapital.de"]);
    expect(mailCall.attachments).toHaveLength(2);
    expect(db.insertedLogs).toHaveLength(1);
    expect(db.insertedLogs[0].status).toBe("sent");
    expect(db.insertedLogs[0].mode).toBe("scheduled");
  });

  it("verhindert Doppelversand im geplanten Lauf für denselben Monat", async () => {
    const db = createMockDb(true);
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const handler = createCommissionMonthlyReportHandler({
      authenticateCron: () => null,
      requireAdmin: async () => new Response("unused", { status: 401 }),
      createAdminClient: () => db,
      sendMail,
      now: () => new Date("2026-12-15T06:00:00Z"),
    });

    const res = await handler(new Request("http://localhost/commission-monthly-report", { method: "POST", body: JSON.stringify({ mode: "scheduled" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skipped).toBe(true);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("verlangt beim manuellen erneuten Versand einen Pflichtgrund", async () => {
    const db = createMockDb(false);
    const handler = createCommissionMonthlyReportHandler({
      authenticateCron: () => new Response("unauthorized", { status: 401 }),
      requireAdmin: async () => ({ userId: "admin-1", admin: db }),
      createAdminClient: () => db,
      sendMail: vi.fn(),
    });

    const res = await handler(new Request("http://localhost/commission-monthly-report", {
      method: "POST",
      body: JSON.stringify({ mode: "manual", period_month: "2026-11", reason: "" }),
    }));
    expect(res.status).toBe(400);
  });
});