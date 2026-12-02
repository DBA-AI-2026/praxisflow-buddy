import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  GOAE_PACKAGES,
  GOAE_PRODUCT_NAME,
  GOAE_PACKAGE_CUTOFF_UTC_ISO,
  buildGrandfatheredPackageStamp,
  buildNewPackageStamp,
  computePackageEffectiveFrom,
  isGoaePackageTier,
  isPackageSelectableContract,
  isPostPackageCutoff,
  isPrePackageCutoff,
  recommendGoaePackage,
  stampGrandfatheredGoaePackageIfEligible,
} from "@/lib/goaePackages";
import * as sharedGoaePackages from "../../supabase/functions/_shared/goaePackages.ts";

const { mockSupabaseFrom, mockFunctionsInvoke } = vi.hoisted(() => ({
  mockSupabaseFrom: vi.fn(),
  mockFunctionsInvoke: vi.fn(),
}));

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    from: mockSupabaseFrom,
    functions: { invoke: mockFunctionsInvoke },
  },
}));

vi.mock("@/lib/customerEvents", () => ({
  logCustomerStatusChange: vi.fn().mockResolvedValue(undefined),
}));

import { changeContractStatus } from "@/lib/contractStatusActions";

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("GOÄ Paketmodell Phase 2a + 2b — SSOT & Stichtag", () => {
  it("hält src/lib/goaePackages.ts und _shared/goaePackages.ts synchron", () => {
    expect(sharedGoaePackages.GOAE_PRODUCT_NAME).toBe(GOAE_PRODUCT_NAME);
    expect(sharedGoaePackages.GOAE_PACKAGE_CUTOFF_UTC_ISO).toBe(GOAE_PACKAGE_CUTOFF_UTC_ISO);
    expect(sharedGoaePackages.GOAE_PACKAGES).toEqual(GOAE_PACKAGES);
    expect(GOAE_PACKAGES.basis).toMatchObject({ priceNet: 29, includedUnits: 25, overageUnitPrice: 1.2 });
    expect(GOAE_PACKAGES.pro).toMatchObject({ priceNet: 99, includedUnits: 100, overageUnitPrice: 0.99 });
    expect(GOAE_PACKAGES.max).toMatchObject({ priceNet: 249, includedUnits: 300, overageUnitPrice: 0.79 });
  });

  it("trennt exakt an 2027-01-01 00:00 Europe/Berlin (2026-12-31T23:00:00.000Z)", () => {
    const justBefore = "2026-12-31T22:59:59.999Z";
    const exactCutoff = "2026-12-31T23:00:00.000Z";

    expect(isPrePackageCutoff(justBefore)).toBe(true);
    expect(isPostPackageCutoff(justBefore)).toBe(false);
    expect(isPackageSelectableContract(GOAE_PRODUCT_NAME, justBefore)).toBe(false);

    expect(isPrePackageCutoff(exactCutoff)).toBe(false);
    expect(isPostPackageCutoff(exactCutoff)).toBe(true);
    expect(isPackageSelectableContract(GOAE_PRODUCT_NAME, exactCutoff)).toBe(true);
    expect(isPackageSelectableContract("HFX EBM", exactCutoff)).toBe(false);
  });

  it("berechnet package_effective_from als Aktivierungsdatum in Berlin, frühestens 2027-01-01", () => {
    expect(computePackageEffectiveFrom(new Date("2026-12-15T10:00:00Z"))).toBe("2027-01-01");
    expect(computePackageEffectiveFrom(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(computePackageEffectiveFrom(new Date("2027-01-18T14:00:00Z"))).toBe("2027-01-18");
  });

  it("stempelt Neuverträge mit Katalogwerten, overage_price_cap=NULL, monthly_price=0 und ohne 49-€-Waiver", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-12T09:00:00Z"));

    expect(buildNewPackageStamp("basis")).toEqual({
      package_tier: "basis",
      package_price_net: 29,
      package_included_units: 25,
      package_overage_unit_price: 1.2,
      overage_price_cap: null,
      package_effective_from: "2027-01-12",
      monthly_price: 0,
      base_fee_waived: false,
      base_fee_waived_until: null,
    });
    expect(buildNewPackageStamp("pro")).toMatchObject({
      package_tier: "pro",
      package_price_net: 99,
      package_included_units: 100,
      package_overage_unit_price: 0.99,
      overage_price_cap: null,
      monthly_price: 0,
      base_fee_waived: false,
      base_fee_waived_until: null,
    });
    expect(buildNewPackageStamp("max")).toMatchObject({
      package_tier: "max",
      package_price_net: 249,
      package_included_units: 300,
      package_overage_unit_price: 0.79,
      overage_price_cap: null,
      monthly_price: 0,
      base_fee_waived: false,
      base_fee_waived_until: null,
    });
    expect(isGoaePackageTier("invalid")).toBe(false);
  });

  it("berechnet Paketvorschlag aus 30-Tage-Hochrechnung an den exakten Schwellenwerten 83/84 und 251/252", () => {
    const ref = new Date("2027-01-31T12:00:00Z");
    const start15d = "2027-01-16T12:00:00Z"; // 15 Tage → Faktor 2 auf 30 Tage
    const start30d = "2027-01-01T12:00:00Z"; // 30 Tage → Faktor 1

    expect(recommendGoaePackage({ invoiceCountTotal: null, trialStartAt: start30d, referenceDate: ref })).toEqual({
      tier: "basis",
      projectedMonthlyUnits: null,
      basedOnUsage: false,
    });
    expect(recommendGoaePackage({ invoiceCountTotal: 0, trialStartAt: start30d, referenceDate: ref }).tier).toBe("basis");
    expect(recommendGoaePackage({ invoiceCountTotal: 83, trialStartAt: start30d, referenceDate: ref })).toEqual({
      tier: "basis",
      projectedMonthlyUnits: 83,
      basedOnUsage: true,
    });
    expect(recommendGoaePackage({ invoiceCountTotal: 84, trialStartAt: start30d, referenceDate: ref })).toEqual({
      tier: "pro",
      projectedMonthlyUnits: 84,
      basedOnUsage: true,
    });
    expect(recommendGoaePackage({ invoiceCountTotal: 251, trialStartAt: start30d, referenceDate: ref })).toEqual({
      tier: "pro",
      projectedMonthlyUnits: 251,
      basedOnUsage: true,
    });
    expect(recommendGoaePackage({ invoiceCountTotal: 252, trialStartAt: start30d, referenceDate: ref })).toEqual({
      tier: "max",
      projectedMonthlyUnits: 252,
      basedOnUsage: true,
    });
    // 42 in 15 Tagen → 84 in 30 Tagen → Pro
    expect(recommendGoaePackage({ invoiceCountTotal: 42, trialStartAt: start15d, referenceDate: ref })).toEqual({
      tier: "pro",
      projectedMonthlyUnits: 84,
      basedOnUsage: true,
    });
  });
});

describe("Phase 2a.2 — Besitzstand-Stempel bei Aktivierung (alle 5 Pfade, non-blocking)", () => {
  function makeMockClient(row: Record<string, unknown> | null, updateError: { message: string } | null = null) {
    const updateCalls: Array<{ payload: Record<string, unknown> }> = [];
    const client = {
      from: vi.fn((table: string) => {
        if (table !== "contracts") throw new Error(`unexpected table ${table}`);
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: row, error: null }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            updateCalls.push({ payload });
            return {
              eq: () => ({
                is: async () => ({ error: updateError }),
              }),
            };
          },
        };
      }),
    };
    return { client, updateCalls };
  }

  it("stempelt Alt-GOÄ-Vertrag (vor 2027-01-01, package_tier NULL) mit 0,99-Deckel und frühestens 2027-01-01", async () => {
    const { client, updateCalls } = makeMockClient({
      id: "c-legacy",
      product_name: GOAE_PRODUCT_NAME,
      created_at: "2026-10-15T10:00:00Z",
      package_tier: null,
    });

    const resDec = await stampGrandfatheredGoaePackageIfEligible(client, "c-legacy", {
      activationDate: new Date("2026-12-10T10:00:00Z"),
      origin: "test_dec",
    });
    expect(resDec).toEqual({ stamped: true });
    expect(updateCalls[0].payload).toEqual(buildGrandfatheredPackageStamp(new Date("2026-12-10T10:00:00Z")));
    expect(updateCalls[0].payload.package_effective_from).toBe("2027-01-01");
    expect(updateCalls[0].payload.overage_price_cap).toBe(0.99);

    const resJan = await stampGrandfatheredGoaePackageIfEligible(client, "c-legacy", {
      activationDate: new Date("2027-01-20T10:00:00Z"),
      origin: "test_jan",
    });
    expect(resJan).toEqual({ stamped: true });
    expect(updateCalls[1].payload.package_effective_from).toBe("2027-01-20");
  });

  it("überspringt Verträge ab 2027-01-01, bereits gestempelte Verträge und Nicht-GOÄ-Verträge", async () => {
    const postCutoff = makeMockClient({
      id: "c-new",
      product_name: GOAE_PRODUCT_NAME,
      created_at: "2027-01-02T08:00:00Z",
      package_tier: null,
    });
    expect(await stampGrandfatheredGoaePackageIfEligible(postCutoff.client, "c-new")).toEqual({
      stamped: false,
      skippedReason: "post_cutoff",
    });
    expect(postCutoff.updateCalls).toHaveLength(0);

    const already = makeMockClient({
      id: "c-already",
      product_name: GOAE_PRODUCT_NAME,
      created_at: "2026-08-01T08:00:00Z",
      package_tier: "pro",
    });
    expect(await stampGrandfatheredGoaePackageIfEligible(already.client, "c-already")).toEqual({
      stamped: false,
      skippedReason: "already_stamped",
    });
    expect(already.updateCalls).toHaveLength(0);

    const nonGoae = makeMockClient({
      id: "c-ebm",
      product_name: "HFX EBM",
      created_at: "2026-08-01T08:00:00Z",
      package_tier: null,
    });
    expect(await stampGrandfatheredGoaePackageIfEligible(nonGoae.client, "c-ebm")).toEqual({
      stamped: false,
      skippedReason: "not_goae",
    });
  });

  it("blockiert Aktivierung in changeContractStatus niemals bei Fehler im Besitzstand-Stempel", async () => {
    mockFunctionsInvoke.mockResolvedValue({ data: {}, error: null });
    let contractUpdateCount = 0;
    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === "contracts") {
        return {
          update: () => {
            contractUpdateCount++;
            if (contractUpdateCount === 1) {
              // Status-Update auf 'aktiv' gelingt
              return { eq: async () => ({ error: null }) };
            }
            // Besitzstand-Update simuliert DB-Fehler
            return { eq: () => ({ is: async () => ({ error: { message: "simulated stamp failure" } }) }) };
          },
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "c-1",
                  product_name: GOAE_PRODUCT_NAME,
                  created_at: "2026-09-01T10:00:00Z",
                  package_tier: null,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "leads") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          update: () => ({ eq: async () => ({ error: null }) }),
        };
      }
      if (table === "praxen") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "p-1" }, error: null }) }) }),
        };
      }
      return {
        update: () => ({ eq: () => ({ is: async () => ({ error: null }) }) }),
      };
    });

    const queryClient = { invalidateQueries: vi.fn() } as any;
    const result = await changeContractStatus({
      contractId: "c-1",
      newStatus: "aktiv",
      oldStatus: "eingegangen",
      hfxCustomerNumber: "HFX-I01150",
      userId: "u-admin",
      queryClient,
      contract: {
        id: "c-1",
        stripe_customer_id: "cus_test",
        customer_id: null,
        hfx_customer_number: "HFX-I01150",
        product_name: GOAE_PRODUCT_NAME,
        praxis: "Testpraxis",
        customer_name: "Test",
      } as any,
    });

    expect(result.success).toBe(true);
    expect(contractUpdateCount).toBe(2);
  });

  it("verdrahtet alle 4 Aktivierungspfade in stripe-webhook sowie buchen-submit und qodia-initiate-booking", () => {
    const webhookSrc = readFileSync(resolve("supabase/functions/stripe-webhook/index.ts"), "utf8");
    expect(webhookSrc).toContain('origin: "demo_booking"');
    expect(webhookSrc).toContain('origin: "contract_activation"');
    expect(webhookSrc).toContain('origin: "sepa_mandate_activation"');
    expect(webhookSrc).toContain('origin: "sibling_sweep"');
    expect(webhookSrc.match(/stampGrandfatheredGoaePackageIfEligible\(/g)?.length).toBe(4);

    const buchenSubmitSrc = readFileSync(resolve("supabase/functions/buchen-submit/index.ts"), "utf8");
    const idxStamp = buchenSubmitSrc.indexOf("buildNewPackageStamp(");
    const idxMandate = buchenSubmitSrc.indexOf("/functions/v1/send-mandate-setup");
    expect(idxStamp).toBeGreaterThan(-1);
    expect(idxMandate).toBeGreaterThan(idxStamp);

    const initiateSrc = readFileSync(resolve("supabase/functions/qodia-initiate-booking/index.ts"), "utf8");
    expect(initiateSrc).toContain("isPackageSelectableContract(product_name, openContract.created_at)");
    expect(initiateSrc).toContain("isPackageSelectableContract(product_name, nowTs)");
  });
});