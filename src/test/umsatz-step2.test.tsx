import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Umsaetze from "@/pages/Umsaetze";
import { canAccessRoute } from "@/config/routePermissions";
import { createUmsatzExcelBuffer } from "@/lib/umsatzExcelExport";
import {
  aggregateUmsatzRows,
  buildUmsatzReport,
  getUmsatzPeriodRange,
  summarizeUmsatzRows,
  type UmsatzInvoiceRow,
  type UmsatzOverviewRow,
} from "@/lib/umsatzReport";

const overviewFixture: UmsatzOverviewRow[] = [
  {
    sales_partner_id: "ad-1", ad_name: "AD Eins", rolle: "user", regional_lead_id: "rl-1",
    regional_lead_name: "Team Nord", monat: "2026-01", umsatz_netto: 800, umsatz_brutto: 952,
    davon_grundgebuehr_netto: 0, davon_nutzung_netto: 800, davon_sonstige_netto: 0,
    storno_netto: -50, vereinnahmt_brutto: 900, erstattet_brutto: 100, offen_brutto: 100,
    vertraege_aktiv: 5, vertraege_neu: 2, vertraege_gekuendigt: 1, anz_rechnungen: 10,
    prov_angelegt: 1000, prov_ausstehend: 200, prov_freigegeben: 200, prov_ausgezahlt: 600,
    provisionsquote: 1.25,
  },
  {
    sales_partner_id: "ad-2", ad_name: "AD Zwei", rolle: "regional_lead", regional_lead_id: "rl-2",
    regional_lead_name: "Team Süd", monat: "2026-02", umsatz_netto: 303.85, umsatz_brutto: 361.57,
    davon_grundgebuehr_netto: 0, davon_nutzung_netto: 303.85, davon_sonstige_netto: 0,
    storno_netto: 0, vereinnahmt_brutto: 234.5, erstattet_brutto: 0, offen_brutto: 79.07,
    vertraege_aktiv: 6, vertraege_neu: 1, vertraege_gekuendigt: 0, anz_rechnungen: 4,
    prov_angelegt: 410.39, prov_ausstehend: 100, prov_freigegeben: 110.39, prov_ausgezahlt: 200,
    provisionsquote: 410.39 / 303.85,
  },
];

const invoiceFixture: UmsatzInvoiceRow[] = [{
  invoice_id: "invoice-1", rechnungsnr: "RE-2026-0001", datum: "2026-01-15",
  kundennr: "HFX-I99999", kunde: "Praxis Beispiel", produkt: "HFX GOÄ", sales_partner_id: "ad-1",
  ad_name: "AD Eins", typ: "Rechnung", status: "bezahlt", grundgebuehr_netto: 0,
  nutzung_netto: 800, netto: 800, brutto: 952, bezahlt_am: "2026-01-20T10:00:00+00:00",
  erstattet_am: null, provision_angelegt: 1000,
}];

const mocks = vi.hoisted(() => ({
  role: "admin" as string,
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/hooks/useUserRole", () => ({
  useUserRole: () => ({ role: mocks.role, isLoading: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.stubGlobal("ResizeObserver", class {
  observe() {}
  unobserve() {}
  disconnect() {}
});

describe("Auftrag D Schritt 2 – Umsatzaggregation und Zeiträume", () => {
  it("summiert exakt die freigegebenen Admin-Sollwerte 2026", () => {
    const totals = summarizeUmsatzRows(overviewFixture);
    expect(totals.umsatz_netto).toBe(1103.85);
    expect(totals.umsatz_brutto).toBe(1313.57);
    expect(totals.vereinnahmt_brutto).toBe(1134.5);
    expect(totals.offen_brutto).toBe(179.07);
    expect(totals.prov_angelegt).toBe(1410.39);
    expect(totals.vereinnahmt_brutto + totals.offen_brutto).toBe(1313.57);
  });

  it("verwendet aktive Verträge nur aus dem letzten enthaltenen Monat", () => {
    const totals = summarizeUmsatzRows(overviewFixture);
    expect(totals.vertraege_aktiv).toBe(6);
    expect(totals.vertraege_neu).toBe(3);
    expect(totals.vertraege_gekuendigt).toBe(1);
  });

  it("gruppiert je AD und je Team ohne verlorene AD-Zuordnung", () => {
    const ads = aggregateUmsatzRows(overviewFixture, "ad");
    const teams = aggregateUmsatzRows(overviewFixture, "team");
    expect(ads).toHaveLength(2);
    expect(teams).toHaveLength(2);
    expect(teams.find((row) => row.label === "Team Nord")?.memberIds).toEqual(["ad-1"]);
  });

  it("bildet Monat, Quartal und Jahr nach Berliner Kalenderdaten", () => {
    const now = new Date("2026-12-03T12:31:00Z");
    expect(getUmsatzPeriodRange("month", now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(getUmsatzPeriodRange("quarter", now)).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(getUmsatzPeriodRange("year", now)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("gewährt /umsaetze genau den freigegebenen Rollen", () => {
    for (const role of ["user", "regional_lead", "sales_lead", "fibu", "admin"] as const) {
      expect(canAccessRoute("/umsaetze", role)).toBe(true);
    }
    for (const role of ["sales_partner", "tippgeber", "vertragsabteilung"] as const) {
      expect(canAccessRoute("/umsaetze", role)).toBe(false);
    }
  });
});

describe("Auftrag D Schritt 2 – Excel", () => {
  it("verwendet im Bericht exakt die Seitensummen und zwei Blätter", () => {
    const report = buildUmsatzReport(overviewFixture, invoiceFixture);
    expect(report.sheets.map((sheet) => sheet.name)).toEqual(["Übersicht", "Rechnungen"]);
    expect(report.totals.umsatz_netto).toBe(1103.85);
    expect(report.totals.umsatz_brutto).toBe(1313.57);
    expect(report.totals.vereinnahmt_brutto).toBe(1134.5);
    expect(report.totals.offen_brutto).toBe(179.07);
    expect(report.totals.prov_angelegt).toBe(1410.39);
  });

  it("schreibt echte XLSX-Zahlen, Datumswerte, fixierte Kopfzeilen und Autofilter", async () => {
    const buffer = await createUmsatzExcelBuffer(overviewFixture, invoiceFixture);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const overview = workbook.getWorksheet("Übersicht")!;
    const invoices = workbook.getWorksheet("Rechnungen")!;

    expect(overview).toBeDefined();
    expect(invoices).toBeDefined();
    expect(overview.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(overview.autoFilter).toBeDefined();
    expect(invoices.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(invoices.autoFilter).toBeDefined();
    expect(overview.getCell("E4").value).toBe(1103.85);
    expect(overview.getCell("E4").numFmt).toContain("€");
    expect(invoices.getCell("C2").value).toBeInstanceOf(Date);
    expect(invoices.getCell("N2").value).toBe(952);
  });
});

describe("Auftrag D Schritt 2 – Seite", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:31:00Z"));
    mocks.role = "admin";
    mocks.rpc.mockReset();
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "get_umsatz_uebersicht") return { data: overviewFixture, error: null };
      if (name === "get_umsatz_rechnungen") return { data: invoiceFixture, error: null };
      return { data: null, error: new Error(`Unerwarteter Zugriff: ${name}`) };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("zeigt die Admin-Sollwerte und öffnet Rechnungsdetails ausschließlich über RPCs", async () => {
    render(<Umsaetze />);
    expect((await screen.findAllByText(/1\.103,85/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1\.313,57/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1\.134,50/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/179,07/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1\.410,39/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "AD Eins" }));
    expect(await screen.findByText("RE-2026-0001")).toBeInTheDocument();
    expect(mocks.rpc.mock.calls.every(([name]) => String(name).startsWith("get_umsatz_"))).toBe(true);
  });

  it("blendet AD- und Teamfilter für user aus", async () => {
    mocks.role = "user";
    render(<Umsaetze />);
    await screen.findAllByText(/1\.103,85/);
    expect(screen.queryByLabelText("AD")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Regionalleiter-Team")).not.toBeInTheDocument();
    expect(screen.queryByText("ohne Zuordnung")).not.toBeInTheDocument();
  });

  it("sendet den Standardzeitraum 2026 und freie Filter an die RPCs", async () => {
    render(<Umsaetze />);
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("get_umsatz_uebersicht", expect.objectContaining({
      p_from: "2026-01-01",
      p_to: "2026-12-31",
    })));
  });
});
