import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  computeEffectiveEndDate,
  getContractCancellationDisplay,
  isDerivedCancelled,
} from "@/lib/contractLifecycle";
import { countDistinctCustomers } from "@/lib/multiLocation";
import { PipelineKpiBar } from "@/components/pipeline/PipelineKpiBar";

const mockUpdatePayloads: Record<string, unknown>[] = [];
const mockEqCalls: Array<[string, unknown]> = [];
const mockCustomerEvents: Record<string, unknown>[] = [];
let mockUpdateResult: { data: { id: string }[] | null; error: { message: string } | null } = {
  data: [{ id: "contract-1" }],
  error: null,
};

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "contracts") {
        return {
          update: (payload: Record<string, unknown>) => {
            mockUpdatePayloads.push(payload);
            const chain = {
              eq: (col: string, val: unknown) => {
                mockEqCalls.push([col, val]);
                return chain;
              },
              select: async () => mockUpdateResult,
            };
            return chain;
          },
        };
      }
      if (table === "customer_events") {
        return {
          insert: async (row: Record<string, unknown>) => {
            mockCustomerEvents.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table write in 2b test: ${table}`);
    },
  },
}));

import {
  recordContractCancellation,
  revokeContractCancellation,
} from "@/lib/contractCancellationActions";

describe("Kündigungsmanagement 2b — abgeleitete Anzeige (Modell A)", () => {
  it("zeigt 'gekündigt – läuft aus zum TT.MM.' wenn aktiv und effective_end_date >= heute", () => {
    const future = getContractCancellationDisplay(
      { status: "aktiv", effective_end_date: "2026-12-31" },
      "2026-12-02",
    );
    expect(future).toEqual({
      kind: "running_out",
      label: "gekündigt – läuft aus zum 31.12.",
      effectiveEndDate: "2026-12-31",
    });

    const today = getContractCancellationDisplay(
      { status: "aktiv", effective_end_date: "2026-12-02" },
      "2026-12-02",
    );
    expect(today).toEqual({
      kind: "running_out",
      label: "gekündigt – läuft aus zum 02.12.",
      effectiveEndDate: "2026-12-02",
    });
  });

  it("zeigt 'gekündigt – Beendigung ausstehend zum 30.11.' für Kurzweg/Schöttler am 02.12.2026 vor Sweep-Kipp", () => {
    const kurzweg = getContractCancellationDisplay(
      { status: "aktiv", effective_end_date: "2026-11-30" },
      "2026-12-02",
    );
    expect(kurzweg).toEqual({
      kind: "pending_end",
      label: "gekündigt – Beendigung ausstehend zum 30.11.",
      effectiveEndDate: "2026-11-30",
    });
  });

  it("zeigt 'Beendet' nach Sweep-Kipp und null für normale aktive Verträge", () => {
    expect(
      getContractCancellationDisplay({ status: "beendet", effective_end_date: "2026-11-30" }, "2026-12-02"),
    ).toEqual({
      kind: "ended",
      label: "Beendet",
      effectiveEndDate: "2026-11-30",
    });
    expect(
      getContractCancellationDisplay({ status: "aktiv", effective_end_date: null }, "2026-12-02"),
    ).toBeNull();
  });

  it("berechnet Vorschlag für effective_end_date und respektiert Kurzweg/Schöttler-Daten", () => {
    expect(computeEffectiveEndDate("2026-11-03", 0)).toBe("2026-11-30");
    expect(computeEffectiveEndDate("2026-11-30", 0)).toBe("2026-11-30");
    expect(computeEffectiveEndDate("2026-11-03", 1)).toBe("2026-12-31");
  });

  it("hält #17-Zählinvariante ein: Gekündigt zählt abgeleitete Verträge auf derselben Basis wie Aktiv", () => {
    const contracts = [
      { id: "c1", customer_id: "cust-1", status: "aktiv", effective_end_date: null },
      { id: "c2", customer_id: "cust-2", status: "aktiv", effective_end_date: "2026-11-30" },
      { id: "c3", customer_id: "cust-3", status: "aktiv", effective_end_date: "2026-12-31" },
      { id: "c4", customer_id: "cust-4", status: "beendet", effective_end_date: "2026-10-31" },
    ];
    expect(countDistinctCustomers(contracts.filter((c) => c.status === "aktiv"))).toBe(3);
    expect(countDistinctCustomers(contracts.filter((c) => isDerivedCancelled(c)))).toBe(2);
    expect(countDistinctCustomers(contracts.filter((c) => c.status === "beendet"))).toBe(1);
    expect(countDistinctCustomers(contracts)).toBe(4);
  });
});

describe("Kündigungsmanagement 2b — Schreibpfad & Edit-Schutz", () => {
  beforeEach(() => {
    mockUpdatePayloads.length = 0;
    mockEqCalls.length = 0;
    mockCustomerEvents.length = 0;
    mockUpdateResult = { data: [{ id: "contract-1" }], error: null };
  });

  it("schreibt nur cancellation_date + effective_end_date auf aktivem Vertrag, nie status/invoices/fibu, und loggt Audit-Event", async () => {
    const res = await recordContractCancellation({
      contractId: "contract-1",
      cancellationDate: "2026-11-03",
      effectiveEndDate: "2026-11-30",
      hfxCustomerNumber: "HFX-I01130",
      userId: "admin-1",
    });

    expect(res.success).toBe(true);
    expect(mockUpdatePayloads).toEqual([
      { cancellation_date: "2026-11-03", effective_end_date: "2026-11-30" },
    ]);
    expect(mockUpdatePayloads[0]).not.toHaveProperty("status");
    expect(mockEqCalls).toEqual([
      ["id", "contract-1"],
      ["status", "aktiv"],
    ]);
    expect(mockCustomerEvents).toHaveLength(1);
    expect(mockCustomerEvents[0]).toMatchObject({
      event_type: "CONTRACT_CANCELLATION_RECORDED",
      entity_type: "contract",
      entity_id: "contract-1",
      contract_id: "contract-1",
      hfx_customer_number: "HFX-I01130",
      event_data: {
        action: "recorded",
        cancellation_date: "2026-11-03",
        effective_end_date: "2026-11-30",
        source: "kunden_dialog_vertrag_tab",
      },
    });
  });

  it("lehnt Wirkungsdatum vor Kündigungsdatum ab, ohne zu schreiben", async () => {
    const res = await recordContractCancellation({
      contractId: "contract-1",
      cancellationDate: "2026-12-01",
      effectiveEndDate: "2026-11-30",
      userId: "admin-1",
    });
    expect(res.success).toBe(false);
    expect(mockUpdatePayloads).toHaveLength(0);
    expect(mockCustomerEvents).toHaveLength(0);
  });

  it("widerruft Kündigung auf aktivem Vertrag und loggt action='revoked'", async () => {
    const res = await revokeContractCancellation({
      contractId: "contract-1",
      previousCancellationDate: "2026-11-03",
      previousEffectiveEndDate: "2026-11-30",
      hfxCustomerNumber: "HFX-I01130",
      userId: "admin-1",
    });
    expect(res.success).toBe(true);
    expect(mockUpdatePayloads).toEqual([{ cancellation_date: null, effective_end_date: null }]);
    expect(mockEqCalls).toEqual([
      ["id", "contract-1"],
      ["status", "aktiv"],
    ]);
    expect(mockCustomerEvents[0]).toMatchObject({
      event_type: "CONTRACT_CANCELLATION_RECORDED",
      event_data: {
        action: "revoked",
        cancellation_date: null,
        effective_end_date: null,
        previous_cancellation_date: "2026-11-03",
        previous_effective_end_date: "2026-11-30",
      },
    });
  });

  it("lehnt Speichern ab, wenn Vertrag nicht mehr 'aktiv' ist (z. B. nach Sweep-Kipp)", async () => {
    mockUpdateResult = { data: [], error: null };
    const res = await recordContractCancellation({
      contractId: "contract-beendet",
      cancellationDate: "2026-11-30",
      effectiveEndDate: "2026-11-30",
      userId: "admin-1",
    });
    expect(res.success).toBe(false);
    expect(mockCustomerEvents).toHaveLength(0);
  });

  it("schützt cancellation_date und effective_end_date im Vertraege.tsx Edit-Pfad (restRecord)", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/vertrieb/Vertraege.tsx"),
      "utf8",
    );
    expect(src).toContain("delete (restRecord as any).cancellation_date;");
    expect(src).toContain("delete (restRecord as any).effective_end_date;");
  });
});

describe("Kündigungsmanagement Phase A — Anzeige-Konsistenz (Vertraege & PipelineKpiBar)", () => {
  it("PipelineKpiBar zählt aktive Verträge mit effective_end_date in 'Gekündigt (30 T.)' über cancellation_date ?? updated_at und schließt 'beendet' aus", () => {
    const now = new Date();
    const daysAgoIso = (days: number) => {
      const d = new Date(now);
      d.setDate(d.getDate() - days);
      return d.toISOString().slice(0, 10);
    };
    const daysAheadIso = (days: number) => {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      return d.toISOString().slice(0, 10);
    };

    const contracts = [
      // 1) aktiv + effective_end_date in der Zukunft + cancellation_date vor 5 Tagen (updated_at alt) → ZÄHLT
      {
        id: "c-running-recent",
        status: "aktiv",
        cancellation_date: daysAgoIso(5),
        effective_end_date: daysAheadIso(25),
        updated_at: "2026-01-01T00:00:00Z",
        monthly_price: 100,
      },
      // 2) aktiv + effective_end_date in der Zukunft + cancellation_date vor 45 Tagen → ZÄHLT NICHT (außerhalb 30 T.)
      {
        id: "c-running-old",
        status: "aktiv",
        cancellation_date: daysAgoIso(45),
        effective_end_date: daysAheadIso(10),
        updated_at: now.toISOString(),
        monthly_price: 50,
      },
      // 3) beendet mit aktuellem Datum → ZÄHLT NICHT in Gekündigt
      {
        id: "c-beendet",
        status: "beendet",
        cancellation_date: daysAgoIso(2),
        effective_end_date: daysAgoIso(1),
        updated_at: now.toISOString(),
        monthly_price: 0,
      },
      // 4) normaler aktiver Vertrag ohne Kündigung → ZÄHLT NICHT
      {
        id: "c-aktiv-normal",
        status: "aktiv",
        cancellation_date: null,
        effective_end_date: null,
        updated_at: now.toISOString(),
        monthly_price: 200,
      },
      // 5) Altstatus gekuendigt ohne cancellation_date, updated_at vor 3 Tagen → Fallback updated_at, ZÄHLT
      {
        id: "c-legacy",
        status: "gekuendigt",
        cancellation_date: null,
        effective_end_date: null,
        updated_at: new Date(now.getTime() - 3 * 86400_000).toISOString(),
        monthly_price: 0,
      },
    ];

    render(
      React.createElement(PipelineKpiBar, {
        tab: "kunden",
        allLeads: [],
        allContracts: contracts,
        kundeLeads: [],
        activeCustomerCount: 3,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Kennzahlen/i }));
    const labelEl = screen.getByText("Gekündigt (30 T.)");
    const valueEl = labelEl.parentElement?.querySelector("p.text-lg");
    expect(valueEl?.textContent).toBe("2");
  });

  it("Vertraege.tsx nutzt isDerivedCancelled für Kachel und Filter 'gekuendigt', während 'aktiv' unverändert bleibt", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/vertrieb/Vertraege.tsx"),
      "utf8",
    );
    expect(src).toContain('statusFilter === "gekuendigt"');
    expect(src).toContain('s === "gekuendigt" ? isDerivedCancelled(c) : c.status === s');
    expect(src).toContain('import { getCancellationPeriodForProducts, isDerivedCancelled } from "@/lib/contractLifecycle";');
  });
});