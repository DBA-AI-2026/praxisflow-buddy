import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { isTestCustomer } from "../../supabase/functions/_shared/testCustomers";
import { isTestHfx } from "@/lib/testData";
import { isTestClusterCustomer } from "@/lib/commissionReport";
import {
  WaiveRefundDialog,
  isOpenRefundInvoice,
} from "@/components/rechnungen/InvoiceStornoDialogs";
import { berlinMidnightToUtcIso, nextDayIso } from "@/lib/fibuExport";

describe("Auftrag #34 Schritt B1: Gemeinsame Testkunden-Erkennung", () => {
  const SQL_CASES: Array<[string | null | undefined, boolean]> = [
    ["HFX-I01070", true],
    ["HFX-I01070-01", true],
    ["hfx-i01070-t4", true],
    ["  hfx-i01070  ", true],
    ["TEST-HARNESS", true],
    ["TEST-HARNESS-2026-01", true],
    ["test-harness-xyz", true],
    ["HFX-001114", true],
    ["hfx-001114", true],
    ["HFX-001114-V0000009", true],
    ["HFX-I01123", true],
    ["hfx-i01123", true],
    ["HFX-I01123-V0000012", true],
    ["HFX-0011140", false],
    ["HFX-I011230", false],
    ["HFX-I01101", false],
    ["", false],
    [null, false],
    [undefined, false],
  ];

  it("isTestCustomer, isTestHfx und isTestClusterCustomer stimmen 1:1 mit public.is_test_customer überein", () => {
    for (const [input, expected] of SQL_CASES) {
      expect(isTestCustomer(input), `isTestCustomer(${JSON.stringify(input)})`).toBe(expected);
      expect(isTestHfx(input), `isTestHfx(${JSON.stringify(input)})`).toBe(expected);
      expect(isTestClusterCustomer(input), `isTestClusterCustomer(${JSON.stringify(input)})`).toBe(expected);
    }
  });
});

describe("Auftrag #34 Schritt B2: Verzicht-Dialog & Offene-Erstattungen-Filter", () => {
  const baseInvoice = {
    id: "inv-13",
    invoice_number: "RE-2026-0013",
    customer_name: "Peter Test",
    gross_amount: 47.12,
  };

  it("WaiveRefundDialog zeigt Endgültigkeits-Hinweis, erzwingt Pflichtbegründung und übermittelt getrimmten Text", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <WaiveRefundDialog
        invoice={baseInvoice}
        submitting={false}
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText(/Der Vermerk ist endgültig und nicht änderbar\./)).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: "Verzicht vermerken" });
    expect(submitBtn).toBeDisabled();

    const textarea = screen.getByLabelText(/Begründung/i);
    fireEvent.change(textarea, { target: { value: "   " } });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "  Zahler verzichtet auf Erstattung  " } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("inv-13", "Zahler verzichtet auf Erstattung");
  });

  it("WaiveRefundDialog bleibt für Nicht-Admin geschlossen (invoice=null)", () => {
    const isAdmin = false;
    render(
      <WaiveRefundDialog
        invoice={isAdmin ? baseInvoice : null}
        submitting={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Verzicht auf Erstattung vermerken/i)).not.toBeInTheDocument();
  });

  it("isOpenRefundInvoice entfernt Rechnung nach Verzicht aus 'Erstattungen offen'", () => {
    const paidIds = new Set(["inv-13"]);

    expect(
      isOpenRefundInvoice(
        { id: "inv-13", status: "storniert", document_type: "rechnung", refunded_at: null, refund_waived_at: null },
        paidIds,
      ),
    ).toBe(true);

    expect(
      isOpenRefundInvoice(
        {
          id: "inv-13",
          status: "storniert",
          document_type: "rechnung",
          refunded_at: null,
          refund_waived_at: "2026-12-04T11:00:00.000Z",
        },
        paidIds,
      ),
    ).toBe(false);

    expect(
      isOpenRefundInvoice(
        { id: "inv-13", status: "storniert", document_type: "stornorechnung", refunded_at: null, refund_waived_at: null },
        paidIds,
      ),
    ).toBe(false);
  });
});

describe("Auftrag #34 Schritt D: Buchhaltung Zeitgrenzen Europe/Berlin", () => {
  const inPeriod = (occurredAtIso: string, fromDate: string, toDate: string) => {
    const ts = new Date(occurredAtIso).getTime();
    const lo = new Date(berlinMidnightToUtcIso(fromDate)).getTime();
    const hi = new Date(berlinMidnightToUtcIso(nextDayIso(toDate))).getTime();
    return ts >= lo && ts < hi;
  };

  it("Vorfall am 31.01.2026 23:30 Europe/Berlin (MEZ) zählt zum Januar, nicht zum Februar", () => {
    const eventJan31Berlin2330 = "2026-01-31T22:30:00.000Z";
    expect(inPeriod(eventJan31Berlin2330, "2026-01-01", "2026-01-31")).toBe(true);
    expect(inPeriod(eventJan31Berlin2330, "2026-02-01", "2026-02-28")).toBe(false);
  });

  it("Vorfall am 31.03.2026 23:30 Europe/Berlin (MESZ) zählt zum März, nicht zum April", () => {
    const eventMar31Berlin2330 = "2026-03-31T21:30:00.000Z";
    expect(inPeriod(eventMar31Berlin2330, "2026-03-01", "2026-03-31")).toBe(true);
    expect(inPeriod(eventMar31Berlin2330, "2026-04-01", "2026-04-30")).toBe(false);
  });

  it("Obergrenze 00:00 Berlin des Folgetags ist exklusiv (01.04. 00:00 Berlin gehört zum April)", () => {
    const apr1Berlin0000 = "2026-03-31T22:00:00.000Z";
    expect(inPeriod(apr1Berlin0000, "2026-03-01", "2026-03-31")).toBe(false);
    expect(inPeriod(apr1Berlin0000, "2026-04-01", "2026-04-30")).toBe(true);
  });
});