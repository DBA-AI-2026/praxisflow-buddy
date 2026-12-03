import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { AlertCircle, Loader2, Mail, Save, Send } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabaseClient";
import {
  DEFAULT_UMSATZ_REPORT_RECIPIENTS,
  parseUmsatzRecipients,
} from "../../../supabase/functions/umsatz-monthly-report/handler";

interface DispatchRow {
  id: string;
  period_key: string;
  mode: "auto" | "preview";
  recipients: string[];
  status: "reserved" | "sent" | "failed";
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

interface Props {
  isAdmin: boolean;
}

function formatTimestamp(value: string | null): string {
  if (!value) return "–";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("de-DE", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(d);
}

function statusLabel(status: DispatchRow["status"]): string {
  if (status === "sent") return "Versendet";
  if (status === "failed") return "Fehlgeschlagen";
  return "Reserviert";
}

export function UmsatzMonthlyMailSection({ isAdmin }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [recipientsInput, setRecipientsInput] = useState(DEFAULT_UMSATZ_REPORT_RECIPIENTS.join(", "));

  const { data: configuredRecipients } = useQuery({
    queryKey: ["umsatz-report-settings"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "umsatz_report_settings")
        .maybeSingle();
      if (error) throw error;
      const parsed = parseUmsatzRecipients((data?.value as Record<string, unknown> | null)?.recipients);
      return parsed.length > 0 ? parsed : [...DEFAULT_UMSATZ_REPORT_RECIPIENTS];
    },
  });

  useEffect(() => {
    if (configuredRecipients) setRecipientsInput(configuredRecipients.join(", "));
  }, [configuredRecipients]);

  const { data: dispatches = [], isLoading: dispatchesLoading } = useQuery({
    queryKey: ["umsatz-report-dispatches"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("umsatz_report_dispatches")
        .select("id, period_key, mode, recipients, status, error, created_at, sent_at")
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return (data ?? []) as DispatchRow[];
    },
  });

  const saveRecipientsMutation = useMutation({
    mutationFn: async () => {
      if (!isAdmin) throw new Error("Keine Berechtigung");
      const parsed = parseUmsatzRecipients(recipientsInput);
      if (parsed.length === 0) {
        throw new Error("Bitte mindestens eine gültige E-Mail-Adresse angeben.");
      }
      const { error } = await supabase
        .from("app_settings")
        .upsert({ key: "umsatz_report_settings", value: { recipients: parsed } }, { onConflict: "key" });
      if (error) throw error;
      return parsed;
    },
    onSuccess: (parsed) => {
      setRecipientsInput(parsed.join(", "));
      queryClient.invalidateQueries({ queryKey: ["umsatz-report-settings"] });
      toast({ title: "Gespeichert", description: `Empfänger aktualisiert (${parsed.join(", ")}).` });
    },
    onError: (err: Error) => {
      toast({ title: "Fehler", description: err.message, variant: "destructive" });
    },
  });

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (!isAdmin) throw new Error("Keine Berechtigung");
      const { data, error } = await supabase.functions.invoke("umsatz-monthly-report", {
        body: { mode: "preview" },
      });
      if (error) {
        let message = error.message;
        if (error instanceof FunctionsHttpError) {
          const raw = await error.context.text();
          try {
            const parsed = JSON.parse(raw);
            if (parsed?.error) message = String(parsed.error);
          } catch {
            if (raw) message = raw;
          }
        }
        throw new Error(message);
      }
      if (data?.error) throw new Error(String(data.error));
      return data as { month_label?: string; recipients?: string[] };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["umsatz-report-dispatches"] });
      toast({
        title: "Vorschau versendet",
        description: `Umsatzbericht ${data?.month_label ?? ""} an ${(data?.recipients ?? []).join(", ")} gesendet.`,
      });
    },
    onError: (err: Error) => {
      queryClient.invalidateQueries({ queryKey: ["umsatz-report-dispatches"] });
      toast({ title: "Vorschau fehlgeschlagen", description: err.message, variant: "destructive" });
    },
  });

  if (!isAdmin) return null;

  const latestFailed = dispatches.find((d) => d.status === "failed") ?? null;

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <Mail className="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <CardTitle className="text-lg">Monats-Mail</CardTitle>
              <CardDescription>
                Automatischer Versand am 5. jedes Monats um 07:00 Uhr deutscher Zeit (Vormonat + laufendes Jahr als Excel-Anhang).
              </CardDescription>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => previewMutation.mutate()}
            disabled={previewMutation.isPending}
          >
            {previewMutation.isPending
              ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              : <Send className="mr-2 h-4 w-4" />}
            Vorschau an mich senden
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {latestFailed && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Versand fehlgeschlagen ({latestFailed.period_key})</AlertTitle>
            <AlertDescription>
              {latestFailed.mode === "auto" ? "Automatischer Monatsversand" : "Vorschauversand"} vom{" "}
              {formatTimestamp(latestFailed.created_at)} fehlgeschlagen:{" "}
              <span className="font-medium">{latestFailed.error || "Unbekannter Fehler"}</span>
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="umsatz-mail-recipients">
              Empfänger (mehrere Adressen mit Komma oder Semikolon trennen)
            </Label>
            <Input
              id="umsatz-mail-recipients"
              value={recipientsInput}
              onChange={(e) => setRecipientsInput(e.target.value)}
              placeholder={DEFAULT_UMSATZ_REPORT_RECIPIENTS.join(", ")}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => saveRecipientsMutation.mutate()}
            disabled={saveRecipientsMutation.isPending}
          >
            {saveRecipientsMutation.isPending
              ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              : <Save className="mr-1.5 h-4 w-4" />}
            Speichern
          </Button>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          {dispatchesLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : dispatches.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              Noch keine Monats-Mails protokolliert.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Zeitpunkt</TableHead>
                  <TableHead>Monat</TableHead>
                  <TableHead>Modus</TableHead>
                  <TableHead>Empfänger</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dispatches.map((row) => (
                  <TableRow
                    key={row.id}
                    className={row.status === "failed" ? "bg-destructive/10 hover:bg-destructive/15" : undefined}
                  >
                    <TableCell className="text-xs text-muted-foreground">
                      {formatTimestamp(row.sent_at ?? row.created_at)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{row.period_key}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">
                        {row.mode === "auto" ? "Automatisch" : "Vorschau"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {Array.isArray(row.recipients) ? row.recipients.join(", ") : "–"}
                    </TableCell>
                    <TableCell className="text-xs">
                      <Badge variant={row.status === "failed" ? "destructive" : row.status === "sent" ? "secondary" : "outline"}>
                        {statusLabel(row.status)}
                      </Badge>
                      {row.error && (
                        <span className="ml-2 font-medium text-destructive">{row.error}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </CardContent>
    </Card>
  );
}