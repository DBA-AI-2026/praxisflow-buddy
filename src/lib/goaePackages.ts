import { isGoaeProduct } from "@/lib/multiLocation";

// ⚠ SYNCHRONIZE MIT supabase/functions/_shared/goaePackages.ts
// Änderungen an Katalog, Schwellenwerten, Stichtag oder Stempel-Logik IMMER in beiden Dateien anpassen.

export const GOAE_PRODUCT_NAME = "HFX GOÄ - die KI für ihre Privatabrechnung";

/** Stichtag Paketmodell: 2027-01-01 00:00:00 Europe/Berlin (= 2026-12-31T23:00:00.000Z, MEZ/UTC+1). */
export const GOAE_PACKAGE_CUTOFF_UTC_ISO = "2026-12-31T23:00:00.000Z";
export const GOAE_PACKAGE_CUTOFF_MS = Date.parse(GOAE_PACKAGE_CUTOFF_UTC_ISO);
export const GOAE_PACKAGE_MIN_EFFECTIVE_DATE = "2027-01-01";
export const GRANDFATHERED_OVERAGE_PRICE_CAP = 0.99;

export type GoaePackageTier = "basis" | "pro" | "max";

export interface GoaePackageSpec {
  tier: GoaePackageTier;
  label: string;
  priceNet: number;
  includedUnits: number;
  overageUnitPrice: number;
}

export const GOAE_PACKAGES: Record<GoaePackageTier, GoaePackageSpec> = {
  basis: {
    tier: "basis",
    label: "Basis",
    priceNet: 29,
    includedUnits: 25,
    overageUnitPrice: 1.2,
  },
  pro: {
    tier: "pro",
    label: "Pro",
    priceNet: 99,
    includedUnits: 100,
    overageUnitPrice: 0.99,
  },
  max: {
    tier: "max",
    label: "Max",
    priceNet: 249,
    includedUnits: 300,
    overageUnitPrice: 0.79,
  },
};

export const GOAE_PACKAGE_LIST: readonly GoaePackageSpec[] = [
  GOAE_PACKAGES.basis,
  GOAE_PACKAGES.pro,
  GOAE_PACKAGES.max,
];

export function isGoaePackageTier(value: unknown): value is GoaePackageTier {
  return value === "basis" || value === "pro" || value === "max";
}

function parseTimestampMs(input: string | Date | null | undefined): number | null {
  if (!input) return null;
  const ms = input instanceof Date ? input.getTime() : Date.parse(input);
  return Number.isFinite(ms) ? ms : null;
}

/** Lokales ISO-Datum (YYYY-MM-DD) in Europe/Berlin. */
export function toBerlinIsoDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** true, wenn der Zeitstempel strikt vor 2027-01-01 00:00 Europe/Berlin liegt. */
export function isPrePackageCutoff(dateInput: string | Date | null | undefined): boolean {
  const ms = parseTimestampMs(dateInput);
  return ms !== null && ms < GOAE_PACKAGE_CUTOFF_MS;
}

/** true, wenn der Zeitstempel ab 2027-01-01 00:00 Europe/Berlin liegt. */
export function isPostPackageCutoff(dateInput: string | Date | null | undefined): boolean {
  const ms = parseTimestampMs(dateInput);
  return ms !== null && ms >= GOAE_PACKAGE_CUTOFF_MS;
}

/** true, wenn ein Vertrag auf /buchen die Paketauswahl (Basis/Pro/Max) zeigt. */
export function isPackageSelectableContract(
  productName: string | null | undefined,
  createdAt: string | Date | null | undefined,
): boolean {
  return isGoaeProduct(productName) && isPostPackageCutoff(createdAt);
}

/** Aktivierungsdatum in Europe/Berlin, frühestens 2027-01-01. */
export function computePackageEffectiveFrom(activationDate: Date = new Date()): string {
  const berlinDate = toBerlinIsoDate(activationDate);
  return berlinDate >= GOAE_PACKAGE_MIN_EFFECTIVE_DATE
    ? berlinDate
    : GOAE_PACKAGE_MIN_EFFECTIVE_DATE;
}

export interface GrandfatheredPackageStamp {
  package_tier: "basis";
  package_price_net: number;
  package_included_units: number;
  package_overage_unit_price: number;
  overage_price_cap: number;
  package_effective_from: string;
}

/** Besitzstand-Stempel für Altverträge (created_at < 2027-01-01 Europe/Berlin). */
export function buildGrandfatheredPackageStamp(
  activationDate: Date = new Date(),
): GrandfatheredPackageStamp {
  return {
    package_tier: "basis",
    package_price_net: GOAE_PACKAGES.basis.priceNet,
    package_included_units: GOAE_PACKAGES.basis.includedUnits,
    package_overage_unit_price: GRANDFATHERED_OVERAGE_PRICE_CAP,
    overage_price_cap: GRANDFATHERED_OVERAGE_PRICE_CAP,
    package_effective_from: computePackageEffectiveFrom(activationDate),
  };
}

export interface NewPackageStamp {
  package_tier: GoaePackageTier;
  package_price_net: number;
  package_included_units: number;
  package_overage_unit_price: number;
  overage_price_cap: null;
  package_effective_from: string;
  monthly_price: 0;
  base_fee_waived: false;
  base_fee_waived_until: null;
}

/** Paketstempel für Neuverträge (ab 2027-01-01 Europe/Berlin). Kein 49-€-Waiver, monthly_price=0. */
export function buildNewPackageStamp(
  tier: GoaePackageTier,
  effectiveDate: Date = new Date(),
): NewPackageStamp {
  const spec = GOAE_PACKAGES[tier];
  return {
    package_tier: spec.tier,
    package_price_net: spec.priceNet,
    package_included_units: spec.includedUnits,
    package_overage_unit_price: spec.overageUnitPrice,
    overage_price_cap: null,
    package_effective_from: computePackageEffectiveFrom(effectiveDate),
    monthly_price: 0,
    base_fee_waived: false,
    base_fee_waived_until: null,
  };
}

export interface GoaePackageRecommendation {
  tier: GoaePackageTier;
  projectedMonthlyUnits: number | null;
  basedOnUsage: boolean;
}

/**
 * Vorschlag aus Testverbrauch hochgerechnet auf 30 Tage:
 * bis 83 → Basis, 84–251 → Pro, ab 252 → Max; ohne Daten → Basis.
 */
export function recommendGoaePackage(params: {
  invoiceCountTotal: number | null | undefined;
  trialStartAt: string | Date | null | undefined;
  referenceDate?: Date;
}): GoaePackageRecommendation {
  const { invoiceCountTotal, trialStartAt, referenceDate = new Date() } = params;
  if (
    invoiceCountTotal == null ||
    !Number.isFinite(invoiceCountTotal) ||
    invoiceCountTotal <= 0
  ) {
    return { tier: "basis", projectedMonthlyUnits: null, basedOnUsage: false };
  }
  const startMs = parseTimestampMs(trialStartAt);
  if (startMs === null) {
    return { tier: "basis", projectedMonthlyUnits: null, basedOnUsage: false };
  }
  const elapsedDays = Math.max(1, (referenceDate.getTime() - startMs) / 86_400_000);
  const projectedMonthlyUnits = Math.round((invoiceCountTotal / elapsedDays) * 30);
  const tier: GoaePackageTier =
    projectedMonthlyUnits >= 252
      ? "max"
      : projectedMonthlyUnits >= 84
      ? "pro"
      : "basis";
  return { tier, projectedMonthlyUnits, basedOnUsage: true };
}

/**
 * Stempelt bei Aktivierung eines Alt-GOÄ-Vertrags (created_at < 2027-01-01 Europe/Berlin
 * und package_tier IS NULL) den Besitzstand. Fehlschlag darf die Aktivierung NIE blockieren.
 */
export async function stampGrandfatheredGoaePackageIfEligible(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseClient: any,
  contractId: string,
  options?: {
    activationDate?: Date;
    origin?: string;
    logger?: (msg: string, detail?: unknown) => void;
  },
): Promise<{ stamped: boolean; skippedReason?: string; error?: string }> {
  const logWarn = options?.logger ?? ((msg: string, detail?: unknown) => console.warn(msg, detail));
  const origin = options?.origin ?? "unknown";
  try {
    const { data: row, error: readErr } = await supabaseClient
      .from("contracts")
      .select("id, product_name, created_at, package_tier")
      .eq("id", contractId)
      .maybeSingle();

    if (readErr || !row) {
      const errMsg = readErr?.message ?? "contract_not_found";
      logWarn(`[goaePackages] grandfathered stamp read skipped (${origin})`, { contractId, errMsg });
      return { stamped: false, error: errMsg };
    }
    if (!isGoaeProduct(row.product_name)) {
      return { stamped: false, skippedReason: "not_goae" };
    }
    if (row.package_tier != null) {
      return { stamped: false, skippedReason: "already_stamped" };
    }
    if (!isPrePackageCutoff(row.created_at)) {
      return { stamped: false, skippedReason: "post_cutoff" };
    }

    const stamp = buildGrandfatheredPackageStamp(options?.activationDate);
    const { error: updErr } = await supabaseClient
      .from("contracts")
      .update(stamp)
      .eq("id", contractId)
      .is("package_tier", null);

    if (updErr) {
      logWarn(`[goaePackages] grandfathered stamp update failed (${origin})`, {
        contractId,
        error: updErr.message,
      });
      return { stamped: false, error: updErr.message };
    }
    return { stamped: true };
  } catch (ex) {
    const errMsg = ex instanceof Error ? ex.message : String(ex);
    logWarn(`[goaePackages] grandfathered stamp exception (${origin})`, { contractId, error: errMsg });
    return { stamped: false, error: errMsg };
  }
}