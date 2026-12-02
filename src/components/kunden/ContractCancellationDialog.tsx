import { useEffect, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import type { ContractRow } from "@/hooks/useKundenDialogData";
import {
  computeEffectiveEndDate,
  formatIsoDayShort,
  todayIsoDay,
} from "@/lib/contractLifecycle";
import {
  recordContractCancellation,
  revokeContractCancellation,
} from "@/lib/contractCancellationActions";

interface ContractCancellationDialogProps {
  contract: ContractRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ContractCancellationDialog({
  contract,
  open,
  onOpenChange,
}: ContractCancellationDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const hasExisting = !!(contract.cancellation_date || contract.effective_end_date);
  const periodMonths =
    typeof contract.cancellation_period_months === "number"
      ? contract.cancellation_period_months
      : null;

  const [cancellationDate, setCancellationDate] = useState("");
  const [effectiveEndDate, setEffectiveEndDate] = useState("");
  const [manualEndOverride, setManualEndOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (!open) return;
    const initialCancel = (contract.cancellation_date as string | null) ?? todayIsoDay();
    const initialEnd =
      (contract.effective_end_date as string | null) ??
      computeEffectiveEndDate(initialCancel, periodMonths);
    setCancellationDate(initialCancel);
    setEffectiveEndDate(initialEnd);
    setManualEndOverride(!!contract.effective_end_date);
  }, [open, contract.cancellation_date, contract.effective_end_date, periodMonths]);

  const suggestedEnd = cancellationDate
    ? computeEffectiveEndDate(cancellationDate, periodMonths)
    : "";

  const handleCancellationDateChange = (nextDate: string) => {
    setCancellationDate(nextDate);
    if (nextDate && !manualEndOverride) {
      setEffectiveEndDate(computeEffectiveEndDate(nextDate, periodMonths));
    }
  };

  const isRetroactive = !!effectiveEndDate && effectiveEndDate < todayIsoDay();
  const busy = saving || revoking;

  const handleSave = async () => {
    setSaving(true);
    const res = await recordContractCancellation({
      contractId: contract.id,
      cancellationDate,
      effectiveEndDate,
      previousCancellationDate: (contract.cancellation_date as string | null) ?? null,
      previousEffectiveEndDate: (contract.effective_end_date as string | null) ?? null,
      hfxCustomerNumber: (contract.hfx_customer_number as string | null) ?? null,
      userId: user?.id ?? null,
      queryClient,
    });
    setSaving(false);
    if (!res.success) {
      toast({ variant: "destructive", title: "Kündigung nicht gespeichert", description: res.error });
      return;
    }
    toast({
      title: hasExisting ? "Kündigung aktualisiert" : "Kündigung erfasst",
      description: `Vertragsende zum ${formatIsoDayShort(effectiveEndDate)} gespeichert. Der Status bleibt bis zum automatischen Abschluss aktiv.`,
    });
    onOpenChange(false);
  };

  const handleRevoke = async () => {
    setRevoking(true);
    const res = await revokeContractCancellation({
      contractId: contract.id,
      previousCancellationDate: (contract.cancellation_date as string | null) ?? null,
      previousEffectiveEndDate: (contract.effective_end_date as string | null) ?? null,
      hfxCustomerNumber: (contract.hfx_customer_number as string | null) ?? null,
      userId: user?.id ?? null,
      queryClient,
    });
    setRevoking(false);
    if (!res.success) {
      toast({ variant: "destructive", title: "Widerruf fehlgeschlagen", description: res.error });
      return;
    }
    toast({ title: "Kündigung widerrufen", description: "Kündigungs- und Enddatum wurden entfernt." });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {hasExisting ? "Kündigung ändern oder widerrufen" : "Kündigung erfassen"}
          </DialogTitle>
          <DialogDescription>
            {contract.product_name ?? "Vertrag"} ({contract.contract_number ?? contract.id.slice(0, 8)}).
            Der Status bleibt bis zum Wirkungsdatum „Aktiv“; der tägliche Sweep (12:00 UTC) setzt den Vertrag anschließend auf „Beendet“.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="cancellation-date">Kündigungsdatum</Label>
            <Input
              id="cancellation-date"
              type="date"
              value={cancellationDate}
              onChange={(e) => handleCancellationDateChange(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="effective-end-date">Wirkungsdatum (Vertragsende)</Label>
              {suggestedEnd && effectiveEndDate !== suggestedEnd && (
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={() => {
                    setEffectiveEndDate(suggestedEnd);
                    setManualEndOverride(false);
                  }}
                >
                  Vorschlag übernehmen ({formatIsoDayShort(suggestedEnd)})
                </button>
              )}
            </div>
            <Input
              id="effective-end-date"
              type="date"
              value={effectiveEndDate}
              onChange={(e) => {
                setEffectiveEndDate(e.target.value);
                setManualEndOverride(true);
              }}
              disabled={busy}
            />
            <p className="text-xs text-muted-foreground">
              Vorschlag laut Kündigungsfrist ({periodMonths ?? 0} Monate zum Monatsende), frei überschreibbar.
            </p>
          </div>

          {isRetroactive && (
            <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
              Das Wirkungsdatum liegt in der Vergangenheit. Der Vertrag wird als „gekündigt – Beendigung ausstehend zum {formatIsoDayShort(effectiveEndDate)}“ angezeigt, bis der nächste Sweep (12:00 UTC) ihn auf „Beendet“ setzt.
            </div>
          )}
        </div>

        <DialogFooter className="flex-col-reverse sm:flex-row sm:justify-between gap-2">
          <div>
            {hasExisting && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-destructive hover:text-destructive"
                disabled={busy}
                onClick={handleRevoke}
              >
                {revoking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Kündigung widerrufen
              </Button>
            )}
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
              Abbrechen
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || !cancellationDate || !effectiveEndDate}
              onClick={handleSave}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              Speichern
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}