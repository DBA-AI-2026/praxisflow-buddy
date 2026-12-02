import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowUpDown, Download, Loader2, Mail, Save, Send } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  aggregateCommissionRows,
  buildSummaryCsv,
  DEFAULT_COMMISSION_REPORT_RECIPIENT,
  formatGermanMonthLabel,
  formatStatusLabel,
  formatTriggerLabel,
  getPreviousBerlinMonth,
  parseRecipients,
  type CommissionPayoutDetailRow,
  type CommissionSummaryRow,
} from "@/lib/commissionReport";

type PeriodMode = "month" | "custom" | "year" | "all";
type ViewMode = "ad" | "ad_month";
type SortField =
  | "ad_name"
  | "period_month"
  | "role_label"
  | "laufende"
  | "abschluss"
  | "nachzahlung"
  | "storno"
  | "gesamt"
  | "ausstehend"
  | "freigegeben"
  | "ausgezahlt";

interface Props {
  isAdmin: boolean;
  isFibu: boolean;
}

const fmtEur = (n: number) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

function downloadBomCsv(csvContent: string, filename: string) {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function CommissionAdSummarySection({ isAdmin, isFibu }: Props) {
  const queryClient = useQueryClient();
  const canRead = isAdmin || isFibu;
  const prevMonth = useMemo(() => getPreviousBerlinMonth().periodMonth, []);

  const [periodMode, setPeriodMode] = useState<PeriodMode>("all");
  const [selectedMonth, setSelectedMonth] = useState(prevMonth);
  const [fromMonth, setFromMonth] = useState("2026-01");
  const [toMonth, setToMonth] = useState("2026-10");
  const [selectedYear, setSelectedYear] = useState(String(new Date().getFullYear()));
  const [viewMode, setViewMode] = useState<ViewMode>("ad");
  const [sortField, setSortField] = useState<SortField>("ad_name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [selectedRow, setSelectedRow] = useState<CommissionSummaryRow | null>(null);

  // Phase 3: Mail report state (Admin)
  const [recipientsInput, setRecipientsInput] = useState(DEFAULT_COMMISSION_REPORT_RECIPIENT);
  const [reportMonth, setReportMonth] = useState(prevMonth);
  const [resendOpen, setResendOpen] = useState(false);
  const [resendReason, setResendReason] = useState("");

  const { data: rawPayouts = [], isLoading } = useQuery({
    queryKey: ["commission-ad-summary-payouts"],
    enabled: canRead,
    queryFn: async () => {
      const { data: payouts, error } = await supabase
        .from("commission_payouts")
        .select("*")
        .order("period_month", { ascending: false });
      if (error) throw error;
      const list = (payouts ?? []) as CommissionPayoutDetailRow[];

      const invoiceIds = Array.from(new Set(list.map((p) => p.invoice_id).filter(Boolean))) as string[];
      const contractIds = Array.from(new Set(list.map((p) => p.contract_id).filter(Boolean))) as string[];

      const invMap: Record<string, { invoice_number: string | null; customer_number: string | null; customer_name: string | null }> = {};
      if (invoiceIds.length > 0) {
        const { data: invs } = await supabase
          .from("invoices")
          .select("id, invoice_number, customer_number, customer_name")
          .in("id", invoiceIds);
        for (const inv of invs ?? []) invMap[inv.id] = inv;
      }

      const ctMap: Record<string, { hfx_customer_number: string | null; customer_name: string | null }> = {};
      if (contractIds.length > 0) {
        const { data: cts } = await supabase
          .from("contracts")
          .select("id, hfx_customer_number, customer_name")
          .in("id", contractIds);
        for (const ct of cts ?? []) ctMap[ct.id] = ct;
      }

      return list.map((p) => {
        const inv = p.invoice_id ? invMap[p.invoice_id] : undefined;
        const ct = p.contract_id ? ctMap[p.contract_id] : undefined;
        return {
          ...p,
          invoice_number: inv?.invoice_number ?? null,
          customer_number: inv?.customer_number ?? ct?.hfx_customer_number ?? null,
          customer_name: inv?.customer_name ?? ct?.customer_name ?? null,
        };
      });
    },
  });

  const { data: reportSettings } = useQuery({
    queryKey: ["commission-report-settings"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "commission_report_settings")
        .maybeSingle();
      if (error) throw error;
      const parsed = parseRecipients((data?.value as Record<string, unknown> | null)?.recipients);
      return parsed.length > 0 ? parsed : [DEFAULT_COMMISSION_REPORT_RECIPIENT];
    },
  });

  useEffect(() => {
    if (reportSettings) setRecipientsInput(reportSettings.join(", "));
  }, [reportSettings]);

  const { data: reportLogs = [] } = useQuery({
    queryKey: ["commission-report-log"],
    enabled: canRead,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("commission_report_log")
        .select("*")
        .order("sent_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return data ?? [];
    },
  });

  const saveRecipientsMutation = useMutation({
    mutationFn: async () => {
      if (!isAdmin) throw new Error("Keine Berechtigung");
      const parsed = parseRecipients(recipientsInput);
      if (parsed.length === 0) throw new Error("Bitte mindestens eine gültige E-Mail-Adresse angeben.");
      const { error } = await supabase
        .from("app_settings")
        .upsert({ key: "commission_report_settings", value: { recipients: parsed } }, { onConflict: "key" });
      if (error) throw error;
      return parsed;
    },
    onSuccess: (parsed) => {
      setRecipientsInput(parsed.join(", "));
      queryClient.invalidateQueries({ queryKey: ["commission-report-settings"] });
      toast({ title: "Gespeichert", description: `Empfänger aktualisiert (${parsed.join(", ")}).` });
    },
    onError: (e: Error) => toast({ title: "Fehler", description: e.message, variant: "destructive" }),
  });

  const sendReportMutation = useMutation({
    mutationFn: async (payload: { mode: "test" | "manual"; period_month: string; reason?: string }) => {
      if (!isAdmin) throw new Error("Keine Berechtigung");
      const { data, error } = await supabase.functions.invoke("commission-monthly-report", { body: payload });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: (data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["commission-report-log"] });
      setResendOpen(false);
      setResendReason("");
      toast({
        title: vars.mode === "test" ? "Testversand ausgelöst" : "Provisionsbericht versendet",
        description: `${formatGermanMonthLabel(vars.period_month)} (${data.row_count} Positionen, ${fmtEur(Number(data.total_amount ?? 0))}) an ${(data.recipients ?? []).join(", ")}.`,
      });
    },
    onError: (e: Error) => toast({ title: "Versand fehlgeschlagen", description: e.message, variant: "destructive" }),
  });

  const filteredPayouts = useMemo(() => {
    return rawPayouts.filter((p) => {
      if (periodMode === "month") return p.period_month === selectedMonth;
      if (periodMode === "year") return p.period_month.startsWith(`${selectedYear}-`);
      if (periodMode === "custom") return p.period_month >= fromMonth && p.period_month <= toMonth;
      return true;
    });
  }, [rawPayouts, periodMode, selectedMonth, selectedYear, fromMonth, toMonth]);

  const { summaries, totals } = useMemo(
    () => aggregateCommissionRows(filteredPayouts, viewMode === "ad_month"),
    [filteredPayouts, viewMode],
  );

  const sortedSummaries = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...summaries].sort((a, b) => {
      if (sortField === "ad_name") return a.ad_name.localeCompare(b.ad_name, "de") * dir;
      if (sortField === "role_label") return a.role_label.localeCompare(b.role_label, "de") * dir;
      if (sortField === "period_month") return (a.period_month ?? "").localeCompare(b.period_month ?? "") * dir;
      return ((a[sortField] as number) - (b[sortField] as number)) * dir;
    });
  }, [summaries, sortField, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortDir(field === "ad_name" || field === "period_month" || field === "role_label" ? "asc" : "desc");
    }
  };

  const handleExportCsv = () => {
    const csv = buildSummaryCsv(sortedSummaries, totals, viewMode === "ad_month");
    const slug = periodMode === "month"
      ? selectedMonth
      : periodMode === "year"
        ? selectedYear
        : periodMode === "custom"
          ? `${fromMonth}_bis_${toMonth}`
          : "Gesamt";
    downloadBomCsv(csv, `HFX_Provisionssummen_je_AD_${slug}.csv`);
  };

  if (!canRead) return null;

  const sortHead = (label: string, field: SortField, alignRight = false) => (
    <th className={alignRight ? "text-right" : ""}>
      <button
        type="button"
        onClick={() => toggleSort(field)}
        className={`inline-flex items-center gap-1 font-medium hover:text-foreground ${alignRight ? "justify-end" : ""}`}
      >
        {label}
        <ArrowUpDown className="h-3 w-3 opacity-60" />
      </button>
    </th>
  );

  return (
    <div className="space-y-4 mb-6">
      <div className="card-elevated overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-border">
          <div>
            <h3 className="font-semibold text-foreground">Provisionssummen je AD</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Alle Status inkl. ausstehend nach Abrechnungsmonat (Testcluster HFX-I01070 ausgeschlossen). Klick auf eine Zeile zeigt die Einzelpositionen.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={sortedSummaries.length === 0}>
            <Download className="h-4 w-4 mr-2" />CSV exportieren
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-3 p-4 border-b border-border bg-muted/20">
          <div>
            <Label className="text-xs">Zeitraum</Label>
            <Select value={periodMode} onValueChange={(v) => setPeriodMode(v as PeriodMode)}>
              <SelectTrigger className="w-40 mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Gesamt</SelectItem>
                <SelectItem value="month">Monat</SelectItem>
                <SelectItem value="custom">Freier Zeitraum</SelectItem>
                <SelectItem value="year">Jahr</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {periodMode === "month" && (
            <div>
              <Label className="text-xs">Monat</Label>
              <Input type="month" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className="w-40 mt-1" />
            </div>
          )}

          {periodMode === "custom" && (
            <>
              <div>
                <Label className="text-xs">Von Monat</Label>
                <Input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} className="w-40 mt-1" />
              </div>
              <div>
                <Label className="text-xs">Bis Monat</Label>
                <Input type="month" value={toMonth} onChange={(e) => setToMonth(e.target.value)} className="w-40 mt-1" />
              </div>
            </>
          )}

          {periodMode === "year" && (
            <div>
              <Label className="text-xs">Jahr</Label>
              <Input type="number" min={2024} max={2035} value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)} className="w-28 mt-1" />
            </div>
          )}

          <div>
            <Label className="text-xs">Ansicht</Label>
            <Select value={viewMode} onValueChange={(v) => setViewMode(v as ViewMode)}>
              <SelectTrigger className="w-44 mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ad">Je AD</SelectItem>
                <SelectItem value="ad_month">Je AD und Monat</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
          ) : sortedSummaries.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">Keine Provisionen im gewählten Zeitraum.</div>
          ) : (
            <table className="data-table">
              <thead className="bg-muted/50">
                <tr>
                  {sortHead("AD", "ad_name")}
                  {viewMode === "ad_month" && sortHead("Monat", "period_month")}
                  {sortHead("Rolle", "role_label")}
                  {sortHead("Laufende Provision", "laufende", true)}
                  {sortHead("Abschlussprovision", "abschluss", true)}
                  {sortHead("Nachzahlung", "nachzahlung", true)}
                  {sortHead("Storno-Rücknahmen", "storno", true)}
                  {sortHead("Gesamt", "gesamt", true)}
                  {sortHead("Ausstehend", "ausstehend", true)}
                  {sortHead("Freigegeben", "freigegeben", true)}
                  {sortHead("Ausgezahlt", "ausgezahlt", true)}
                </tr>
              </thead>
              <tbody>
                {sortedSummaries.map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => setSelectedRow(row)}
                    className="cursor-pointer hover:bg-muted/40 transition-colors"
                  >
                    <td className="font-medium text-foreground">{row.ad_name}</td>
                    {viewMode === "ad_month" && <td className="font-mono text-xs text-muted-foreground">{row.period_month}</td>}
                    <td><Badge variant="outline" className="text-xs">{row.role_label}</Badge></td>
                    <td className="text-right">{fmtEur(row.laufende)}</td>
                    <td className="text-right">{fmtEur(row.abschluss)}</td>
                    <td className="text-right">{fmtEur(row.nachzahlung)}</td>
                    <td className="text-right">{fmtEur(row.storno)}</td>
                    <td className="text-right font-semibold text-foreground">{fmtEur(row.gesamt)}</td>
                    <td className="text-right text-muted-foreground">{fmtEur(row.ausstehend)}</td>
                    <td className="text-right text-muted-foreground">{fmtEur(row.freigegeben)}</td>
                    <td className="text-right text-muted-foreground">{fmtEur(row.ausgezahlt)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-muted/40 font-semibold border-t-2 border-border">
                <tr>
                  <td colSpan={viewMode === "ad_month" ? 3 : 2}>Gesamt ({totals.count} Positionen)</td>
                  <td className="text-right">{fmtEur(totals.laufende)}</td>
                  <td className="text-right">{fmtEur(totals.abschluss)}</td>
                  <td className="text-right">{fmtEur(totals.nachzahlung)}</td>
                  <td className="text-right">{fmtEur(totals.storno)}</td>
                  <td className="text-right text-foreground">{fmtEur(totals.gesamt)}</td>
                  <td className="text-right">{fmtEur(totals.ausstehend)}</td>
                  <td className="text-right">{fmtEur(totals.freigegeben)}</td>
                  <td className="text-right">{fmtEur(totals.ausgezahlt)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>

      {/* Phase 3: Monatlicher Provisionsbericht per Mail */}
      <div className="card-elevated overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" />
            <div>
              <h4 className="font-semibold text-foreground text-sm">Monatlicher Provisionsbericht per Mail</h4>
              <p className="text-xs text-muted-foreground">
                Automatischer Versand am 15. jedes Monats um 07:00 Uhr deutscher Zeit (Vormonat) inkl. Summen- und Einzelpositions-CSV.
              </p>
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="p-4 border-b border-border space-y-3 bg-muted/10">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[260px]">
                <Label className="text-xs">Empfänger (mehrere Adressen mit Komma oder Semikolon trennen)</Label>
                <Input
                  value={recipientsInput}
                  onChange={(e) => setRecipientsInput(e.target.value)}
                  placeholder={DEFAULT_COMMISSION_REPORT_RECIPIENT}
                  className="mt-1"
                />
              </div>
              <Button variant="outline" size="sm" onClick={() => saveRecipientsMutation.mutate()} disabled={saveRecipientsMutation.isPending}>
                <Save className="h-4 w-4 mr-1.5" />Speichern
              </Button>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label className="text-xs">Berichtsmonat</Label>
                <Input type="month" value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} className="w-40 mt-1" />
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => sendReportMutation.mutate({ mode: "test", period_month: reportMonth })}
                disabled={sendReportMutation.isPending}
              >
                {sendReportMutation.isPending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
                Testversand an mich
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => setResendOpen(true)}
                disabled={sendReportMutation.isPending}
              >
                <Mail className="h-4 w-4 mr-1.5" />
                Bericht für Monat {formatGermanMonthLabel(reportMonth)} erneut senden
              </Button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          {reportLogs.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground text-xs">Noch keine Provisionsberichte versendet.</div>
          ) : (
            <table className="data-table">
              <thead className="bg-muted/50">
                <tr>
                  <th>Zeitpunkt</th>
                  <th>Monat</th>
                  <th>Modus</th>
                  <th>Empfänger</th>
                  <th className="text-right">Summe</th>
                  <th>Ergebnis</th>
                </tr>
              </thead>
              <tbody>
                {reportLogs.map((log: any) => (
                  <tr key={log.id}>
                    <td className="text-xs text-muted-foreground">{new Date(log.sent_at).toLocaleString("de-DE")}</td>
                    <td className="font-mono text-xs">{log.period_month}</td>
                    <td><Badge variant="outline" className="text-xs">{log.mode}</Badge></td>
                    <td className="text-xs">{Array.isArray(log.recipients) ? log.recipients.join(", ") : "–"}</td>
                    <td className="text-right font-medium">{fmtEur(Number(log.total_amount ?? 0))}</td>
                    <td className="text-xs">
                      <Badge variant={log.status === "sent" ? "secondary" : "destructive"}>{log.status}</Badge>
                      {log.reason && <span className="ml-2 text-muted-foreground">{log.reason}</span>}
                      {log.error_message && <span className="ml-2 text-destructive">{log.error_message}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Drill-down Dialog: Einzelpositionen */}
      <Dialog open={!!selectedRow} onOpenChange={(o) => { if (!o) setSelectedRow(null); }}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Einzelpositionen: {selectedRow?.ad_name}
              {selectedRow?.period_month ? ` (${formatGermanMonthLabel(selectedRow.period_month)})` : ""}
            </DialogTitle>
            <DialogDescription>
              {selectedRow?.count ?? 0} Positionen · Gesamt {fmtEur(selectedRow?.gesamt ?? 0)}
            </DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead className="bg-muted/50">
                <tr>
                  <th>Monat</th>
                  <th>Kunde</th>
                  <th>Rechnung</th>
                  <th>Auslöser</th>
                  <th>Regelversion</th>
                  <th className="text-right">Basis</th>
                  <th className="text-right">Betrag</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(selectedRow?.items ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="font-mono text-xs">{item.period_month}</td>
                    <td className="text-xs">
                      <div className="font-medium text-foreground">{item.customer_name || "–"}</div>
                      {item.customer_number && <div className="text-muted-foreground font-mono">{item.customer_number}</div>}
                    </td>
                    <td className="font-mono text-xs">{item.invoice_number || "–"}</td>
                    <td className="text-xs">{formatTriggerLabel(item.payout_trigger)}</td>
                    <td className="font-mono text-xs text-muted-foreground">{item.commission_rule_version || "–"}</td>
                    <td className="text-right text-xs">{item.commission_base_amount != null ? fmtEur(Number(item.commission_base_amount)) : "–"}</td>
                    <td className="text-right font-semibold">{fmtEur(Number(item.commission_amount))}</td>
                    <td><Badge variant="outline" className="text-xs">{formatStatusLabel(item.status)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Manual Resend Dialog */}
      <Dialog open={resendOpen} onOpenChange={setResendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Provisionsbericht erneut senden</DialogTitle>
            <DialogDescription>
              Sendet den Bericht für <strong>{formatGermanMonthLabel(reportMonth)}</strong> an die hinterlegten Empfänger. Bitte geben Sie einen Grund an.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="commission-resend-reason">Grund (Pflichtfeld)</Label>
            <Textarea
              id="commission-resend-reason"
              value={resendReason}
              onChange={(e) => setResendReason(e.target.value)}
              placeholder="z. B. Nachzahlung ergänzt / Empfänger erweitert"
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResendOpen(false)}>Abbrechen</Button>
            <Button
              onClick={() => sendReportMutation.mutate({ mode: "manual", period_month: reportMonth, reason: resendReason.trim() })}
              disabled={!resendReason.trim() || sendReportMutation.isPending}
            >
              {sendReportMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Jetzt senden
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}