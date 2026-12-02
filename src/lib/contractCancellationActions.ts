/**
 * Kündigungsmanagement 2b (Modell A):
 * Schreibt ausschließlich cancellation_date + effective_end_date auf contracts.
 * Status bleibt 'aktiv' (kein changeContractStatus, kein FiBu-/Rechnungseingriff).
 * Den Kipp auf 'beendet' übernimmt ausschließlich contract-lifecycle-sweep (2a).
 */
import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabaseClient";
import { logCustomerEvent } from "@/lib/customerEvents";

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface RecordCancellationParams {
  contractId: string;
  cancellationDate: string;
  effectiveEndDate: string;
  previousCancellationDate?: string | null;
  previousEffectiveEndDate?: string | null;
  hfxCustomerNumber?: string | null;
  userId: string | null;
  queryClient?: QueryClient;
}

export interface RevokeCancellationParams {
  contractId: string;
  previousCancellationDate?: string | null;
  previousEffectiveEndDate?: string | null;
  hfxCustomerNumber?: string | null;
  userId: string | null;
  queryClient?: QueryClient;
}

function invalidateCancellationQueries(queryClient?: QueryClient) {
  if (!queryClient) return;
  queryClient.invalidateQueries({ queryKey: ["kunden-dialog-contracts"] });
  queryClient.invalidateQueries({ queryKey: ["kunden-dialog-events"] });
  queryClient.invalidateQueries({ queryKey: ["journey-kunden"] });
  queryClient.invalidateQueries({ queryKey: ["kpi-contracts-all"] });
  queryClient.invalidateQueries({ queryKey: ["contracts"] });
}

export async function recordContractCancellation(
  params: RecordCancellationParams,
): Promise<{ success: boolean; error?: string }> {
  if (!ISO_DAY_RE.test(params.cancellationDate)) {
    return { success: false, error: "Bitte ein gültiges Kündigungsdatum angeben." };
  }
  if (!ISO_DAY_RE.test(params.effectiveEndDate)) {
    return { success: false, error: "Bitte ein gültiges Wirkungsdatum (Vertragsende) angeben." };
  }
  if (params.effectiveEndDate < params.cancellationDate) {
    return {
      success: false,
      error: "Das Wirkungsdatum darf nicht vor dem Kündigungsdatum liegen.",
    };
  }

  const { data, error } = await supabase
    .from("contracts")
    .update({
      cancellation_date: params.cancellationDate,
      effective_end_date: params.effectiveEndDate,
    })
    .eq("id", params.contractId)
    .eq("status", "aktiv")
    .select("id");

  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) {
    return {
      success: false,
      error: "Kündigung konnte nicht gespeichert werden (Vertrag nicht mehr aktiv oder keine Berechtigung).",
    };
  }

  const action =
    params.previousCancellationDate || params.previousEffectiveEndDate
      ? "updated"
      : "recorded";

  await logCustomerEvent({
    eventType: "CONTRACT_CANCELLATION_RECORDED",
    entityType: "contract",
    entityId: params.contractId,
    contractId: params.contractId,
    hfxCustomerNumber: params.hfxCustomerNumber ?? null,
    createdBy: params.userId,
    eventData: {
      action,
      cancellation_date: params.cancellationDate,
      effective_end_date: params.effectiveEndDate,
      previous_cancellation_date: params.previousCancellationDate ?? null,
      previous_effective_end_date: params.previousEffectiveEndDate ?? null,
      source: "kunden_dialog_vertrag_tab",
    },
  });

  invalidateCancellationQueries(params.queryClient);
  return { success: true };
}

export async function revokeContractCancellation(
  params: RevokeCancellationParams,
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase
    .from("contracts")
    .update({
      cancellation_date: null,
      effective_end_date: null,
    })
    .eq("id", params.contractId)
    .eq("status", "aktiv")
    .select("id");

  if (error) return { success: false, error: error.message };
  if (!data || data.length === 0) {
    return {
      success: false,
      error: "Kündigung konnte nicht widerrufen werden (Vertrag nicht mehr aktiv oder keine Berechtigung).",
    };
  }

  await logCustomerEvent({
    eventType: "CONTRACT_CANCELLATION_RECORDED",
    entityType: "contract",
    entityId: params.contractId,
    contractId: params.contractId,
    hfxCustomerNumber: params.hfxCustomerNumber ?? null,
    createdBy: params.userId,
    eventData: {
      action: "revoked",
      cancellation_date: null,
      effective_end_date: null,
      previous_cancellation_date: params.previousCancellationDate ?? null,
      previous_effective_end_date: params.previousEffectiveEndDate ?? null,
      source: "kunden_dialog_vertrag_tab",
    },
  });

  invalidateCancellationQueries(params.queryClient);
  return { success: true };
}