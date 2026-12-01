import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { INVOICE_STATUS_CONFIG } from "@/lib/invoiceStatus";
import {
  canMarkInvoiceAsPaid,
  formatInvoiceDbError,
  isForbiddenTestCustomerNumber,
} from "@/lib/invoiceErrors";

const mocks = vi.hoisted(() => ({
  role: { isAdmin: true, isFibu: false },
  invoices: [] as any[],
  gaps: [
    {
      id: "gap-1",
      invoice_number: "RE-2026-0025",
      period_description: "Juli 2026",
      reason: "Sequenz-Rollback vor Counter-Umstellung",
      recorded_at: "2026-12-01T10:00:00Z",
      recorded_by_label: "System",
    },
  ],
  statusLogs: [
    {
      id: "log-1",
      invoice_id: "inv-versendet",
      old_status: "entwurf",
      new_status: "versendet",
      changed_at: "2026-11-01T08:00:00Z",
      changed_by_label: "System",
      source: "system",
      note: null,
    },
  ],
  insert: vi.fn(),
  update: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/hooks/useUserRole", () => ({
  useUserRole: () => ({ ...mocks.role }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "admin-1" } } }) },
    functions: { invoke: vi.fn().mockResolvedValue({ data: {}, error: null }) },
    from: vi.fn((table: string) => {
      const dataByTable: Record<string, any[]> = {
        invoices: mocks.invoices,
        contracts: [],
        usage_charges: [],
        invoice_number_gaps: mocks.gaps,
        invoice_status_log: mocks.statusLogs,
      };
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        order: vi.fn(() => Promise.resolve({ data: dataByTable[table] ?? [], error: null })),
        insert: vi.fn((payload: any) => {
          mocks.insert(table, payload);
          return Promise.resolve({ error: null });
        }),
        update: vi.fn((payload: any) => {
          mocks.update(table, payload);
          return { eq: vi.fn(() => Promise.resolve({ error: null })) };
        }),
      };
      return builder;
    }),
  },
}));

import Rechnungen from "@/pages/Rechnungen";

const makeInvoice = (id: string, invoiceNumber: string, status: string) => ({
  id,
  invoice_number: invoiceNumber,
  contract_id: null,
  customer_name: "Praxis Test",
  customer_number: "HFX-I01070",
  rechnungs_email: "test@example.de",
  adresse: null,
  plz: null,
  ort: null,
  positions: [{ description: "HFX GOÄ", quantity: 1, unit_price: 100 }],
  net_amount: 100,
  tax_rate: 19,
  tax_amount: 19,
  gross_amount: 119,
  invoice_date: "2026-11-01",
  due_date: null,
  status,
  email_sent_at: null,
  exported_to_lexware: false,
  notes: null,
  created_at: "2026-11-01T07:00:00Z",
});

describe("C1 Phase 2 – Status, Fehlertexte & Validierung", () => {
  it("führt ohne_versand als '0 € – ohne Versand' in INVOICE_STATUS_CONFIG", () => {
    expect(INVOICE_STATUS_CONFIG.ohne_versand?.label).toBe("0 € – ohne Versand");
  });

  it("erlaubt manuelles 'Als bezahlt markieren' nur für versendet und zahlung_fehlgeschlagen", () => {
    expect(canMarkInvoiceAsPaid("versendet")).toBe(true);
    expect(canMarkInvoiceAsPaid("zahlung_fehlgeschlagen")).toBe(true);
    expect(canMarkInvoiceAsPaid("entwurf")).toBe(false);
    expect(canMarkInvoiceAsPaid("ohne_versand")).toBe(false);
    expect(canMarkInvoiceAsPaid("bezahlt")).toBe(false);
    expect(canMarkInvoiceAsPaid("storniert")).toBe(false);
  });

  it("lehnt Kundennummern mit TEST-HARNESS ab", () => {
    expect(isForbiddenTestCustomerNumber("TEST-HARNESS")).toBe(true);
    expect(isForbiddenTestCustomerNumber("test-harness-01")).toBe(true);
    expect(isForbiddenTestCustomerNumber("HFX-I01070")).toBe(false);
    expect(isForbiddenTestCustomerNumber("")).toBe(false);
    expect(isForbiddenTestCustomerNumber(null)).toBe(false);
  });

  it("übersetzt rohe Datenbankfehler auf Deutsch", () => {
    expect(formatInvoiceDbError({ code: "23505", message: "duplicate key value violates unique constraint" })).toContain(
      "existiert bereits eine Rechnung",
    );
    expect(formatInvoiceDbError({ code: "42501", message: "new row violates row-level security policy" })).toContain(
      "Keine Berechtigung",
    );
    expect(formatInvoiceDbError({ message: "Unzulässiger Rechnungs-Statuswechsel für RE-2026-0001: bezahlt -> entwurf" })).toContain(
      "Unzulässiger Rechnungs-Statuswechsel",
    );
    expect(formatInvoiceDbError({ message: "some raw postgres internal error" })).not.toContain("postgres");
  });
});

describe("C1 Phase 2 – Rechnungen.tsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = { isAdmin: true, isFibu: false };
    mocks.invoices = [
      makeInvoice("inv-versendet", "RE-2026-0090", "versendet"),
      makeInvoice("inv-ohne", "RE-2026-0091", "ohne_versand"),
    ];
  });

  it("entfernt Statusauswahl und Löschknopf, zeigt Statusverlauf und bestätigt 'Als bezahlt markieren'", async () => {
    render(<MemoryRouter><Rechnungen /></MemoryRouter>);
    await screen.findByText("RE-2026-0090");
    expect(screen.getByText("0 € – ohne Versand")).toBeVisible();
    expect(screen.queryByTitle("Löschen")).toBeNull();

    const detailButtons = screen.getAllByTitle("Details");
    fireEvent.click(detailButtons[0]);

    await screen.findByText("Statusverlauf");
    await screen.findByText(/Entwurf → Versendet/);
    expect(screen.queryByText("Status ändern:")).toBeNull();

    const markPaidBtn = screen.getByRole("button", { name: "Als bezahlt markieren" });
    fireEvent.click(markPaidBtn);
    expect(screen.getByText("Rechnung als bezahlt markieren?")).toBeVisible();

    const confirmButtons = screen.getAllByRole("button", { name: "Als bezahlt markieren" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith("invoices", { status: "bezahlt" });
    });
  });

  it("verbietet TEST-HARNESS und sperrt das Rechnungsdatum auf heute bei 'Neue Rechnung'", async () => {
    render(<MemoryRouter><Rechnungen /></MemoryRouter>);
    await screen.findByText("RE-2026-0090");

    fireEvent.click(screen.getByRole("button", { name: "Neue Rechnung" }));
    const todayIso = new Date().toISOString().split("T")[0];
    const dateInputs = document.querySelectorAll('input[type="date"]');
    expect((dateInputs[0] as HTMLInputElement).value).toBe(todayIso);
    expect((dateInputs[0] as HTMLInputElement).disabled).toBe(true);

    const textInputs = screen.getAllByRole("textbox");
    fireEvent.change(textInputs[0], { target: { value: "Praxis Muster" } });
    fireEvent.change(textInputs[1], { target: { value: "TEST-HARNESS-99" } });

    fireEvent.click(screen.getByRole("button", { name: "Rechnung erstellen" }));
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Ungültige Kundennummer", variant: "destructive" }),
    );
  });

  it("zeigt den Bereich 'Nummernlücken' nur lesend für Fibu und blendet 'Als bezahlt markieren' für Fibu aus", async () => {
    mocks.role = { isAdmin: false, isFibu: true };
    render(<MemoryRouter><Rechnungen /></MemoryRouter>);
    await screen.findByText("RE-2026-0090");

    const detailButtons = screen.getAllByTitle("Details");
    fireEvent.click(detailButtons[0]);
    await screen.findByText("Statusverlauf");
    expect(screen.queryByRole("button", { name: "Als bezahlt markieren" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));

    const gapsTab = screen.getByRole("tab", { name: /Nummernlücken/ });
    fireEvent.mouseDown(gapsTab);
    fireEvent.click(gapsTab);
    await screen.findByText("RE-2026-0025");
    expect(screen.getByText("Sequenz-Rollback vor Counter-Umstellung")).toBeVisible();
  });
});