import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UmsatzMonthlyMailSection } from "@/components/umsatz/UmsatzMonthlyMailSection";
import type { UmsatzInvoiceRow, UmsatzOverviewRow } from "@/lib/umsatzReport";
import { writeUmsatzExcelBuffer, type ExcelJSLike } from "../../supabase/functions/_shared/umsatzExcelWriter";
import {
  buildUmsatzMonthlyMail,
  createUmsatzMonthlyReportHandler,
  DEFAULT_UMSATZ_REPORT_RECIPIENTS,
  getPreviousMonthReportPeriod,
  isAutoSendWindow,
  type UmsatzMailAttachment,
} from "../../supabase/functions/umsatz-monthly-report/handler";

const overviewFixture: UmsatzOverviewRow[] = [
  {
    sales_partner_id: "ad-1", ad_name: "AD Eins", rolle: "user", regional_lead_id: "rl-1",
    regional_lead_name: "Team Nord", monat: "2026-10", umsatz_netto: 800, umsatz_brutto: 952,
    davon_grundgebuehr_netto: 0, davon_nutzung_netto: 800, davon_sonstige_netto: 0,
    storno_netto: 0, vereinnahmt_brutto: 900, erstattet_brutto: 0, offen_brutto: 52,
    vertraege_aktiv: 5, vertraege_neu: 2, vertraege_gekuendigt: 0, anz_rechnungen: 10,
    prov_angelegt: 1000, prov_ausstehend: 200, prov_freigegeben: 200, prov_ausgezahlt: 600,
    provisionsquote: 1.25,
  },
  {
    sales_partner_id: "ad-2", ad_name: "AD Zwei", rolle: "regional_lead", regional_lead_id: "rl-2",
    regional_lead_name: "Team Süd", monat: "2026-11", umsatz_netto: 303.85, umsatz_brutto: 361.57,
    davon_grundgebuehr_netto: 0, davon_nutzung_netto: 303.85, davon_sonstige_netto: 0,
    storno_netto: 0, vereinnahmt_brutto: 234.5, erstattet_brutto: 0, offen_brutto: 127.07,
    vertraege_aktiv: 6, vertraege_neu: 1, vertraege_gekuendigt: 1, anz_rechnungen: 4,
    prov_angelegt: 410.39, prov_ausstehend: 100, prov_freigegeben: 110.39, prov_ausgezahlt: 200,
    provisionsquote: 410.39 / 303.85,
  },
];

const invoiceFixture: UmsatzInvoiceRow[] = [{
  invoice_id: "inv-1", rechnungsnr: "RE-2026-0099", datum: "2026-11-15",
  kundennr: "HFX-I99999", kunde: "Praxis Beispiel", produkt: "HFX GOÄ", sales_partner_id: "ad-2",
  ad_name: "AD Zwei", typ: "Rechnung", status: "bezahlt", grundgebuehr_netto: 0,
  nutzung_netto: 303.85, netto: 303.85, brutto: 361.57, bezahlt_am: "2026-11-20T10:00:00+00:00",
  erstattet_am: null, provision_angelegt: 410.39,
}];

function createFakeDb(options?: {
  recipients?: string[];
  existingAutoPeriods?: string[];
  profileEmail?: string | null;
}) {
  const autoPeriods = new Set(options?.existingAutoPeriods ?? []);
  const dispatches: Array<Record<string, unknown>> = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const db = {
    dispatches,
    rpcCalls,
    from(table: string) {
      if (table === "app_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options?.recipients ? { value: { recipients: options.recipients } } : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options?.profileEmail ? { email: options.profileEmail } : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "umsatz_report_dispatches") {
        return {
          insert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if (row.mode === "auto") {
                  const key = String(row.period_key);
                  if (autoPeriods.has(key)) {
                    return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
                  }
                  autoPeriods.add(key);
                }
                const id = `dispatch-${dispatches.length + 1}`;
                dispatches.push({ id, ...row });
                return { data: { id }, error: null };
              },
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: async (_col: string, id: string) => {
              const target = dispatches.find((d) => d.id === id);
              if (target) Object.assign(target, patch);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      if (fn === "get_umsatz_uebersicht_system") return { data: overviewFixture, error: null };
      if (fn === "get_umsatz_rechnungen_system") return { data: invoiceFixture, error: null };
      return { data: null, error: { message: `Unexpected rpc ${fn}` } };
    },
  };
  return db;
}

describe("Auftrag D Schritt 3b – Zeitfenster, Zeitraum & Mailtext", () => {
  it("erlaubt Auto-Versand ausschließlich am 5. um 07:xx Europe/Berlin (MEZ & MESZ)", () => {
    // Winter (MEZ = UTC+1): 06:00 UTC = 07:00 Berlin -> erlaubt; 05:00 UTC = 06:00 Berlin -> nein
    expect(isAutoSendWindow(new Date("2026-12-05T06:00:00Z"))).toBe(true);
    expect(isAutoSendWindow(new Date("2026-12-05T05:00:00Z"))).toBe(false);
    // Sommer (MESZ = UTC+2): 05:00 UTC = 07:00 Berlin -> erlaubt; 06:00 UTC = 08:00 Berlin -> nein
    expect(isAutoSendWindow(new Date("2026-07-05T05:00:00Z"))).toBe(true);
    expect(isAutoSendWindow(new Date("2026-07-05T06:00:00Z"))).toBe(false);
    // Falscher Tag
    expect(isAutoSendWindow(new Date("2026-12-04T06:00:00Z"))).toBe(false);
    expect(isAutoSendWindow(new Date("2026-12-06T06:00:00Z"))).toBe(false);
  });

  it("berechnet Vormonat und Jahresanfang auch am Jahreswechsel korrekt", () => {
    expect(getPreviousMonthReportPeriod(new Date("2026-12-05T06:00:00Z"))).toEqual({
      periodKey: "2026-11",
      monthLabel: "November 2026",
      ytdFrom: "2026-01-01",
      prevMonthFrom: "2026-11-01",
      prevMonthTo: "2026-11-30",
      lastDayGerman: "30.11.2026",
      attachmentFilename: "HFX_Umsaetze_2026-01-01_2026-11-30.xlsx",
    });
    expect(getPreviousMonthReportPeriod(new Date("2027-01-05T06:00:00Z"))).toEqual({
      periodKey: "2026-12",
      monthLabel: "Dezember 2026",
      ytdFrom: "2026-01-01",
      prevMonthFrom: "2026-12-01",
      prevMonthTo: "2026-12-31",
      lastDayGerman: "31.12.2026",
      attachmentFilename: "HFX_Umsaetze_2026-01-01_2026-12-31.xlsx",
    });
  });

  it("erzeugt den wörtlich vorgegebenen Mailtext mit deutschen Zahlenformaten", () => {
    const mail = buildUmsatzMonthlyMail({
      monthLabel: "November 2026",
      lastDayGerman: "30.11.2026",
      monthTotals: {
        umsatz_netto: 303.85, umsatz_brutto: 361.57, davon_grundgebuehr_netto: 0, davon_nutzung_netto: 303.85,
        davon_sonstige_netto: 0, storno_netto: 0, vereinnahmt_brutto: 234.5, erstattet_brutto: 0,
        offen_brutto: 127.07, vertraege_aktiv: 6, vertraege_neu: 1, vertraege_gekuendigt: 1,
        anz_rechnungen: 4, prov_angelegt: 410.39, prov_ausstehend: 100, prov_freigegeben: 110.39,
        prov_ausgezahlt: 200, provisionsquote: 0,
      },
      ytdTotals: {
        umsatz_netto: 1103.85, umsatz_brutto: 1313.57, davon_grundgebuehr_netto: 0, davon_nutzung_netto: 1103.85,
        davon_sonstige_netto: 0, storno_netto: 0, vereinnahmt_brutto: 1134.5, erstattet_brutto: 0,
        offen_brutto: 179.07, vertraege_aktiv: 6, vertraege_neu: 3, vertraege_gekuendigt: 1,
        anz_rechnungen: 14, prov_angelegt: 1410.39, prov_ausstehend: 300, prov_freigegeben: 310.39,
        prov_ausgezahlt: 800, provisionsquote: 0,
      },
    });

    expect(mail.subject).toBe("HFX Umsätze November 2026 – Monatsbericht");
    expect(mail.text).toBe([
      "Guten Tag,",
      "",
      "anbei der Umsatzbericht für November 2026.",
      "",
      "November 2026",
      "Umsatz netto: 303,85 €",
      "Vereinnahmt: 234,50 €",
      "Offen: 127,07 €",
      "Provision angelegt: 410,39 € · ausgezahlt: 200,00 €",
      "Verträge aktiv: 6 · neu: 1 · gekündigt: 1",
      "",
      "Laufendes Jahr (01.01.–30.11.2026)",
      "Umsatz netto: 1.103,85 €",
      "Vereinnahmt: 1.134,50 €",
      "Provision angelegt: 1.410,39 € · ausgezahlt: 800,00 €",
      "",
      "Details je AD und Monat stehen in der Excel-Datei im Anhang und live im HFX-Dashboard unter „Umsätze“:",
      "https://sales.hfx-honorarfuchs.de/umsaetze",
      "",
      "Diese Mail wird automatisch am 5. jedes Monats versendet.",
    ].join("\n"));
  });
});

describe("Auftrag D Schritt 3b – Handler-Tests", () => {
  it("beendet bei falschem Tag oder falscher Uhrzeit sofort ohne Reservierung und ohne Mail", async () => {
    const db = createFakeDb();
    const sendMail = vi.fn();
    const handler = createUmsatzMonthlyReportHandler({
      authenticateCron: () => null,
      requireAdmin: vi.fn(),
      createAdminClient: () => db,
      buildExcel: (o, i) => writeUmsatzExcelBuffer(ExcelJS as unknown as ExcelJSLike, o, i),
      sendMail,
      now: () => new Date("2026-12-05T05:00:00Z"), // 06:00 MEZ -> außerhalb 07:xx
    });

    const res = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST", body: JSON.stringify({ trigger: "cron" }) }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, skipped: true, reason: "outside_schedule_window" });
    expect(db.dispatches).toHaveLength(0);
    expect(db.rpcCalls).toHaveLength(0);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("versendet im Auto-Lauf am 5. um 07:xx Berlin exakt einmal mit XLSX-Anhang und verhindert zweiten Lauf im selben Monat", async () => {
    const db = createFakeDb({ recipients: [...DEFAULT_UMSATZ_REPORT_RECIPIENTS] });
    const sentMails: Array<{ to: string[]; subject: string; text: string; attachments: UmsatzMailAttachment[] }> = [];
    const handler = createUmsatzMonthlyReportHandler({
      authenticateCron: () => null,
      requireAdmin: vi.fn(),
      createAdminClient: () => db,
      buildExcel: (o, i) => writeUmsatzExcelBuffer(ExcelJS as unknown as ExcelJSLike, o, i),
      sendMail: async (mail) => { sentMails.push(mail); },
      now: () => new Date("2026-12-05T06:00:00Z"), // 07:00 MEZ
    });

    // Erster Lauf -> versendet
    const res1 = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST", body: JSON.stringify({ trigger: "cron" }) }));
    expect(res1.status).toBe(200);
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0].to).toEqual([...DEFAULT_UMSATZ_REPORT_RECIPIENTS]);
    expect(sentMails[0].subject).toBe("HFX Umsätze November 2026 – Monatsbericht");
    expect(sentMails[0].attachments[0].filename).toBe("HFX_Umsaetze_2026-01-01_2026-11-30.xlsx");

    // Base64-XLSX lässt sich sauber mit ExcelJS laden
    const rawBytes = Buffer.from(sentMails[0].attachments[0].content, "base64");
    const xlsxArrayBuffer = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Übersicht", "Rechnungen"]);
    expect(wb.getWorksheet("Übersicht")!.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(wb.getWorksheet("Übersicht")!.getCell("E4").value).toBe(1103.85);

    expect(db.dispatches).toHaveLength(1);
    expect(db.dispatches[0]).toMatchObject({ period_key: "2026-11", mode: "auto", status: "sent", error: null });
    expect(db.rpcCalls).toEqual([
      { fn: "get_umsatz_uebersicht_system", args: { p_from: "2026-01-01", p_to: "2026-11-30" } },
      { fn: "get_umsatz_rechnungen_system", args: { p_from: "2026-01-01", p_to: "2026-11-30" } },
    ]);

    // Zweiter Lauf im selben Monat -> Konflikt, kein Versand
    const res2 = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST", body: JSON.stringify({ trigger: "cron" }) }));
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({ ok: true, skipped: true, reason: "already_reserved", period_key: "2026-11" });
    expect(sentMails).toHaveLength(1);
    expect(db.rpcCalls).toHaveLength(2);
  });

  it("markiert fehlgeschlagenen Auto-Versand als 'failed' mit Fehlertext und wiederholt nicht automatisch", async () => {
    const db = createFakeDb();
    const sendMail = vi.fn().mockRejectedValue(new Error("Resend 502"));
    const handler = createUmsatzMonthlyReportHandler({
      authenticateCron: () => null,
      requireAdmin: vi.fn(),
      createAdminClient: () => db,
      buildExcel: (o, i) => writeUmsatzExcelBuffer(ExcelJS as unknown as ExcelJSLike, o, i),
      sendMail,
      now: () => new Date("2026-12-05T06:00:00Z"),
    });

    const res1 = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST" }));
    expect(res1.status).toBe(500);
    expect(db.dispatches[0]).toMatchObject({ status: "failed", error: "Resend 502" });

    // Zweiter Lauf darf NICHT erneut versuchen
    const res2 = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST" }));
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({ skipped: true, reason: "already_reserved" });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("sendet Vorschau ausschließlich an die Mail des angemeldeten Admins und reserviert keinen Auto-Monat", async () => {
    const db = createFakeDb({ recipients: [...DEFAULT_UMSATZ_REPORT_RECIPIENTS] });
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const handler = createUmsatzMonthlyReportHandler({
      authenticateCron: () => new Response("Unauthorized", { status: 401 }),
      requireAdmin: async () => ({ userId: "admin-1", email: "dbarth@carecapital.de", admin: db }),
      createAdminClient: () => db,
      buildExcel: (o, i) => writeUmsatzExcelBuffer(ExcelJS as unknown as ExcelJSLike, o, i),
      sendMail,
      now: () => new Date("2026-12-03T13:00:00Z"), // beliebiger Tag/Uhrzeit
    });

    // Selbst wenn fremde Empfänger im Body stehen, werden sie ignoriert
    const res = await handler(new Request("https://local/umsatz-monthly-report", {
      method: "POST",
      body: JSON.stringify({ mode: "preview", recipients: ["fremd@example.com"] }),
    }));
    expect(res.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toEqual(["dbarth@carecapital.de"]);
    expect(db.dispatches[0]).toMatchObject({
      period_key: "2026-11",
      mode: "preview",
      recipients: ["dbarth@carecapital.de"],
      status: "sent",
      triggered_by: "admin-1",
    });
  });

  it("lehnt Nicht-Admins mit 403 ab und sendet keine Mail", async () => {
    const sendMail = vi.fn();
    const handler = createUmsatzMonthlyReportHandler({
      authenticateCron: () => new Response("Unauthorized", { status: 401 }),
      requireAdmin: async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
      createAdminClient: vi.fn(),
      buildExcel: vi.fn(),
      sendMail,
    });

    const res = await handler(new Request("https://local/umsatz-monthly-report", { method: "POST" }));
    expect(res.status).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

const uiMocks = vi.hoisted(() => ({
  from: vi.fn(),
  invoke: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    from: uiMocks.from,
    functions: { invoke: uiMocks.invoke },
  },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: uiMocks.toast }) }));

describe("Auftrag D Schritt 3b – Admin-Bereich Monats-Mail auf /umsaetze", () => {
  beforeEach(() => {
    uiMocks.from.mockReset();
    uiMocks.invoke.mockReset();
    uiMocks.toast.mockReset();
  });

  it("rendert nichts für Nicht-Admins", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <UmsatzMonthlyMailSection isAdmin={false} />
      </QueryClientProvider>,
    );
    expect(container.firstChild).toBeNull();
    expect(uiMocks.from).not.toHaveBeenCalled();
  });

  it("zeigt Empfänger, hebt fehlgeschlagene Versände hervor und löst Vorschau an mich aus", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    uiMocks.from.mockImplementation((table: string) => {
      if (table === "app_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { value: { recipients: ["dbarth@carecapital.de", "herffs@carecapital.de"] } },
                error: null,
              }),
            }),
          }),
          upsert: upsertMock,
        };
      }
      if (table === "umsatz_report_dispatches") {
        return {
          select: () => ({
            order: () => ({
              limit: async () => ({
                data: [
                  {
                    id: "d-1",
                    period_key: "2026-11",
                    mode: "auto",
                    recipients: ["dbarth@carecapital.de"],
                    status: "failed",
                    error: "SMTP Timeout",
                    created_at: "2026-12-05T06:00:00Z",
                    sent_at: null,
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    uiMocks.invoke.mockResolvedValue({
      data: { ok: true, month_label: "November 2026", recipients: ["dbarth@carecapital.de"] },
      error: null,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <UmsatzMonthlyMailSection isAdmin={true} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/Versand fehlgeschlagen \(2026-11\)/)).toBeInTheDocument();
    expect(screen.getAllByText(/SMTP Timeout/).length).toBeGreaterThan(0);

    const input = screen.getByLabelText(/Empfänger/i) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe("dbarth@carecapital.de, herffs@carecapital.de"));

    fireEvent.click(screen.getByRole("button", { name: /Vorschau an mich senden/i }));
    await waitFor(() => expect(uiMocks.invoke).toHaveBeenCalledWith("umsatz-monthly-report", {
      body: { mode: "preview" },
    }));
  });
});