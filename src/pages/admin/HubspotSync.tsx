import { useCallback, useEffect, useState } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { AlertTriangle, CheckCircle2, Play, Pause, RefreshCw, Send, X } from "lucide-react";
import { MainLayout } from "@/components/layout/MainLayout";
import { supabase } from "@/lib/supabaseClient";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";

interface HubspotSyncSettings {
  id: number;
  mode: "testlauf" | "aktiv";
  sync_start_at: string | null;
  last_run_at: string | null;
  last_run_ok: boolean | null;
  last_run_error: string | null;
}

interface HubspotSyncLogRow {
  conversion_id: string;
  form_id: string;
  submitted_at: string;
  page_url: string | null;
  email: string | null;
  praxis_name: string | null;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  next_attempt_at: string | null;
  last_attempt_at: string | null;
  last_http_status: number | null;
  last_error: string | null;
  hfx_customer_number: string | null;
  sent_at: string | null;
}

interface SendNowFeedback {
  ok: boolean;
  conversionId: string;
  status?: string;
  hfxCustomerNumber?: string | null;
  message: string;
}

const SEND_NOW_STATUSES = new Set(["vorgemerkt", "abgelehnt", "aufgegeben", "dublette"]);
const STALE_THRESHOLD_MS = 5 * 60 * 1000;

function formatBerlinDateTime(iso: string | null): string {
  if (!iso) return "–";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(ms));
}

function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "gesendet") return "default";
  if (status === "abgelehnt" || status === "aufgegeben") return "destructive";
  if (status === "wartet" || status === "in_arbeit") return "secondary";
  return "outline";
}

async function invokeSyncAction(body: Record<string, unknown>): Promise<{
  status: number;
  data: Record<string, unknown>;
}> {
  const { data, error } = await supabase.functions.invoke("hubspot-goae-sync", { body });
  if (!error) {
    return { status: 200, data: (data ?? {}) as Record<string, unknown> };
  }
  if (error instanceof FunctionsHttpError) {
    const httpStatus = error.context.status;
    const rawText = await error.context.text();
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      return { status: httpStatus, data: parsed };
    } catch {
      return { status: httpStatus, data: { error: rawText || error.message } };
    }
  }
  return { status: 500, data: { error: error.message } };
}

export default function HubspotSync() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<HubspotSyncSettings | null>(null);
  const [rows, setRows] = useState<HubspotSyncLogRow[]>([]);
  const [counts, setCounts] = useState({ wartet: 0, abgelehnt: 0, aufgegeben: 0 });
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<HubspotSyncLogRow | null>(null);
  const [confirmActivateOpen, setConfirmActivateOpen] = useState(false);
  const [confirmSendRow, setConfirmSendRow] = useState<HubspotSyncLogRow | null>(null);
  const [sendFeedback, setSendFeedback] = useState<SendNowFeedback | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, logsRes, wartetRes, abgelehntRes, aufgegebenRes] = await Promise.all([
        supabase.from("hubspot_sync_settings").select("*").eq("id", 1).maybeSingle(),
        supabase
          .from("hubspot_sync_log")
          .select("*")
          .order("submitted_at", { ascending: false })
          .limit(100),
        supabase.from("hubspot_sync_log").select("conversion_id", { count: "exact", head: true }).eq("status", "wartet"),
        supabase.from("hubspot_sync_log").select("conversion_id", { count: "exact", head: true }).eq("status", "abgelehnt"),
        supabase.from("hubspot_sync_log").select("conversion_id", { count: "exact", head: true }).eq("status", "aufgegeben"),
      ]);

      if (settingsRes.error) throw settingsRes.error;
      if (logsRes.error) throw logsRes.error;

      setSettings(settingsRes.data as HubspotSyncSettings | null);
      setRows((logsRes.data ?? []) as unknown as HubspotSyncLogRow[]);
      setCounts({
        wartet: wartetRes.count ?? 0,
        abgelehnt: abgelehntRes.count ?? 0,
        aufgegeben: aufgegebenRes.count ?? 0,
      });
    } catch (err) {
      toast({
        title: "Laden fehlgeschlagen",
        description: err instanceof Error ? err.message : "Daten konnten nicht geladen werden.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleModeChange = async (action: "activate" | "deactivate") => {
    setBusyAction(action);
    try {
      const res = await invokeSyncAction({ action });
      if (res.status >= 400 || res.data.ok === false) {
        toast({
          title: "Moduswechsel fehlgeschlagen",
          description: String(res.data.error ?? "Unbekannter Fehler"),
          variant: "destructive",
        });
      } else {
        toast({
          title: action === "activate" ? "Abgleich aktiviert" : "Zurück im Testlauf",
          description:
            action === "activate"
              ? "Neue GOÄ-Anfragen werden ab sofort automatisch übergeben."
              : "Automatische Übergaben sind pausiert.",
        });
      }
      await loadData();
    } finally {
      setBusyAction(null);
      setConfirmActivateOpen(false);
    }
  };

  const handleSendNow = async (row: HubspotSyncLogRow) => {
    setBusyAction(`send:${row.conversion_id}`);
    try {
      const res = await invokeSyncAction({ action: "send_now", conversion_id: row.conversion_id });
      const statusText = typeof res.data.status === "string" ? res.data.status : undefined;
      const hfxNumber = typeof res.data.hfx_customer_number === "string" ? res.data.hfx_customer_number : null;
      const errorText = typeof res.data.error === "string" ? res.data.error : null;
      const ok = res.status < 400 && res.data.ok === true;

      let message = "";
      if (errorText) {
        message = errorText;
      } else if (ok) {
        message = hfxNumber ? `Erfolgreich gesendet (${hfxNumber}).` : "Erfolgreich gesendet.";
      } else {
        message = statusText ? `Ergebnis: Status „${statusText}“` : "Versand nicht abgeschlossen.";
      }

      setSendFeedback({
        ok,
        conversionId: row.conversion_id,
        status: statusText,
        hfxCustomerNumber: hfxNumber,
        message,
      });
      await loadData();
    } finally {
      setBusyAction(null);
      setConfirmSendRow(null);
    }
  };

  const lastRunMs = settings?.last_run_at ? Date.parse(settings.last_run_at) : NaN;
  const staleMinutes =
    Number.isFinite(lastRunMs) && Date.now() - lastRunMs > STALE_THRESHOLD_MS
      ? Math.floor((Date.now() - lastRunMs) / 60_000)
      : null;

  return (
    <MainLayout title="HubSpot-Abgleich">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">HubSpot-Abgleich</h1>
            <p className="text-sm text-muted-foreground">
              Automatische Übernahme von HFX GOÄ-Formularanfragen aus HubSpot
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading || busyAction !== null}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Aktualisieren
            </Button>
            {settings?.mode === "aktiv" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleModeChange("deactivate")}
                disabled={busyAction !== null}
              >
                <Pause className="mr-2 h-4 w-4" />
                Zurück in den Testlauf
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => setConfirmActivateOpen(true)}
                disabled={busyAction !== null || !settings}
              >
                <Play className="mr-2 h-4 w-4" />
                Aktiv schalten
              </Button>
            )}
          </div>
        </div>

        {staleMinutes !== null && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Abgleich läuft nicht – letzter Lauf vor {staleMinutes} Minuten</AlertTitle>
            <AlertDescription>
              Letzter aufgezeichneter Lauf: {formatBerlinDateTime(settings?.last_run_at ?? null)}.
            </AlertDescription>
          </Alert>
        )}

        {settings?.last_run_error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Letzter Fehler beim Abgleich</AlertTitle>
            <AlertDescription>{settings.last_run_error}</AlertDescription>
          </Alert>
        )}

        {sendFeedback && (
          <Alert variant={sendFeedback.ok ? "default" : "destructive"}>
            {sendFeedback.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <AlertTitle className="flex items-center justify-between gap-2">
              <span>
                Ergebnis „Jetzt senden“{sendFeedback.status ? ` (Status: ${sendFeedback.status})` : ""}
              </span>
              <button
                type="button"
                onClick={() => setSendFeedback(null)}
                aria-label="Hinweis schließen"
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </AlertTitle>
            <AlertDescription>
              {sendFeedback.message}
              {sendFeedback.hfxCustomerNumber && !sendFeedback.message.includes(sendFeedback.hfxCustomerNumber)
                ? ` · HFX-Nummer: ${sendFeedback.hfxCustomerNumber}`
                : ""}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">Modus</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <Badge variant={settings?.mode === "aktiv" ? "default" : "secondary"}>
                {settings?.mode === "aktiv" ? "Aktiv" : "Testlauf"}
              </Badge>
              {settings?.sync_start_at && (
                <p className="text-xs text-muted-foreground">
                  Start: {formatBerlinDateTime(settings.sync_start_at)}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">Letzter Lauf</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="text-sm font-medium">{formatBerlinDateTime(settings?.last_run_at ?? null)}</p>
              <p className="text-xs text-muted-foreground">
                {settings?.last_run_ok === true
                  ? "Erfolgreich"
                  : settings?.last_run_ok === false
                    ? "Fehlgeschlagen"
                    : "Noch kein Lauf"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">Wartet</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold">{counts.wartet}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">Abgelehnt</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold text-destructive">{counts.abgelehnt}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">Aufgegeben</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold text-destructive">{counts.aufgegeben}</p>
            </CardContent>
          </Card>
        </div>

        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Eingang</TableHead>
                <TableHead>Praxis</TableHead>
                <TableHead>E-Mail</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>HFX-Nummer</TableHead>
                <TableHead className="text-right">Versuche</TableHead>
                <TableHead>Fehlertext</TableHead>
                <TableHead className="text-right">Aktion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                    {loading ? "Lade Einträge…" : "Noch keine Einsendungen protokolliert."}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow
                    key={row.conversion_id}
                    onClick={() => setSelectedRow(row)}
                    className="cursor-pointer hover:bg-muted/50"
                  >
                    <TableCell className="whitespace-nowrap text-xs">
                      {formatBerlinDateTime(row.submitted_at)}
                    </TableCell>
                    <TableCell className="font-medium">{row.praxis_name ?? "–"}</TableCell>
                    <TableCell className="text-sm">{row.email ?? "–"}</TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(row.status)}>{row.status}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs font-mono">
                      {row.hfx_customer_number ?? "–"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.attempts}</TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground" title={row.last_error ?? ""}>
                      {row.last_error ?? "–"}
                    </TableCell>
                    <TableCell className="text-right">
                      {SEND_NOW_STATUSES.has(row.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyAction !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmSendRow(row);
                          }}
                        >
                          <Send className="mr-1.5 h-3.5 w-3.5" />
                          Jetzt senden
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <Dialog open={selectedRow !== null} onOpenChange={(open) => !open && setSelectedRow(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Payload-Details</DialogTitle>
            <DialogDescription>
              Conversion-ID: {selectedRow?.conversion_id}
              {selectedRow?.last_http_status != null ? ` · HTTP ${selectedRow.last_http_status}` : ""}
            </DialogDescription>
          </DialogHeader>
          {selectedRow && (
            <div className="space-y-3 text-sm">
              {selectedRow.page_url && (
                <p className="text-xs text-muted-foreground break-all">Seite: {selectedRow.page_url}</p>
              )}
              <pre className="max-h-96 overflow-auto rounded-md bg-muted p-4 text-xs font-mono">
                {JSON.stringify(selectedRow.payload, null, 2)}
              </pre>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmActivateOpen} onOpenChange={setConfirmActivateOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Abgleich aktiv schalten?</AlertDialogTitle>
            <AlertDialogDescription>
              Ab jetzt werden neue GOÄ-Anfragen automatisch ans Portal übergeben. Anfragen von vorher werden nicht nachgeholt.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyAction !== null}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyAction !== null}
              onClick={(e) => {
                e.preventDefault();
                void handleModeChange("activate");
              }}
            >
              Aktiv schalten
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmSendRow !== null} onOpenChange={(open) => !open && setConfirmSendRow(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Einsendung jetzt senden?</AlertDialogTitle>
            <AlertDialogDescription>
              Das legt ein Qodia-Konto an und verschickt Zugangsdaten an diese Adresse.
              {confirmSendRow?.email ? ` (${confirmSendRow.email})` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyAction !== null}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyAction !== null}
              onClick={(e) => {
                e.preventDefault();
                if (confirmSendRow) void handleSendNow(confirmSendRow);
              }}
            >
              Jetzt senden
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MainLayout>
  );
}