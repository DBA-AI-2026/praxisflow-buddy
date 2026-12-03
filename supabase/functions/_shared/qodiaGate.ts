export const QODIA_PROVIDER = "qodia";

export const MISSING_PROVIDER_ROW_REASON =
  "Qodia-Produkt ohne Provider-Zeile (nie gesynct) — manuelle Klärung erforderlich.";

export type QodiaGateDecision = "candidate" | "missing_provider_row" | "not_applicable";

export interface QodiaGateResult {
  decision: QodiaGateDecision;
  applicable: boolean;
  hasProviderRow: boolean;
  hasQodiaProductFlag: boolean | null;
  reason: string;
}

/**
 * Gemeinsames Qodia-Abmelde-Gate für Sweep und qodia-cancel-subscription:
 * 1. Existiert eine contract_provider_status-Zeile mit provider='qodia' -> candidate.
 * 2. Keine Zeile, aber products.provider_flags.qodia === true -> missing_provider_row (failed/Klärung).
 * 3. Weder Zeile noch qodia-Flag -> not_applicable (kein Call, keine Zeile).
 */
export async function evaluateQodiaDeactivationGate(
  db: any,
  contractId: string,
  productName: string | null | undefined,
): Promise<QodiaGateResult> {
  const { data: providerRow, error: providerErr } = await db
    .from("contract_provider_status")
    .select("contract_id")
    .eq("contract_id", contractId)
    .eq("provider", QODIA_PROVIDER)
    .maybeSingle();
  if (providerErr) throw providerErr;

  if (providerRow != null) {
    return {
      decision: "candidate",
      applicable: true,
      hasProviderRow: true,
      hasQodiaProductFlag: null,
      reason: "Qodia-Provider-Zeile vorhanden.",
    };
  }

  const trimmedProduct = typeof productName === "string" ? productName.trim() : "";
  if (trimmedProduct.length > 0) {
    const { data: product, error: productErr } = await db
      .from("products")
      .select("provider_flags")
      .eq("name", trimmedProduct)
      .maybeSingle();
    if (productErr) throw productErr;

    const flags = product?.provider_flags;
    const hasQodiaFlag =
      typeof flags === "object" &&
      flags !== null &&
      !Array.isArray(flags) &&
      (flags as Record<string, unknown>)[QODIA_PROVIDER] === true;

    if (hasQodiaFlag) {
      return {
        decision: "missing_provider_row",
        applicable: true,
        hasProviderRow: false,
        hasQodiaProductFlag: true,
        reason: MISSING_PROVIDER_ROW_REASON,
      };
    }
  }

  return {
    decision: "not_applicable",
    applicable: false,
    hasProviderRow: false,
    hasQodiaProductFlag: false,
    reason: "Keine Qodia-Provider-Zeile und kein Qodia-Produkt-Flag: kein Call, keine Zeile.",
  };
}