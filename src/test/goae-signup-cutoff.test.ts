// Offline: testet den realen GOÄ-Provisionsmotor (_shared/goaeCommissions.ts)
// mit gemockter DB — kein Netzwerk, keine Live-Daten, keine echten Verträge.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";

const IMPORT_RE = /^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm;
const SRC = readFileSync(`${process.cwd()}/supabase/functions/_shared/goaeCommissions.ts`, "utf8");
const JS = ts.transpileModule(SRC.replace(IMPORT_RE, ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const modExports: Record<string, any> = {};
new Function("exports", JS)(modExports);
const {
  GOAE_SIGNUP_ABOLISHED_FROM_ISO,
  isGoaeSignupEligible,
  createGoaeCommissions,
} = modExports as {
  GOAE_SIGNUP_ABOLISHED_FROM_ISO: string;
  isGoaeSignupEligible: (createdAt: string | null | undefined) => boolean;
  createGoaeCommissions: (params: any) => Promise<void>;
};

function makeMockSupabase(activeGoaeCount = 5) {
  const inserts: Record<string, any[]> = {};

  const from = (table: string) => {
    let isCount = false;
    const chain: Record<string, any> = {};
    chain.select = (_cols: string, opts?: { count?: string; head?: boolean }) => {
      if (opts?.count) isCount = true;
      return chain;
    };
    for (const m of ["eq", "or", "in"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.insert = (row: unknown) => {
      (inserts[table] ||= []).push(row);
      return Promise.resolve({ data: row, error: null });
    };
    chain.then = (resolve: (v: unknown) => void) => {
      if (table === "invoices" && isCount) return resolve({ count: 1, error: null });
      if (table === "contracts" && isCount) return resolve({ count: activeGoaeCount, error: null });
      if (table === "user_roles") return resolve({ data: [{ role: "user" }], error: null });
      return resolve({ data: [], error: null });
    };
    return chain;
  };

  return { supabase: { from } as any, inserts };
}

const baseParams = (created_at: string, usageNetAmountEffective = 0, activeGoaeCount = 5) => {
  const { supabase, inserts } = makeMockSupabase(activeGoaeCount);
  return {
    inserts,
    params: {
      supabase,
      contract: {
        id: "c-test-1",
        customer_id: "cust-1",
        hfx_customer_number: "TEST-HARNESS-1",
        product_name: "HFX GOÄ - die KI für ihre Privatabrechnung",
        sales_partner_id: "ad-1",
        sales_partner_name: "Digital-Eigen-Vertrieb",
        start_date: "2026-12-01",
        created_at,
        status: "aktiv",
      },
      invoice: { id: "inv-1", invoice_number: "RE-TEST-1" },
      netAmount: usageNetAmountEffective,
      baseNetAmount: 0,
      usageChargeIds: [],
      usageNetAmountEffective,
      periodMonthStr: "2026-12",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      billingPeriod: "2026-12",
      today: new Date("2026-12-02T10:00:00Z"),
      isCarrier: true,
    },
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOÄ Abschlussprovision Stichtag 01.12.2026 (Europe/Berlin)", () => {
  it("verwendet 2026-11-30T23:00:00Z (= 2026-12-01 00:00 Europe/Berlin) als Grenze", () => {
    expect(GOAE_SIGNUP_ABOLISHED_FROM_ISO).toBe("2026-11-30T23:00:00Z");
    expect(isGoaeSignupEligible("2026-11-30T22:59:59Z")).toBe(true);
    expect(isGoaeSignupEligible("2026-11-30T23:00:00Z")).toBe(false);
    expect(isGoaeSignupEligible("2026-11-15T12:00:00Z")).toBe(true);
    expect(isGoaeSignupEligible("2026-12-02T00:00:00Z")).toBe(false);
  });

  it("Fall (a): Abschluss 2026-11-15 erzeugt Abschlussprovision (100 €) + FiBu-Event", async () => {
    const { params, inserts } = baseParams("2026-11-15T10:00:00Z", 0, 5);
    await createGoaeCommissions(params);

    const payouts = inserts["commission_payouts"] ?? [];
    const fibu = inserts["fibu_events"] ?? [];
    expect(payouts).toHaveLength(1);
    expect(payouts[0].payout_trigger).toBe("contract_signup");
    expect(payouts[0].commission_amount).toBe(100);
    expect(fibu).toHaveLength(1);
    expect(fibu[0].source_reference_id).toBe("inv-1:ad-signup");
  });

  it("Fall (b): Abschluss 2026-12-02 + usage_net_amount 200 € → kein Signup (auch nicht bei ≥25 Verträgen), aber 20 € Umsatzprovision + Skip-Log", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { params, inserts } = baseParams("2026-12-02T09:00:00Z", 200, 30);
    await createGoaeCommissions(params);

    const payouts = inserts["commission_payouts"] ?? [];
    const fibu = inserts["fibu_events"] ?? [];
    expect(payouts.filter((p) => p.payout_trigger === "contract_signup")).toHaveLength(0);
    expect(fibu.filter((f) => f.source_reference_id === "inv-1:ad-signup")).toHaveLength(0);

    expect(payouts).toHaveLength(1);
    expect(payouts[0].payout_trigger).toBe("usage_revenue");
    expect(payouts[0].commission_amount).toBe(20);
    expect(fibu).toHaveLength(1);
    expect(fibu[0].source_reference_id).toBe("inv-1:ad-usage");

    const logged = logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("commission-skip");
    expect(logged).toContain("reason=signup_abolished_from_2026-12-01");
  });
});