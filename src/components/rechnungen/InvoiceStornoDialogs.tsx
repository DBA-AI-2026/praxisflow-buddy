import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, AlertTriangle } from "lucide-react";

export interface BackfillPreviewItem {
  invoice_id: string;
  invoice_number: string;
  customer_name: string;
  customer_number: string | null;
  billing_period_month: string | null;
  invoice_date: string;
  gross_amount: number;
  is_testcluster: boolean;
  will_create_doc: boolean;
  will_send_mail: boolean;
  will_refund: boolean;
  refund_amount: number;
  mail_variant: string;
  hint: string;
}

export interface BackfillPreviewData {
  items: BackfillPreviewItem[];
  total_count: number;
  mail_count: number;
  refund_count: number;
  total_refund_amount: number;
}

interface CancelInvoiceDialogProps {
  invoice: {
    id: string;
    invoice_number: string;
    customer_name: string;
    gross_amount: number;
    status: string;
    email_sent_at: string | null;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (invoiceId: string, reason: string) => void;
}

export function CancelInvoiceDialog({
  invoice,
  submitting,
  onClose,
  onConfirm,
}: CancelInvoiceDialogProps) {
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (invoice) setReason("");
  }, [invoice?.id]);

  return (
    <Dialog open={!!invoice} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Rechnung {invoice?.invoice_number} stornieren</DialogTitle>
          <DialogDescription>
            Es wird eine revisionssichere Stornorechnung mit negativen Beträgen, FiBu-Gegenbuchung und
            Rücknahme der laufenden Verbrauchsprovision erzeugt.
          </DialogDescription>
        </DialogHeader>
        {invoice && (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-md bg-muted/50 p-3 space-y-1">
              <div><span className="text-muted-foreground">Kunde:</span> <strong>{invoice.customer_name}</strong></div>
              <div><span className="text-muted-foreground">Bruttobetrag:</span> <strong>{Number(invoice.gross_amount).toFixed(2)} €</strong></div>
              <div>
                <span className="text-muted-foreground">Automatische Schritte nach Bestätigung:</span>
                <ul className="list-disc pl-5 mt-1 text-xs space-y-0.5 text-muted-foreground">
                  <li>Stornobeleg mit neuer laufender Nummer anlegen</li>
                  <li>{invoice.email_sent_at ? "Stornorechnung per E-Mail mit PDF an Kunden senden" : "Kein Mailversand (Original wurde nicht versendet)"}</li>
                  <li>{invoice.status === "bezahlt" ? "Stripe-Erstattung prüfen/auslösen (bei Fehler Hinweis & Admin-Mail)" : "Keine Stripe-Erstattung (Original nicht bezahlt)"}</li>
                </ul>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="storno-reason">Stornogrund (Pflichtfeld, nur intern) *</Label>
              <Textarea
                id="storno-reason"
                rows={3}
                placeholder="z. B. Falsche Verbrauchsmenge abgerechnet..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>Abbrechen</Button>
          <Button
            variant="destructive"
            disabled={submitting || !reason.trim() || !invoice}
            onClick={() => invoice && onConfirm(invoice.id, reason.trim())}
          >
            {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Storniere…</> : "Verbindlich stornieren"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ManualRefundDialogProps {
  invoice: {
    id: string;
    invoice_number: string;
    customer_name: string;
    gross_amount: number;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (invoiceId: string, refundedAt: string, reference: string) => void;
}

export function ManualRefundDialog({
  invoice,
  submitting,
  onClose,
  onConfirm,
}: ManualRefundDialogProps) {
  const [refundedAt, setRefundedAt] = useState(() => new Date().toISOString().split("T")[0]);
  const [reference, setReference] = useState("");

  useEffect(() => {
    if (invoice) {
      setRefundedAt(new Date().toISOString().split("T")[0]);
      setReference("");
    }
  }, [invoice?.id]);

  return (
    <Dialog open={!!invoice} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Erstattung außerhalb von Stripe vermerken</DialogTitle>
          <DialogDescription>
            Vermerkt eine manuell erfolgte Erstattung (z. B. per Überweisung) einmalig und revisionssicher
            an Rechnung {invoice?.invoice_number}. Es wird kein Stripe-Aufruf ausgelöst.
          </DialogDescription>
        </DialogHeader>
        {invoice && (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-md bg-muted/50 p-3 space-y-1">
              <div><span className="text-muted-foreground">Kunde:</span> <strong>{invoice.customer_name}</strong></div>
              <div><span className="text-muted-foreground">Bruttobetrag:</span> <strong>{Math.abs(Number(invoice.gross_amount)).toFixed(2)} €</strong></div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="manual-refund-date">Erstattungsdatum *</Label>
              <Input
                id="manual-refund-date"
                type="date"
                value={refundedAt}
                onChange={(e) => setRefundedAt(e.target.value)}
                disabled={submitting}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="manual-refund-ref">Referenz (Pflichtfeld) *</Label>
              <Input
                id="manual-refund-ref"
                placeholder="z. B. Überweisung Fibu vom 16.09.2026"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>Abbrechen</Button>
          <Button
            disabled={submitting || !refundedAt || !reference.trim() || !invoice}
            onClick={() => invoice && onConfirm(invoice.id, refundedAt, reference.trim())}
          >
            {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Speichere…</> : "Erstattung vermerken"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface OpenRefundCandidate {
  id: string;
  status: string;
  document_type?: string | null;
  refunded_at?: string | null;
  refund_waived_at?: string | null;
}

/**
 * SYNCHRONIZE mit public.invoice_refund_open(uuid) (Migration 0039):
 * status = 'storniert' AND document_type <> 'stornorechnung' AND refunded_at IS NULL
 * AND refund_waived_at IS NULL AND Zahlungsnachweis (paidInvoiceIds).
 */
export function isOpenRefundInvoice(
  inv: OpenRefundCandidate,
  paidInvoiceIds: ReadonlySet<string>,
): boolean {
  return (
    inv.status === "storniert" &&
    inv.document_type !== "stornorechnung" &&
    !inv.refunded_at &&
    !inv.refund_waived_at &&
    paidInvoiceIds.has(inv.id)
  );
}

interface WaiveRefundDialogProps {
  invoice: {
    id: string;
    invoice_number: string;
    customer_name: string;
    gross_amount: number;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (invoiceId: string, reason: string) => void;
}

export function WaiveRefundDialog({
  invoice,
  submitting,
  onClose,
  onConfirm,
}: WaiveRefundDialogProps) {
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (invoice) setReason("");
  }, [invoice?.id]);

  return (
    <Dialog open={!!invoice} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Verzicht auf Erstattung vermerken</DialogTitle>
          <DialogDescription>
            Rechnung {invoice?.invoice_number}: Der Vermerk ist endgültig und nicht änderbar.
          </DialogDescription>
        </DialogHeader>
        {invoice && (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-md bg-muted/50 p-3 space-y-1">
              <div><span className="text-muted-foreground">Kunde:</span> <strong>{invoice.customer_name}</strong></div>
              <div><span className="text-muted-foreground">Bruttobetrag:</span> <strong>{Math.abs(Number(invoice.gross_amount)).toFixed(2)} €</strong></div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="waive-refund-reason">Begründung *</Label>
              <Textarea
                id="waive-refund-reason"
                rows={3}
                placeholder="z. B. Zahler verzichtet auf Erstattung..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>Abbrechen</Button>
          <Button
            disabled={submitting || !reason.trim() || !invoice}
            onClick={() => invoice && onConfirm(invoice.id, reason.trim())}
          >
            {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Speichere…</> : "Verzicht vermerken"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface CorrectRefundDateDialogProps {
  invoice: {
    id: string;
    invoice_number: string;
    customer_name: string;
    refunded_at?: string | null;
    refund_reference?: string | null;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (invoiceId: string, newDate: string, reason: string) => void;
}

export function CorrectRefundDateDialog({
  invoice,
  submitting,
  onClose,
  onConfirm,
}: CorrectRefundDateDialogProps) {
  const [newDate, setNewDate] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (invoice) {
      setNewDate(invoice.refunded_at ? invoice.refunded_at.slice(0, 10) : "");
      setReason("");
    }
  }, [invoice?.id, invoice?.refunded_at]);

  return (
    <Dialog open={!!invoice} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Erstattungsdatum berichtigen</DialogTitle>
          <DialogDescription>
            Berichtigt das Erstattungsdatum an Rechnung {invoice?.invoice_number}. Die Erstattungsreferenz bleibt
            unverändert; alter Wert, neuer Wert und Grund werden im Statusverlauf protokolliert.
          </DialogDescription>
        </DialogHeader>
        {invoice && (
          <div className="space-y-4 py-2 text-sm">
            <div className="rounded-md bg-muted/50 p-3 space-y-1">
              <div><span className="text-muted-foreground">Kunde:</span> <strong>{invoice.customer_name}</strong></div>
              <div>
                <span className="text-muted-foreground">Bisheriges Datum:</span>{" "}
                <strong>{invoice.refunded_at ? new Date(invoice.refunded_at).toLocaleDateString("de-DE") : "–"}</strong>
              </div>
              <div>
                <span className="text-muted-foreground">Referenz (bleibt unverändert):</span>{" "}
                <span>{invoice.refund_reference || "–"}</span>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="correct-refund-date">Neues Erstattungsdatum *</Label>
              <Input
                id="correct-refund-date"
                type="date"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                disabled={submitting}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="correct-refund-reason">Grund (Pflichtfeld) *</Label>
              <Textarea
                id="correct-refund-reason"
                rows={3}
                placeholder="z. B. Datum aus Stripe-Erstattung übernommen..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>Abbrechen</Button>
          <Button
            disabled={submitting || !newDate || !reason.trim() || !invoice}
            onClick={() => invoice && onConfirm(invoice.id, newDate, reason.trim())}
          >
            {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Speichere…</> : "Datum berichtigen"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface BackfillPreviewDialogProps {
  open: boolean;
  loading: boolean;
  executing: boolean;
  preview: BackfillPreviewData | null;
  error: string | null;
  onClose: () => void;
  onConfirmExecute: () => void;
}

export function BackfillPreviewDialog({
  open,
  loading,
  executing,
  preview,
  error,
  onClose,
  onConfirmExecute,
}: BackfillPreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !executing) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Fehlende Stornobelege erzeugen – Live-Vorschau</DialogTitle>
          <DialogDescription>
            Prüfung aller stornierten Rechnungen ohne Stornobeleg inklusive Live-Erstattungsstand aus Stripe.
            Nach Bestätigung werden Belege, Kundenmails (Text B) und fällige Erstattungen automatisch ausgeführt.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10 gap-2 text-muted-foreground text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Lade Altfall-Vorschau und Stripe-Status…
          </div>
        ) : error ? (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        ) : !preview || preview.items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Alle stornierten Rechnungen besitzen bereits einen Stornobeleg.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Fälle gesamt</div>
                <div className="text-lg font-bold">{preview.total_count}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Mails an Kunden</div>
                <div className="text-lg font-bold">{preview.mail_count}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Stripe-Erstattungen</div>
                <div className="text-lg font-bold">{preview.refund_count}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Summe Erstattungen</div>
                <div className="text-lg font-bold">{preview.total_refund_amount.toFixed(2)} €</div>
              </div>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Rechnung</TableHead>
                  <TableHead>Kunde</TableHead>
                  <TableHead className="text-right">Brutto</TableHead>
                  <TableHead>Beleg</TableHead>
                  <TableHead>Mail</TableHead>
                  <TableHead>Erstattung</TableHead>
                  <TableHead>Hinweis</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.items.map((item) => (
                  <TableRow key={item.invoice_id}>
                    <TableCell className="font-mono text-xs font-medium">{item.invoice_number}</TableCell>
                    <TableCell className="text-xs">
                      <div>{item.customer_name}</div>
                      {item.is_testcluster && <Badge variant="outline" className="text-[10px] mt-0.5">Testcluster</Badge>}
                    </TableCell>
                    <TableCell className="text-right text-xs font-medium">{item.gross_amount.toFixed(2)} €</TableCell>
                    <TableCell className="text-xs">Ja</TableCell>
                    <TableCell className="text-xs">{item.will_send_mail ? "Ja (Text B)" : "Nein"}</TableCell>
                    <TableCell className="text-xs">
                      {item.will_refund ? `Ja (${item.refund_amount.toFixed(2)} €)` : "Nein"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{item.hint}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={executing}>Abbrechen</Button>
          <Button
            variant="destructive"
            disabled={loading || executing || !preview || preview.items.length === 0}
            onClick={onConfirmExecute}
          >
            {executing ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Führe aus…</> : "Altfälle jetzt verbindlich ausführen"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}