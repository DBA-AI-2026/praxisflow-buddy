import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { MainLayout } from "@/components/layout/MainLayout";
import { supabase } from "@/lib/supabaseClient";
import { useUserRole } from "@/hooks/useUserRole";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Plus,
  Send,
  Trash2,
  Eye,
  FileText,
  Euro,
  CheckCircle2,
  Clock,
  XCircle,
  Search,
  RefreshCw,
  Download,
  Zap,
  Receipt,
  Link,
  AlertTriangle,
  UserCheck,
  RotateCcw,
  Banknote,
  Calendar,
} from "lucide-react";
import { generateInvoicePdf } from "@/lib/generateInvoicePdf";
import { generateInvoicePdfV2 } from "@/lib/generateInvoicePdfV2";
import { openPdfBlob } from "@/lib/openPdfBlob";
import { INVOICE_STATUS_CONFIG } from "@/lib/invoiceStatus";
import {
  canCancelInvoice,
  canMarkInvoiceAsPaid,
  formatInvoiceDbError,
  isForbiddenTestCustomerNumber,
} from "@/lib/invoiceErrors";
import {
  BackfillPreviewDialog,
  CancelInvoiceDialog,
  CorrectRefundDateDialog,
  ManualRefundDialog,
  WaiveRefundDialog,
  isOpenRefundInvoice,
  type BackfillPreviewData,
} from "@/components/rechnungen/InvoiceStornoDialogs";

interface InvoicePosition {
  description: string;
  quantity: number;
  unit_price: number;
}

interface Invoice {
  id: string;
  invoice_number: string;
  contract_id: string | null;
  customer_name: string;
  customer_number: string | null;
  rechnungs_email: string | null;
  adresse: string | null;
  plz: string | null;
  ort: string | null;
  positions: InvoicePosition[];
  net_amount: number;
  tax_rate: number;
  tax_amount: number;
  gross_amount: number;
  invoice_date: string;
  due_date: string | null;
  status: string;
  email_sent_at: string | null;
  exported_to_lexware: boolean;
  notes: string | null;
  created_at: string;
  document_type?: string | null;
  cancels_invoice_id?: string | null;
  storno_reason?: string | null;
  refunded_at?: string | null;
  refund_reference?: string | null;
  refund_waived_at?: string | null;
  refund_waived_reason?: string | null;
  stripe_invoice_id?: string | null;
  // joined from contracts - always Stripe
  payment_method?: "stripe" | null;
}

interface Contract {
  id: string;
  customer_name: string;
  hfx_customer_number: string | null;
  rechnungs_email: string | null;
  adresse: string | null;
  plz: string | null;
  ort: string | null;
  monthly_price: number;
  product_name: string;
  status: string;
  start_date: string;
}

interface UsageCharge {
  id: string;
  hfx_customer_number: string;
  contract_id: string | null;
  period_from: string;
  period_to: string;
  quantity: number;
  unit_price: number;
  net_amount: number;
  unit_description: string;
  status: string;
  source: string;
  notes: string | null;
  received_at: string;
  invoice_id: string | null;
}

interface InvoiceStatusLogEntry {
  id: string;
  invoice_id: string;
  old_status: string | null;
  new_status: string;
  changed_at: string;
  changed_by_label: string;
  source: string;
  note: string | null;
}

interface InvoiceNumberGap {
  id: string;
  invoice_number: string;
  period_description: string;
  reason: string;
  recorded_at: string;
  recorded_by_label: string;
}

const STATUS_CONFIG = INVOICE_STATUS_CONFIG;

const getTodayIso = () => new Date().toISOString().split("T")[0];

const EMPTY_POSITION: InvoicePosition = { description: "", quantity: 1, unit_price: 0 };

function calcAmounts(positions: InvoicePosition[], taxRate: number) {
  const net = positions.reduce((s, p) => s + p.quantity * p.unit_price, 0);
  const tax = net * (taxRate / 100);
  return { net_amount: net, tax_amount: tax, gross_amount: net + tax };
}

export default function Rechnungen() {
  const { toast } = useToast();
  const { isAdmin, isFibu } = useUserRole();
  const canReadGaps = isAdmin || isFibu;
  const [searchParams] = useSearchParams();
  // Deep-Link aus der Dashboard-Kachel: /rechnungen?status=zahlung_fehlgeschlagen
  const statusParam = searchParams.get("status");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [usageCharges, setUsageCharges] = useState<UsageCharge[]>([]);
  const [usageLoading, setUsageLoading] = useState(true);
  const [invoicingChargeId, setInvoicingChargeId] = useState<string | null>(null);
  const [numberGaps, setNumberGaps] = useState<InvoiceNumberGap[]>([]);
  const [gapsLoading, setGapsLoading] = useState(false);
  const [statusLog, setStatusLog] = useState<InvoiceStatusLogEntry[]>([]);
  const [statusLogLoading, setStatusLogLoading] = useState(false);

  // Ungeklaert resolve dialog
  const [resolveCharge, setResolveCharge] = useState<UsageCharge | null>(null);
  const [resolveContracts, setResolveContracts] = useState<Contract[]>([]);
  const [resolveContractId, setResolveContractId] = useState<string>("");
  const [resolveLoading, setResolveLoading] = useState(false);
  const [resolveSaving, setResolveSaving] = useState(false);

  const [search, setSearch] = useState("");
  const [usageSearch, setUsageSearch] = useState("");

  // Dialog states
  const [showCreate, setShowCreate] = useState(false);
  const [showDetail, setShowDetail] = useState<Invoice | null>(null);
  const [markPaidTarget, setMarkPaidTarget] = useState<Invoice | null>(null);
  const [retryTarget, setRetryTarget] = useState<Invoice | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [manualRefundTarget, setManualRefundTarget] = useState<Invoice | null>(null);
  const [savingRefund, setSavingRefund] = useState(false);
  const [waiveRefundTarget, setWaiveRefundTarget] = useState<Invoice | null>(null);
  const [savingWaiver, setSavingWaiver] = useState(false);
  const [correctRefundTarget, setCorrectRefundTarget] = useState<Invoice | null>(null);
  const [correctingRefund, setCorrectingRefund] = useState(false);
  const [showBackfillDialog, setShowBackfillDialog] = useState(false);
  const [backfillLoading, setBackfillLoading] = useState(false);
  const [backfillExecuting, setBackfillExecuting] = useState(false);
  const [backfillPreview, setBackfillPreview] = useState<BackfillPreviewData | null>(null);
  const [backfillError, setBackfillError] = useState<string | null>(null);
  const [paidInvoiceIds, setPaidInvoiceIds] = useState<Set<string>>(new Set());

  const [sendingId, setSendingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [detailEmail, setDetailEmail] = useState<string>("");
  const [pdfDesign, setPdfDesign] = useState<"design1" | "design2">("design2");

  // Create form
  const [form, setForm] = useState({
    contract_id: "",
    customer_name: "",
    customer_number: "",
    rechnungs_email: "",
    adresse: "",
    plz: "",
    ort: "",
    invoice_date: getTodayIso(),
    due_date: "",
    tax_rate: 19,
    notes: "",
  });
  const [positions, setPositions] = useState<InvoicePosition[]>([{ ...EMPTY_POSITION }]);
  const [submitting, setSubmitting] = useState(false);

  const fetchInvoices = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("invoices")
      .select("*")
      .order("created_at", { ascending: false });
    if (!error && data) {
      setInvoices(data.map((r) => ({
        ...r,
        positions: (r.positions as unknown as InvoicePosition[]) || [],
        payment_method: r.contract_id ? "stripe" : null,
      } as Invoice)));
    }
    setLoading(false);
  };

  const fetchContracts = async () => {
    const { data } = await supabase
      .from("contracts")
      .select("id, customer_name, hfx_customer_number, rechnungs_email, adresse, plz, ort, monthly_price, product_name, status, start_date")
      .eq("status", "aktiv")
      .order("customer_name");
    if (data) setContracts(data as Contract[]);
  };

  const fetchUsageCharges = async () => {
    setUsageLoading(true);
    const { data, error } = await supabase
      .from("usage_charges")
      .select("*")
      .order("received_at", { ascending: false });
    if (!error && data) setUsageCharges(data as UsageCharge[]);
    setUsageLoading(false);
  };

  const fetchNumberGaps = async () => {
    if (!canReadGaps) return;
    setGapsLoading(true);
    const { data, error } = await (supabase as any)
      .from("invoice_number_gaps")
      .select("id, invoice_number, period_description, reason, recorded_at, recorded_by_label")
      .order("invoice_number", { ascending: true });
    if (!error && data) setNumberGaps(data as InvoiceNumberGap[]);
    setGapsLoading(false);
  };

  const fetchStatusLog = async (invoiceId: string) => {
    setStatusLogLoading(true);
    const { data, error } = await (supabase as any)
      .from("invoice_status_log")
      .select("id, seq, invoice_id, old_status, new_status, changed_at, changed_by_label, source, note")
      .eq("invoice_id", invoiceId)
      .order("seq", { ascending: true });
    if (!error && data) {
      setStatusLog(data as InvoiceStatusLogEntry[]);
    } else {
      setStatusLog([]);
    }
    setStatusLogLoading(false);
  };

  const fetchPaidInvoiceIndicators = async (currentInvoices: Invoice[]) => {
    if (!canReadGaps || currentInvoices.length === 0) {
      setPaidInvoiceIds(new Set());
      return;
    }
    const storniertOriginals = currentInvoices.filter(
      (inv) => inv.status === "storniert" && inv.document_type !== "stornorechnung",
    );
    if (storniertOriginals.length === 0) {
      setPaidInvoiceIds(new Set());
      return;
    }
    const ids = storniertOriginals.map((i) => i.id);
    const paidSet = new Set<string>();

    const { data: logRows } = await (supabase as any)
      .from("invoice_status_log")
      .select("invoice_id, old_status, new_status")
      .in("invoice_id", ids);
    for (const row of logRows ?? []) {
      if (row.old_status === "bezahlt" || row.new_status === "bezahlt") {
        paidSet.add(row.invoice_id);
      }
    }

    const { data: fibuRows } = await supabase
      .from("fibu_events")
      .select("source_reference_id, metadata")
      .eq("event_type", "payment_received_reference");
    for (const fe of fibuRows ?? []) {
      const refStripe = fe.source_reference_id;
      const metaInvNo = (fe.metadata as any)?.hfx_invoice_number;
      for (const inv of storniertOriginals) {
        if ((refStripe && inv.stripe_invoice_id === refStripe) || (metaInvNo && inv.invoice_number === metaInvNo)) {
          paidSet.add(inv.id);
        }
      }
    }

    setPaidInvoiceIds(paidSet);
  };

  useEffect(() => {
    fetchInvoices();
    fetchContracts();
    fetchUsageCharges();
  }, []);

  useEffect(() => {
    if (canReadGaps) fetchNumberGaps();
  }, [canReadGaps]);

  useEffect(() => {
    if (canReadGaps) fetchPaidInvoiceIndicators(invoices);
  }, [canReadGaps, invoices]);

  useEffect(() => {
    if (showDetail?.id) {
      fetchStatusLog(showDetail.id);
    } else {
      setStatusLog([]);
    }
  }, [showDetail?.id]);

  const handleContractSelect = (contractId: string) => {
    const c = contracts.find((x) => x.id === contractId);
    if (!c) return;
    setForm((f) => ({
      ...f,
      contract_id: contractId,
      customer_name: c.customer_name,
      customer_number: c.hfx_customer_number || "",
      rechnungs_email: c.rechnungs_email || "",
      adresse: c.adresse || "",
      plz: c.plz || "",
      ort: c.ort || "",
    }));

    // Grundgebühr-Waiver: Gilt nur für HFX GOÄ Verträge, die VOR dem 30.06.2026 abgeschlossen wurden, bis 31.12.2026
    const now = new Date();
    const waiverCutoff = new Date("2026-06-30T23:59:59");
    const waiverEndDate = new Date("2027-01-01");
    const contractStartDate = c.start_date ? new Date(c.start_date) : null;
    const isGoaeProduct = c.product_name?.toLowerCase().includes("goä") || c.product_name?.toLowerCase().includes("goa");
    const isEligibleContract = contractStartDate !== null && contractStartDate <= waiverCutoff;
    const isInWaiverPeriod = isGoaeProduct && isEligibleContract && now < waiverEndDate;
    const effectivePrice = isInWaiverPeriod ? 0 : c.monthly_price;
    const monthNames = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
    const billingPeriod = `${monthNames[now.getMonth()]} ${now.getFullYear()}`;
    const description = isInWaiverPeriod
      ? `${c.product_name} – ${billingPeriod} (Einführungsangebot: Grundgebühr entfällt bis 31.12.2026)`
      : `${c.product_name} – ${billingPeriod}`;

    setPositions([{
      description,
      quantity: 1,
      unit_price: effectivePrice,
    }]);
  };

  const updatePosition = (i: number, field: keyof InvoicePosition, value: string | number) => {
    setPositions((prev) => prev.map((p, idx) => idx === i ? { ...p, [field]: value } : p));
  };

  const addPosition = () => setPositions((p) => [...p, { ...EMPTY_POSITION }]);
  const removePosition = (i: number) => setPositions((p) => p.filter((_, idx) => idx !== i));

  const { net_amount, tax_amount, gross_amount } = calcAmounts(positions, form.tax_rate);

  const handleCreate = async () => {
    if (!isAdmin) return;
    if (!form.customer_name.trim()) {
      toast({ title: "Fehlende Pflichtfelder", description: "Bitte Kundennamen eingeben.", variant: "destructive" });
      return;
    }
    if (isForbiddenTestCustomerNumber(form.customer_number)) {
      toast({
        title: "Ungültige Kundennummer",
        description: "Kundennummern mit TEST-HARNESS sind für manuelle Rechnungen nicht zulässig.",
        variant: "destructive",
      });
      return;
    }
    if (positions.some((p) => !p.description.trim())) {
      toast({ title: "Fehlende Positionen", description: "Bitte alle Beschreibungen ausfüllen.", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.rpc("create_manual_invoice", {
        p_customer_name: form.customer_name,
        p_positions: positions as any,
        p_net_amount: net_amount,
        p_tax_rate: form.tax_rate,
        p_tax_amount: tax_amount,
        p_gross_amount: gross_amount,
        p_contract_id: form.contract_id || null,
        p_customer_number: form.customer_number || null,
        p_rechnungs_email: form.rechnungs_email || null,
        p_adresse: form.adresse || null,
        p_plz: form.plz || null,
        p_ort: form.ort || null,
        p_due_date: form.due_date || null,
        p_notes: form.notes || null,
      });
      if (error) throw error;
      toast({ title: "Rechnung erstellt", description: "Die Rechnung wurde erfolgreich gespeichert." });
      setShowCreate(false);
      resetForm();
      fetchInvoices();
    } catch (e: any) {
      toast({ title: "Fehler", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setForm({
      contract_id: "", customer_name: "", customer_number: "", rechnungs_email: "",
      adresse: "", plz: "", ort: "",
      invoice_date: getTodayIso(),
      due_date: "", tax_rate: 19, notes: "",
    });
    setPositions([{ ...EMPTY_POSITION }]);
  };

  const handleSendEmail = async (invoice: Invoice, overrideEmail?: string) => {
    if (!isAdmin) return;
    const emailToUse = overrideEmail || invoice.rechnungs_email;
    if (!emailToUse) {
      toast({ title: "Keine E-Mail-Adresse", description: "Bitte eine Rechnungs-E-Mail eingeben.", variant: "destructive" });
      return;
    }
    // If email changed, save it first
    if (overrideEmail && overrideEmail !== invoice.rechnungs_email) {
      const { error: emailSaveErr } = await supabase.from("invoices").update({ rechnungs_email: overrideEmail }).eq("id", invoice.id);
      if (emailSaveErr) {
        toast({ title: "E-Mail konnte nicht gespeichert werden", description: formatInvoiceDbError(emailSaveErr), variant: "destructive" });
        return;
      }
      invoice = { ...invoice, rechnungs_email: overrideEmail };
    }
    setSendingId(invoice.id);
    try {
      // Generate PDF and convert to base64 for attachment
      let pdfBase64: string | undefined;
      try {
        let logoBytes: ArrayBuffer | undefined;
        try {
          const logoResp = await fetch("/logo.png");
          if (logoResp.ok) logoBytes = await logoResp.arrayBuffer();
        } catch { /* no logo */ }
        const pdfBytes = await (pdfDesign === "design2" ? generateInvoicePdfV2 : generateInvoicePdf)(invoice, logoBytes);
        // Convert Uint8Array → base64
        const binary = Array.from(pdfBytes).map((b) => String.fromCharCode(b)).join("");
        pdfBase64 = btoa(binary);
      } catch (pdfErr) {
        console.warn("PDF generation failed, sending without attachment:", pdfErr);
      }

      const { data, error } = await supabase.functions.invoke("send-invoice-email", {
        body: { invoiceId: invoice.id, pdfBase64 },
      });
      if (error) throw error;
      if (data?.warning) {
        toast({ title: "Hinweis zum Rechnungsversand", description: data.warning, variant: "destructive" });
      } else {
        toast({ title: "Rechnung versendet", description: `E-Mail an ${invoice.rechnungs_email} gesendet.` });
      }
      fetchInvoices();
      if (showDetail?.id === invoice.id) setShowDetail(null);
    } catch (e: any) {
      toast({ title: "Versand fehlgeschlagen", description: e.message, variant: "destructive" });
    } finally {
      setSendingId(null);
    }
  };

  const handleDownloadPdf = async (invoice: Invoice) => {
    try {
      let logoBytes: ArrayBuffer | undefined;
      try {
        const logoResp = await fetch("/logo.png");
        if (logoResp.ok) logoBytes = await logoResp.arrayBuffer();
      } catch { /* no logo */ }
      const isStorno = invoice.document_type === "stornorechnung";
      const originalInv = isStorno && invoice.cancels_invoice_id
        ? invoices.find((x) => x.id === invoice.cancels_invoice_id)
        : undefined;
      const pdfInput = isStorno
        ? {
            ...invoice,
            original_invoice_number: originalInv?.invoice_number ?? null,
            original_invoice_date: originalInv?.invoice_date ?? null,
            original_was_paid: originalInv
              ? Boolean(originalInv.refunded_at || paidInvoiceIds.has(originalInv.id))
              : false,
          }
        : invoice;
      const pdfBytes = await (pdfDesign === "design2" ? generateInvoicePdfV2 : generateInvoicePdf)(pdfInput as any, logoBytes);
      const prefix = isStorno ? "Stornorechnung" : "Rechnung";
      openPdfBlob(pdfBytes, `${prefix}-${invoice.invoice_number}.pdf`);
    } catch (e: any) {
      toast({ title: "PDF-Fehler", description: e.message, variant: "destructive" });
    }
  };

  const handleMarkAsPaid = async () => {
    if (!isAdmin || !markPaidTarget) return;
    if (!canMarkInvoiceAsPaid(markPaidTarget.status)) {
      setMarkPaidTarget(null);
      return;
    }
    const target = markPaidTarget;
    setMarkPaidTarget(null);
    setSavingId(target.id);
    try {
      const { error } = await supabase.from("invoices").update({ status: "bezahlt" }).eq("id", target.id);
      if (error) {
        toast({ title: "Statusänderung abgelehnt", description: formatInvoiceDbError(error), variant: "destructive" });
        return;
      }
      toast({ title: "Als bezahlt markiert", description: `Rechnung ${target.invoice_number} wurde als bezahlt markiert.` });
      fetchInvoices();
      if (showDetail?.id === target.id) {
        setShowDetail({ ...showDetail, status: "bezahlt" });
        fetchStatusLog(target.id);
      }
    } catch (e: unknown) {
      toast({ title: "Statusänderung abgelehnt", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setSavingId(null);
    }
  };

  // Einzug wiederholen (admin-only). Beliebig oft drückbar, kein Zähler, keine Sperre.
  const handleRetryCharge = async () => {
    if (!isAdmin) return;
    if (!retryTarget) return;
    const invoice = retryTarget;
    setRetryTarget(null);
    setRetryingId(invoice.id);
    try {
      const { data, error } = await supabase.functions.invoke("auto-invoice", {
        body: { invoice_id: invoice.id },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || "Einzug erneut fehlgeschlagen.");
      toast({ title: "Einzug erfolgreich", description: `Rechnung ${invoice.invoice_number} wurde eingezogen.` });
      fetchInvoices();
    } catch (e: any) {
      toast({ title: "Einzug fehlgeschlagen", description: e.message, variant: "destructive" });
    } finally {
      setRetryingId(null);
    }
  };

  const handleCancelInvoice = async (invoiceId: string, reason: string) => {
    if (!isAdmin) return;
    setCancelling(true);
    try {
      const { data, error } = await supabase.functions.invoke("invoice-storno", {
        body: { action: "cancel", invoice_id: invoiceId, reason },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const descParts = [`Stornorechnung ${data.storno_invoice_number} angelegt.`];
      if (data.mail_sent) descParts.push("Kundenmail mit PDF versendet.");
      if (data.refund_status === "stripe_refunded") descParts.push("Stripe-Erstattung ausgelöst.");
      if (data.refund_status === "manual_required") descParts.push("Erstattung offen, per Überweisung nötig (Admins informiert).");
      toast({ title: "Rechnung storniert", description: descParts.join(" ") });
      setCancelTarget(null);
      setShowDetail(null);
      fetchInvoices();
    } catch (e: unknown) {
      toast({ title: "Stornierung fehlgeschlagen", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setCancelling(false);
    }
  };

  const handleRecordManualRefund = async (invoiceId: string, refundedAt: string, reference: string) => {
    if (!isAdmin) return;
    setSavingRefund(true);
    try {
      const { data, error } = await supabase.functions.invoke("invoice-storno", {
        body: {
          action: "record_manual_refund",
          invoice_id: invoiceId,
          refunded_at: refundedAt,
          refund_reference: reference,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Erstattung vermerkt", description: "Erstattungsdatum und Referenz wurden revisionssicher gespeichert." });
      setManualRefundTarget(null);
      await fetchInvoices();
      if (showDetail?.id === invoiceId) {
        setShowDetail((prev) => prev ? { ...prev, refunded_at: new Date(refundedAt).toISOString(), refund_reference: reference } : null);
        fetchStatusLog(invoiceId);
      }
    } catch (e: unknown) {
      toast({ title: "Speichern fehlgeschlagen", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setSavingRefund(false);
    }
  };

  const handleWaiveRefund = async (invoiceId: string, reason: string) => {
    if (!isAdmin) return;
    setSavingWaiver(true);
    try {
      const { data, error } = await supabase.rpc("waive_invoice_refund", {
        p_invoice_id: invoiceId,
        p_reason: reason,
      });
      if (error) throw error;
      const result = data as { refund_waived_at?: string; refund_waived_reason?: string } | null;
      toast({ title: "Verzicht vermerkt", description: "Der Verzicht auf Erstattung wurde endgültig gespeichert." });
      setWaiveRefundTarget(null);
      await fetchInvoices();
      if (showDetail?.id === invoiceId) {
        setShowDetail((prev) =>
          prev
            ? {
                ...prev,
                refund_waived_at: result?.refund_waived_at ?? new Date().toISOString(),
                refund_waived_reason: result?.refund_waived_reason ?? reason,
              }
            : null,
        );
        fetchStatusLog(invoiceId);
      }
    } catch (e: unknown) {
      toast({ title: "Speichern fehlgeschlagen", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setSavingWaiver(false);
    }
  };

  const handleCorrectRefundDate = async (invoiceId: string, newDate: string, reason: string) => {
    if (!isAdmin) return;
    setCorrectingRefund(true);
    try {
      const { data, error } = await supabase.rpc("correct_refund_date", {
        p_invoice_id: invoiceId,
        p_new_date: newDate,
        p_reason: reason,
      });
      if (error) throw error;
      const updatedRefundedAt = (data as any)?.new_refunded_at ?? `${newDate}T00:00:00.000Z`;
      toast({
        title: "Erstattungsdatum berichtigt",
        description: "Das neue Datum und der Grund wurden im Statusverlauf protokolliert.",
      });
      setCorrectRefundTarget(null);
      await fetchInvoices();
      if (showDetail?.id === invoiceId) {
        setShowDetail((prev) => (prev ? { ...prev, refunded_at: updatedRefundedAt } : null));
        fetchStatusLog(invoiceId);
      }
    } catch (e: unknown) {
      toast({ title: "Berichtigung fehlgeschlagen", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setCorrectingRefund(false);
    }
  };

  const handleOpenBackfillPreview = async () => {
    if (!isAdmin) return;
    setShowBackfillDialog(true);
    setBackfillLoading(true);
    setBackfillError(null);
    setBackfillPreview(null);
    try {
      const { data, error } = await supabase.functions.invoke("invoice-storno", {
        body: { action: "backfill_preview" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setBackfillPreview(data as BackfillPreviewData);
    } catch (e: unknown) {
      setBackfillError(formatInvoiceDbError(e));
    } finally {
      setBackfillLoading(false);
    }
  };

  const handleExecuteBackfill = async () => {
    if (!isAdmin) return;
    setBackfillExecuting(true);
    try {
      const { data, error } = await supabase.functions.invoke("invoice-storno", {
        body: { action: "backfill_execute" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({
        title: "Stornobelege erzeugt",
        description: `${data.created_count ?? 0} fehlende Stornobelege wurden angelegt und verarbeitet.`,
      });
      setShowBackfillDialog(false);
      setBackfillPreview(null);
      fetchInvoices();
    } catch (e: unknown) {
      toast({ title: "Ausführung fehlgeschlagen", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setBackfillExecuting(false);
    }
  };

  const stornoByOriginalId = new Map<string, Invoice>();
  const invoiceById = new Map<string, Invoice>();
  for (const inv of invoices) {
    invoiceById.set(inv.id, inv);
    if (inv.cancels_invoice_id) stornoByOriginalId.set(inv.cancels_invoice_id, inv);
  }
  const missingStornoCount = invoices.filter(
    (inv) => inv.status === "storniert" && inv.document_type !== "stornorechnung" && !stornoByOriginalId.has(inv.id),
  ).length;
  // SYNCHRONIZE mit public.invoice_refund_open (Migration 0039)
  const openRefundInvoices = invoices.filter((inv) => isOpenRefundInvoice(inv, paidInvoiceIds));

  const filtered = invoices.filter((inv) =>
    (!statusParam || inv.status === statusParam) &&
    (!search ||
      inv.invoice_number.toLowerCase().includes(search.toLowerCase()) ||
      inv.customer_name.toLowerCase().includes(search.toLowerCase()))
  );


  const filteredUsage = usageCharges.filter((uc) =>
    !usageSearch ||
    uc.hfx_customer_number.toLowerCase().includes(usageSearch.toLowerCase()) ||
    uc.unit_description.toLowerCase().includes(usageSearch.toLowerCase())
  );

  const stats = {
    total: invoices.length,
    offen: invoices.filter((i) => i.status === "entwurf").length,
    versendet: invoices.filter((i) => i.status === "versendet").length,
    bezahlt: invoices.filter((i) => i.status === "bezahlt").length,
    volumen: invoices.filter((i) => i.status !== "storniert").reduce((s, i) => s + Number(i.gross_amount), 0),
  };

  const usageStats = {
    pending: usageCharges.filter((u) => u.status === "pending").length,
    invoiced: usageCharges.filter((u) => u.status === "invoiced").length,
    ungeklaert: usageCharges.filter((u) => u.status === "ungeklaert").length,
    pendingAmount: usageCharges.filter((u) => u.status === "pending").reduce((s, u) => s + Number(u.net_amount), 0),
  };

  // Open the resolve-dialog: load active contracts matching the charge's hfx_customer_number
  const handleOpenResolve = async (charge: UsageCharge) => {
    setResolveCharge(charge);
    setResolveContractId("");
    setResolveLoading(true);
    const { data } = await supabase
      .from("contracts")
      .select("id, customer_name, hfx_customer_number, rechnungs_email, adresse, plz, ort, monthly_price, product_name, status, start_date")
      .eq("hfx_customer_number", charge.hfx_customer_number)
      .eq("status", "aktiv")
      .order("product_name");
    setResolveContracts((data as Contract[]) ?? []);
    setResolveLoading(false);
  };

  // Assign a contract → set contract_id + status → 'pending', then allow normal manual billing
  const handleResolveAssign = async () => {
    if (!isAdmin) return;
    if (!resolveCharge || !resolveContractId) return;
    setResolveSaving(true);
    try {
      const { error } = await supabase
        .from("usage_charges")
        .update({
          contract_id: resolveContractId,
          status: "pending",
          notes: `${resolveCharge.notes ? resolveCharge.notes + " | " : ""}Manuell zugeordnet am ${new Date().toLocaleDateString("de-DE")}`,
        })
        .eq("id", resolveCharge.id);
      if (error) throw error;
      toast({ title: "Zuordnung gespeichert", description: `Eintrag ist jetzt 'Ausstehend' und kann abgerechnet werden.` });
      setResolveCharge(null);
      fetchUsageCharges();
    } catch (e: any) {
      toast({ title: "Fehler", description: e.message, variant: "destructive" });
    } finally {
      setResolveSaving(false);
    }
  };

  const handleManualInvoice = async (charge: UsageCharge) => {
    if (!isAdmin) return;
    setInvoicingChargeId(charge.id);
    try {
      const { data: { user } } = await supabase.auth.getUser();

      // Find the linked contract for address data
      let contractData: Contract | undefined;
      if (charge.contract_id) {
        contractData = contracts.find((c) => c.id === charge.contract_id);
        if (!contractData) {
          const { data } = await supabase
            .from("contracts")
            .select("id, customer_name, hfx_customer_number, rechnungs_email, adresse, plz, ort, monthly_price, product_name, status")
            .eq("id", charge.contract_id)
            .maybeSingle();
          contractData = data as Contract | undefined;
        }
      }

      const net = Number(charge.net_amount);
      const taxRate = 19;
      const taxAmount = Math.round(net * (taxRate / 100) * 100) / 100;
      const grossAmount = net + taxAmount;

      const periodFrom = new Date(charge.period_from).toLocaleDateString("de-DE");
      const periodTo = new Date(charge.period_to).toLocaleDateString("de-DE");

      const { error } = await supabase.rpc("create_manual_invoice", {
        p_customer_name: contractData?.customer_name || `HFX ${charge.hfx_customer_number}`,
        p_positions: [{
          description: `${charge.unit_description} (${periodFrom} – ${periodTo})`,
          quantity: charge.quantity,
          unit_price: Number(charge.unit_price),
        }] as any,
        p_net_amount: net,
        p_tax_rate: taxRate,
        p_tax_amount: taxAmount,
        p_gross_amount: grossAmount,
        p_contract_id: charge.contract_id,
        p_customer_number: charge.hfx_customer_number,
        p_rechnungs_email: contractData?.rechnungs_email || null,
        p_adresse: contractData?.adresse || null,
        p_plz: contractData?.plz || null,
        p_ort: contractData?.ort || null,
        p_notes: `Manuell abgerechnete Nutzungsgebühr für HFX-Nr. ${charge.hfx_customer_number}`,
        p_usage_charge_id: charge.id,
        p_period_start: charge.period_from,
        p_period_end: charge.period_to,
      });

      if (error) throw error;

      toast({ title: "Rechnung erstellt", description: `Nutzungsgebühr für ${charge.hfx_customer_number} wurde abgerechnet.` });
      fetchInvoices();
      fetchUsageCharges();
    } catch (e: any) {
      toast({ title: "Fehler", description: formatInvoiceDbError(e), variant: "destructive" });
    } finally {
      setInvoicingChargeId(null);
    }
  };

  return (
    <MainLayout title="Rechnungen" subtitle="Rechnungen erstellen, versenden und verwalten">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Rechnungen</h1>
            <p className="text-muted-foreground text-sm mt-1">Rechnungen erstellen, versenden und verwalten</p>
          </div>
          <div className="flex items-center gap-3">
            <Select value={pdfDesign} onValueChange={(v) => setPdfDesign(v as "design1" | "design2")}>
              <SelectTrigger className="w-[140px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="design1">Design 1</SelectItem>
                <SelectItem value="design2">Design 2</SelectItem>
              </SelectContent>
            </Select>
            {isAdmin && <Button onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Neue Rechnung
            </Button>}
            {isAdmin && missingStornoCount > 0 && (
              <Button variant="outline" onClick={handleOpenBackfillPreview}>
                <RotateCcw className="h-4 w-4 mr-2" />
                Fehlende Stornobelege erzeugen ({missingStornoCount})
              </Button>
            )}
          </div>
        </div>

        <Tabs defaultValue="rechnungen">
          <TabsList>
            <TabsTrigger value="rechnungen" className="flex items-center gap-2">
              <Receipt className="h-4 w-4" />
              Rechnungen
              {stats.offen > 0 && (
                <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">{stats.offen}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="nutzungsgebuehren" className="flex items-center gap-2">
              <Zap className="h-4 w-4" />
              Nutzungsgebühren
              {usageStats.pending > 0 && (
                <Badge variant="destructive" className="ml-1 h-5 px-1.5 text-xs">{usageStats.pending}</Badge>
              )}
            </TabsTrigger>
            {canReadGaps && (
              <TabsTrigger value="nummernluecken" className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" />
                Nummernlücken
                {numberGaps.length > 0 && (
                  <Badge variant="outline" className="ml-1 h-5 px-1.5 text-xs">{numberGaps.length}</Badge>
                )}
              </TabsTrigger>
            )}
            {canReadGaps && (
              <TabsTrigger value="erstattungen_offen" className="flex items-center gap-2">
                <Banknote className="h-4 w-4" />
                Erstattungen offen
                {openRefundInvoices.length > 0 && (
                  <Badge variant="destructive" className="ml-1 h-5 px-1.5 text-xs">{openRefundInvoices.length}</Badge>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          {/* ── Rechnungen Tab ── */}
          <TabsContent value="rechnungen" className="space-y-4 mt-4">
            {/* Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold">{stats.total}</div>
                  <div className="text-xs text-muted-foreground mt-1">Gesamt</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-warning">{stats.offen}</div>
                  <div className="text-xs text-muted-foreground mt-1">Entwürfe</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-primary">{stats.versendet}</div>
                  <div className="text-xs text-muted-foreground mt-1">Versendet</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-primary">{stats.volumen.toFixed(2)} €</div>
                  <div className="text-xs text-muted-foreground mt-1">Gesamtvolumen (brutto)</div>
                </CardContent>
              </Card>
            </div>

            {/* Table */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Suchen..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                  <Button variant="outline" size="icon" onClick={fetchInvoices}>
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Rechnungsnr.</TableHead>
                      <TableHead>Kunde</TableHead>
                      <TableHead>Datum</TableHead>
                      <TableHead className="text-right">Brutto</TableHead>
                      <TableHead>Zahlung</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Aktionen</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">Laden...</TableCell>
                      </TableRow>
                    ) : filtered.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                          {search ? "Keine Rechnungen gefunden." : "Noch keine Rechnungen vorhanden."}
                        </TableCell>
                      </TableRow>
                    ) : filtered.map((inv) => {
                      const s = STATUS_CONFIG[inv.status] || STATUS_CONFIG.entwurf;
                      const StatusIcon = s.icon;
                      const isStorno = inv.document_type === "stornorechnung";
                      const linkedOriginal = isStorno && inv.cancels_invoice_id ? invoiceById.get(inv.cancels_invoice_id) : undefined;
                      const linkedStorno = !isStorno ? stornoByOriginalId.get(inv.id) : undefined;
                      const isMissingRefundDate = !isStorno && Boolean(inv.refund_reference) && !inv.refunded_at;
                      // SYNCHRONIZE mit public.invoice_refund_open (Migration 0039)
                      const isOpenRefund = isOpenRefundInvoice(inv, paidInvoiceIds) && !inv.refund_reference;
                      return (
                        <TableRow key={inv.id}>
                          <TableCell className="font-mono font-medium">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{inv.invoice_number}</span>
                              {isStorno && <Badge variant="outline" className="text-[10px]">Stornorechnung</Badge>}
                            </div>
                            {linkedOriginal && (
                              <div className="text-xs text-muted-foreground font-sans">zu {linkedOriginal.invoice_number}</div>
                            )}
                            {linkedStorno && (
                              <div className="text-xs text-muted-foreground font-sans">Storno: {linkedStorno.invoice_number}</div>
                            )}
                          </TableCell>
                          <TableCell>
                            <div>{inv.customer_name}</div>
                            {inv.customer_number && <div className="text-xs text-muted-foreground">{inv.customer_number}</div>}
                          </TableCell>
                          <TableCell>{new Date(inv.invoice_date).toLocaleDateString("de-DE")}</TableCell>
                          <TableCell className="text-right font-medium">{Number(inv.gross_amount).toFixed(2)} €</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="gap-1 text-xs">
                              💳 Stripe
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-1 items-start">
                              <Badge variant={s.variant} className="gap-1">
                                <StatusIcon className="h-3 w-3" />
                                {s.label}
                              </Badge>
                              {isOpenRefund && (
                                <Badge variant="destructive" className="text-[10px]">
                                  Erstattung offen, per Überweisung nötig
                                </Badge>
                              )}
                              {!isStorno && inv.refund_waived_at && (
                                <Badge variant="secondary" className="text-[10px]">
                                  Keine Erstattung (Verzicht)
                                </Badge>
                              )}
                              {isMissingRefundDate && (
                                <Badge variant="secondary" className="text-[10px]">
                                  Erstattungsdatum prüfen
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="icon" onClick={() => setShowDetail(inv)} title="Details">
                                <Eye className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" onClick={() => handleDownloadPdf(inv)} title="PDF herunterladen">
                                <Download className="h-4 w-4" />
                              </Button>
                              {isAdmin && inv.status === "entwurf" && inv.rechnungs_email && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handleSendEmail(inv)}
                                  disabled={sendingId === inv.id}
                                  title="Per E-Mail versenden"
                                >
                                  <Send className="h-4 w-4" />
                                </Button>
                              )}
                              {inv.status === "zahlung_fehlgeschlagen" && isAdmin && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1.5"
                                  onClick={() => setRetryTarget(inv)}
                                  disabled={retryingId === inv.id}
                                  title="SEPA-Einzug erneut auslösen"
                                >
                                  <RefreshCw className={`h-3.5 w-3.5 ${retryingId === inv.id ? "animate-spin" : ""}`} />
                                  {retryingId === inv.id ? "Läuft…" : "Einzug wiederholen"}
                                </Button>
                              )}

                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Nutzungsgebühren Tab ── */}
          <TabsContent value="nutzungsgebuehren" className="space-y-4 mt-4">
            {/* Ungeklaert warning banner */}
            {usageStats.ungeklaert > 0 && (
              <div className="flex items-start gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 text-warning mt-0.5 flex-shrink-0" />
                <span>
                  <strong>{usageStats.ungeklaert} ungeklärte{usageStats.ungeklaert > 1 ? "" : "r"} Eintrag{usageStats.ungeklaert > 1 ? "e" : ""}</strong> {usageStats.ungeklaert > 1 ? "benötigen" : "benötigt"} eine manuelle Vertragszuordnung, bevor eine Abrechnung möglich ist.
                </span>
              </div>
            )}

            {/* Usage stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-destructive">{usageStats.pending}</div>
                  <div className="text-xs text-muted-foreground mt-1">Offen (ausstehend)</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-warning">{usageStats.ungeklaert}</div>
                  <div className="text-xs text-muted-foreground mt-1">Ungeklärt</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold text-primary">{usageStats.invoiced}</div>
                  <div className="text-xs text-muted-foreground mt-1">Abgerechnet</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <div className="text-2xl font-bold">{usageStats.pendingAmount.toFixed(2)} €</div>
                  <div className="text-xs text-muted-foreground mt-1">Offener Betrag (netto)</div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="HFX-Nr. oder Beschreibung..."
                      value={usageSearch}
                      onChange={(e) => setUsageSearch(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                  <Button variant="outline" size="icon" onClick={fetchUsageCharges}>
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>HFX-Nr.</TableHead>
                      <TableHead>Beschreibung</TableHead>
                      <TableHead>Periode</TableHead>
                      <TableHead className="text-right">Menge</TableHead>
                      <TableHead className="text-right">Netto</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Aktion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usageLoading ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">Laden...</TableCell>
                      </TableRow>
                    ) : filteredUsage.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                          {usageSearch ? "Keine Einträge gefunden." : "Noch keine Nutzungsgebühren vorhanden."}
                        </TableCell>
                      </TableRow>
                    ) : filteredUsage.map((uc) => (
                      <TableRow
                        key={uc.id}
                        className={uc.status === "ungeklaert" ? "bg-warning/5 border-l-2 border-l-warning" : ""}
                      >
                        <TableCell className="font-mono font-medium">{uc.hfx_customer_number}</TableCell>
                        <TableCell className="max-w-[200px] truncate" title={uc.unit_description}>
                          {uc.unit_description}
                        </TableCell>
                        <TableCell className="text-sm">
                          <div>{new Date(uc.period_from).toLocaleDateString("de-DE")}</div>
                          <div className="text-muted-foreground">– {new Date(uc.period_to).toLocaleDateString("de-DE")}</div>
                        </TableCell>
                        <TableCell className="text-right">{uc.quantity}</TableCell>
                        <TableCell className="text-right font-medium">{Number(uc.net_amount).toFixed(2)} €</TableCell>
                        <TableCell>
                          {uc.status === "pending" ? (
                            <Badge variant="destructive" className="gap-1">
                              <Clock className="h-3 w-3" />
                              Ausstehend
                            </Badge>
                          ) : uc.status === "invoiced" ? (
                            <Badge variant="default" className="gap-1">
                              <CheckCircle2 className="h-3 w-3" />
                              Abgerechnet
                            </Badge>
                          ) : uc.status === "ungeklaert" ? (
                            <Badge variant="outline" className="gap-1 border-warning text-warning bg-warning/10">
                              <AlertTriangle className="h-3 w-3" />
                              Ungeklärt
                            </Badge>
                          ) : (
                            <Badge variant="secondary">{uc.status}</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {uc.status === "pending" ? (
                            isAdmin ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleManualInvoice(uc)}
                                disabled={invoicingChargeId === uc.id}
                                className="gap-1"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                {invoicingChargeId === uc.id ? "Wird erstellt..." : "Manuell abrechnen"}
                              </Button>
                            ) : null
                          ) : uc.status === "ungeklaert" && isAdmin ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenResolve(uc)}
                              className="gap-1 border-warning text-warning hover:bg-warning/10"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              Vertrag zuordnen
                            </Button>
                          ) : uc.invoice_id ? (
                            <Badge variant="outline" className="gap-1 text-xs cursor-default">
                              <Link className="h-3 w-3" />
                              Rechnung verknüpft
                            </Badge>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Nummernlücken Tab (nur lesend, Admin & Fibu) ── */}
          {canReadGaps && (
            <TabsContent value="nummernluecken" className="space-y-4 mt-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">Dokumentierte Nummernlücken</CardTitle>
                      <p className="text-xs text-muted-foreground mt-1">
                        Unveränderbares Prüfprotokoll fehlender Rechnungsnummern (nur lesend).
                      </p>
                    </div>
                    <Button variant="outline" size="icon" onClick={fetchNumberGaps} title="Aktualisieren">
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rechnungsnummer</TableHead>
                        <TableHead>Zeitraum</TableHead>
                        <TableHead>Begründung</TableHead>
                        <TableHead>Erfasst am</TableHead>
                        <TableHead>Erfasst von</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {gapsLoading ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">Laden...</TableCell>
                        </TableRow>
                      ) : numberGaps.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                            Keine Nummernlücken protokolliert.
                          </TableCell>
                        </TableRow>
                      ) : numberGaps.map((gap) => (
                        <TableRow key={gap.id}>
                          <TableCell className="font-mono font-medium">{gap.invoice_number}</TableCell>
                          <TableCell>{gap.period_description}</TableCell>
                          <TableCell>{gap.reason}</TableCell>
                          <TableCell>{new Date(gap.recorded_at).toLocaleString("de-DE")}</TableCell>
                          <TableCell>{gap.recorded_by_label}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {/* ── Erstattungen offen Tab (Admin & Fibu) ── */}
          {canReadGaps && (
            <TabsContent value="erstattungen_offen" className="space-y-4 mt-4">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Erstattungen offen</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Alle stornierten, bezahlten Rechnungen ohne vermerkte Erstattung.
                  </p>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rechnungsnr.</TableHead>
                        <TableHead>Stornobeleg</TableHead>
                        <TableHead>Kunde</TableHead>
                        <TableHead>Datum</TableHead>
                        <TableHead className="text-right">Brutto</TableHead>
                        <TableHead>Hinweis</TableHead>
                        {isAdmin && <TableHead className="text-right">Aktion</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {openRefundInvoices.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={isAdmin ? 7 : 6} className="text-center py-8 text-muted-foreground">
                            Keine offenen Erstattungen vorhanden.
                          </TableCell>
                        </TableRow>
                      ) : openRefundInvoices.map((inv) => {
                        const linkedStorno = stornoByOriginalId.get(inv.id);
                        return (
                          <TableRow key={inv.id}>
                            <TableCell className="font-mono font-medium">{inv.invoice_number}</TableCell>
                            <TableCell className="font-mono text-xs">{linkedStorno?.invoice_number ?? "–"}</TableCell>
                            <TableCell>
                              <div>{inv.customer_name}</div>
                              {inv.customer_number && <div className="text-xs text-muted-foreground">{inv.customer_number}</div>}
                            </TableCell>
                            <TableCell>{new Date(inv.invoice_date).toLocaleDateString("de-DE")}</TableCell>
                            <TableCell className="text-right font-medium">{Number(inv.gross_amount).toFixed(2)} €</TableCell>
                            <TableCell>
                              {inv.refund_reference ? (
                                <Badge variant="secondary" className="text-xs">Erstattungsdatum prüfen</Badge>
                              ) : (
                                <Badge variant="destructive" className="text-xs">Erstattung offen, per Überweisung nötig</Badge>
                              )}
                            </TableCell>
                            {isAdmin && (
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-2 flex-wrap">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setManualRefundTarget(inv)}
                                  >
                                    Erstattung außerhalb von Stripe vermerken
                                  </Button>
                                  {!inv.refund_reference && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setWaiveRefundTarget(inv)}
                                    >
                                      Verzicht vermerken
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>
          )}
        </Tabs>
      </div>

      {/* Create Dialog */}
      <Dialog open={isAdmin && showCreate} onOpenChange={(o) => { setShowCreate(o); if (!o) resetForm(); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Neue Rechnung erstellen</DialogTitle>
          </DialogHeader>
          <div className="space-y-6 py-2">
            {/* Contract selection */}
            <div className="space-y-2">
              <Label>Aus Vertrag übernehmen (optional)</Label>
              <Select value={form.contract_id} onValueChange={handleContractSelect}>
                <SelectTrigger>
                  <SelectValue placeholder="Vertrag auswählen..." />
                </SelectTrigger>
                <SelectContent>
                  {contracts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.customer_name}{c.hfx_customer_number ? ` – ${c.hfx_customer_number}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Customer */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2 col-span-2 md:col-span-1">
                <Label>Kundenname *</Label>
                <Input value={form.customer_name} onChange={(e) => setForm((f) => ({ ...f, customer_name: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Kundennummer</Label>
                <Input value={form.customer_number} onChange={(e) => setForm((f) => ({ ...f, customer_number: e.target.value }))} />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Rechnungs-E-Mail</Label>
                <Input type="email" value={form.rechnungs_email} onChange={(e) => setForm((f) => ({ ...f, rechnungs_email: e.target.value }))} />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Adresse</Label>
                <Input value={form.adresse} onChange={(e) => setForm((f) => ({ ...f, adresse: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>PLZ</Label>
                <Input value={form.plz} onChange={(e) => setForm((f) => ({ ...f, plz: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Ort</Label>
                <Input value={form.ort} onChange={(e) => setForm((f) => ({ ...f, ort: e.target.value }))} />
              </div>
            </div>

            {/* Dates */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Rechnungsdatum *</Label>
                <Input type="date" value={form.invoice_date} readOnly disabled />
                <p className="text-xs text-muted-foreground">Fest auf das heutige Datum gesetzt.</p>
              </div>
              <div className="space-y-2">
                <Label>Fälligkeitsdatum</Label>
                <Input type="date" value={form.due_date} onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value }))} />
              </div>
            </div>

            {/* Positions */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Positionen</Label>
                <Button variant="outline" size="sm" onClick={addPosition}>
                  <Plus className="h-3 w-3 mr-1" /> Position
                </Button>
              </div>
              {positions.map((pos, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 items-end">
                  <div className="col-span-6 space-y-1">
                    {i === 0 && <Label className="text-xs">Beschreibung</Label>}
                    <Input
                      placeholder="Beschreibung"
                      value={pos.description}
                      onChange={(e) => updatePosition(i, "description", e.target.value)}
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    {i === 0 && <Label className="text-xs">Menge</Label>}
                    <Input
                      type="number"
                      min={1}
                      value={pos.quantity}
                      onChange={(e) => updatePosition(i, "quantity", Number(e.target.value))}
                    />
                  </div>
                  <div className="col-span-3 space-y-1">
                    {i === 0 && <Label className="text-xs">Einzelpreis (€)</Label>}
                    <Input
                      type="number"
                      min={0}
                      step={0.01}
                      value={pos.unit_price}
                      onChange={(e) => updatePosition(i, "unit_price", Number(e.target.value))}
                    />
                  </div>
                  <div className="col-span-1">
                    {positions.length > 1 && (
                      <Button variant="ghost" size="icon" onClick={() => removePosition(i)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Tax + Totals */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>MwSt. (%)</Label>
                <Select value={String(form.tax_rate)} onValueChange={(v) => setForm((f) => ({ ...f, tax_rate: Number(v) }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="19">19 %</SelectItem>
                    <SelectItem value="7">7 %</SelectItem>
                    <SelectItem value="0">0 % (steuerfrei)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 text-sm bg-muted rounded-md p-3">
                <div className="flex justify-between"><span>Netto:</span><span>{net_amount.toFixed(2)} €</span></div>
                <div className="flex justify-between text-muted-foreground"><span>MwSt. ({form.tax_rate}%):</span><span>{tax_amount.toFixed(2)} €</span></div>
                <div className="flex justify-between font-bold border-t pt-1 mt-1"><span>Brutto:</span><span>{gross_amount.toFixed(2)} €</span></div>
              </div>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label>Notizen / Zahlungshinweise</Label>
              <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowCreate(false); resetForm(); }}>Abbrechen</Button>
            <Button onClick={handleCreate} disabled={submitting}>
              {submitting ? "Speichern..." : "Rechnung erstellen"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Dialog */}
      {showDetail && (
        <Dialog open={!!showDetail} onOpenChange={(o) => { setShowDetail(o ? showDetail : null); if (!o) setDetailEmail(""); }}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5" />
                Rechnung {showDetail.invoice_number}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              {/* Customer info */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <div><span className="text-muted-foreground">Kunde:</span> <span className="font-medium">{showDetail.customer_name}</span></div>
                {showDetail.customer_number && <div><span className="text-muted-foreground">Nr.:</span> {showDetail.customer_number}</div>}
                <div className="col-span-2 space-y-2">
                  <span className="text-muted-foreground">Rechnungs-E-Mail:</span>
                  {!isAdmin ? <span className="block break-all">{showDetail.rechnungs_email || "–"}</span> : <>
                  {showDetail.rechnungs_email && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setDetailEmail(showDetail.rechnungs_email ?? "")}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                          (detailEmail === "" || detailEmail === showDetail.rechnungs_email)
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-muted text-muted-foreground border-border hover:bg-accent"
                        }`}
                      >
                        {showDetail.rechnungs_email}
                      </button>
                      <span className="text-xs text-muted-foreground">oder alternative Adresse:</span>
                    </div>
                  )}
                  <Input
                    type="email"
                    placeholder={showDetail.rechnungs_email ? "Alternative E-Mail eingeben..." : "E-Mail für Rechnungsversand..."}
                    value={detailEmail === showDetail.rechnungs_email ? "" : detailEmail}
                    onChange={(e) => setDetailEmail(e.target.value)}
                    className="h-8 text-sm"
                  />
                  {(detailEmail && detailEmail !== showDetail.rechnungs_email) && (
                    <p className="text-xs text-destructive">↑ Alternative Adresse wird verwendet</p>
                  )}
                  </>}
                </div>
                <div><span className="text-muted-foreground">Datum:</span> {new Date(showDetail.invoice_date).toLocaleDateString("de-DE")}</div>
                {showDetail.due_date && <div><span className="text-muted-foreground">Fällig:</span> {new Date(showDetail.due_date).toLocaleDateString("de-DE")}</div>}
              </div>

              {/* Positions table */}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Beschreibung</TableHead>
                    <TableHead className="text-right">Menge</TableHead>
                    <TableHead className="text-right">Einzelpreis</TableHead>
                    <TableHead className="text-right">Gesamt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {showDetail.positions.map((p, i) => (
                    <TableRow key={i}>
                      <TableCell>{p.description}</TableCell>
                      <TableCell className="text-right">{p.quantity}</TableCell>
                      <TableCell className="text-right">{Number(p.unit_price).toFixed(2)} €</TableCell>
                      <TableCell className="text-right">{(p.quantity * p.unit_price).toFixed(2)} €</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {/* Totals */}
              <div className="bg-muted rounded-md p-3 text-sm space-y-1">
                <div className="flex justify-between"><span>Netto:</span><span>{Number(showDetail.net_amount).toFixed(2)} €</span></div>
                <div className="flex justify-between text-muted-foreground"><span>MwSt. ({showDetail.tax_rate}%):</span><span>{Number(showDetail.tax_amount).toFixed(2)} €</span></div>
                <div className="flex justify-between font-bold text-base border-t pt-1 mt-1"><span>Brutto:</span><span>{Number(showDetail.gross_amount).toFixed(2)} €</span></div>
              </div>

              {/* Status + einzige manuelle Aktion */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm text-muted-foreground">Status:</span>
                  <Badge variant={STATUS_CONFIG[showDetail.status]?.variant ?? "outline"}>
                    {STATUS_CONFIG[showDetail.status]?.label ?? showDetail.status}
                  </Badge>
                  {showDetail.document_type === "stornorechnung" && (
                    <Badge variant="outline">Stornorechnung</Badge>
                  )}
                  {isOpenRefundInvoice(showDetail, paidInvoiceIds) && (
                    showDetail.refund_reference ? (
                      <Badge variant="secondary">Erstattungsdatum prüfen</Badge>
                    ) : (
                      <Badge variant="destructive">Erstattung offen, per Überweisung nötig</Badge>
                    )
                  )}
                  {showDetail.document_type !== "stornorechnung" && showDetail.refund_waived_at && (
                    <Badge variant="secondary">Keine Erstattung (Verzicht)</Badge>
                  )}
                  {showDetail.document_type !== "stornorechnung" && Boolean(showDetail.refund_reference) && !showDetail.refunded_at && !(showDetail.status === "storniert" && paidInvoiceIds.has(showDetail.id)) && (
                    <Badge variant="secondary">Erstattungsdatum prüfen</Badge>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {isAdmin && canMarkInvoiceAsPaid(showDetail.status) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setMarkPaidTarget(showDetail)}
                      disabled={savingId === showDetail.id}
                      className="gap-1.5"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Als bezahlt markieren
                    </Button>
                  )}
                  {isAdmin && canCancelInvoice(showDetail) && !stornoByOriginalId.has(showDetail.id) && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setCancelTarget(showDetail)}
                      className="gap-1.5"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Stornieren
                    </Button>
                  )}
                  {isAdmin && showDetail.status === "storniert" && showDetail.document_type !== "stornorechnung" && !showDetail.refunded_at && !showDetail.refund_waived_at && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setManualRefundTarget(showDetail)}
                      className="gap-1.5"
                    >
                      <Banknote className="h-4 w-4" />
                      Erstattung außerhalb von Stripe vermerken
                    </Button>
                  )}
                  {isAdmin && isOpenRefundInvoice(showDetail, paidInvoiceIds) && !showDetail.refund_reference && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setWaiveRefundTarget(showDetail)}
                      className="gap-1.5"
                    >
                      Verzicht vermerken
                    </Button>
                  )}
                  {isAdmin && showDetail.document_type !== "stornorechnung" && Boolean(showDetail.refunded_at) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCorrectRefundTarget(showDetail)}
                      className="gap-1.5"
                    >
                      <Calendar className="h-4 w-4" />
                      Erstattungsdatum berichtigen
                    </Button>
                  )}
                </div>
              </div>

              {/* Verknüpfung Original <-> Stornobeleg & Erstattungsinfo */}
              {(() => {
                const linkedOrig = showDetail.cancels_invoice_id ? invoiceById.get(showDetail.cancels_invoice_id) : undefined;
                const linkedStorno = showDetail.document_type !== "stornorechnung" ? stornoByOriginalId.get(showDetail.id) : undefined;
                if (!linkedOrig && !linkedStorno && !showDetail.storno_reason && !showDetail.refunded_at && !showDetail.refund_reference && !showDetail.refund_waived_at) return null;
                return (
                  <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-1.5">
                    {linkedOrig && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">Bezug auf Originalrechnung:</span>
                        <Button variant="link" size="sm" className="h-auto p-0 font-mono" onClick={() => setShowDetail(linkedOrig)}>
                          {linkedOrig.invoice_number} öffnen
                        </Button>
                      </div>
                    )}
                    {linkedStorno && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">Zugehöriger Stornobeleg:</span>
                        <Button variant="link" size="sm" className="h-auto p-0 font-mono" onClick={() => setShowDetail(linkedStorno)}>
                          {linkedStorno.invoice_number} öffnen
                        </Button>
                      </div>
                    )}
                    {showDetail.storno_reason && (
                      <div>
                        <span className="text-muted-foreground">Stornogrund (intern): </span>
                        <span>{showDetail.storno_reason}</span>
                      </div>
                    )}
                    {showDetail.refunded_at && (
                      <div>
                        <span className="text-muted-foreground">Erstattung vermerkt am {new Date(showDetail.refunded_at).toLocaleDateString("de-DE")}: </span>
                        <span>{showDetail.refund_reference || "–"}</span>
                      </div>
                    )}
                    {!showDetail.refunded_at && showDetail.refund_reference && (
                      <div>
                        <span className="text-muted-foreground">Erstattungsdatum prüfen: </span>
                        <span>{showDetail.refund_reference}</span>
                      </div>
                    )}
                    {showDetail.refund_waived_at && (
                      <div>
                        <span className="text-muted-foreground">
                          Keine Erstattung (Verzicht) am {new Date(showDetail.refund_waived_at).toLocaleDateString("de-DE")}:{" "}
                        </span>
                        <span>{showDetail.refund_waived_reason || "–"}</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Statusverlauf aus invoice_status_log */}
              <div className="border-t pt-3 space-y-2">
                <div className="text-sm font-medium">Statusverlauf</div>
                {statusLogLoading ? (
                  <p className="text-xs text-muted-foreground">Statusverlauf wird geladen…</p>
                ) : statusLog.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Noch keine Statusänderungen protokolliert.</p>
                ) : (
                  <div className="space-y-1.5">
                    {statusLog.map((entry) => {
                      const fromLabel = entry.old_status ? (STATUS_CONFIG[entry.old_status]?.label ?? entry.old_status) : "—";
                      const toLabel = STATUS_CONFIG[entry.new_status]?.label ?? entry.new_status;
                      return (
                        <div key={entry.id} className="text-xs flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/40 px-2.5 py-1.5">
                          <div>
                            <span className="font-medium">{fromLabel} → {toLabel}</span>
                            <span className="text-muted-foreground"> · {entry.changed_by_label}</span>
                            {entry.note && <span className="text-muted-foreground"> ({entry.note})</span>}
                          </div>
                          <span className="text-muted-foreground">
                            {new Date(entry.changed_at).toLocaleString("de-DE")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {showDetail.notes && (
                <div className="text-sm text-muted-foreground border-t pt-3">{showDetail.notes}</div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => { setShowDetail(null); setDetailEmail(""); }}>Schließen</Button>
              <Button variant="outline" onClick={() => handleDownloadPdf(showDetail)}>
                <Download className="h-4 w-4 mr-2" />
                PDF herunterladen
              </Button>
              {isAdmin && showDetail.status !== "storniert" && (
                <Button
                  onClick={() => handleSendEmail(showDetail, (detailEmail && detailEmail !== showDetail.rechnungs_email ? detailEmail : undefined) || showDetail.rechnungs_email || undefined)}
                  disabled={sendingId === showDetail.id || !(detailEmail || showDetail.rechnungs_email)}
                >
                  <Send className="h-4 w-4 mr-2" />
                  {sendingId === showDetail.id ? "Wird versendet..." : showDetail.email_sent_at ? "Erneut versenden" : "Per E-Mail versenden"}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Mark as paid confirm */}
      <AlertDialog open={isAdmin && !!markPaidTarget} onOpenChange={(o) => { if (!o) setMarkPaidTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rechnung als bezahlt markieren?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>
                Rechnung <strong>{markPaidTarget?.invoice_number}</strong> ({markPaidTarget?.customer_name},{" "}
                {markPaidTarget ? `${Number(markPaidTarget.gross_amount).toFixed(2)} €` : ""}) wird endgültig auf{" "}
                <strong>Bezahlt</strong> gesetzt.
              </p>
              <p>Der Statuswechsel wird unveränderbar im Statusverlauf protokolliert.</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setMarkPaidTarget(null)}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleMarkAsPaid}>
              Als bezahlt markieren
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Retry payment confirm */}
      <AlertDialog open={isAdmin && !!retryTarget} onOpenChange={() => setRetryTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Einzug wiederholen?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>
                Kunde: <strong>{retryTarget?.customer_name}</strong>
                <br />
                Rechnung: <strong>{retryTarget?.invoice_number}</strong>
                <br />
                Bruttobetrag: <strong>{retryTarget ? `${retryTarget.gross_amount.toFixed(2)} €` : ""}</strong>
              </p>
              <p>
                Es wird sofort eine neue Stripe-Rechnung erzeugt und der Betrag per SEPA-Lastschrift eingezogen. Der Kunde wird nicht automatisch informiert.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setRetryTarget(null)}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleRetryCharge} className="bg-destructive hover:bg-destructive/90">
              Einzug jetzt auslösen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>


      {isAdmin && resolveCharge && (
        <Dialog open={!!resolveCharge} onOpenChange={(o) => { if (!o) { setResolveCharge(null); setResolveContractId(""); } }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-warning" />
                Ungeklärten Eintrag zuordnen
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-5 py-1">

              {/* Charge summary */}
              <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1.5">
                <div className="font-semibold text-warning flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Dieser Eintrag konnte nicht automatisch zugeordnet werden
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-muted-foreground">
                  <div><span className="font-medium text-foreground">HFX-Nr.:</span> {resolveCharge.hfx_customer_number}</div>
                  <div><span className="font-medium text-foreground">Menge:</span> {resolveCharge.quantity} Vorgänge</div>
                  <div><span className="font-medium text-foreground">Periode:</span> {new Date(resolveCharge.period_from).toLocaleDateString("de-DE")} – {new Date(resolveCharge.period_to).toLocaleDateString("de-DE")}</div>
                  <div><span className="font-medium text-foreground">Nettobetrag:</span> {Number(resolveCharge.net_amount).toFixed(2)} €</div>
                </div>
                {resolveCharge.notes && (
                  <div className="pt-1 text-xs text-muted-foreground border-t">{resolveCharge.notes}</div>
                )}
              </div>

              {/* Contract selector */}
              <div className="space-y-2">
                <Label className="font-medium">
                  Aktiven Vertrag auswählen
                  <span className="ml-1 font-normal text-muted-foreground text-xs">(gefiltert nach HFX-Nr. {resolveCharge.hfx_customer_number})</span>
                </Label>
                {resolveLoading ? (
                  <div className="text-sm text-muted-foreground py-2">Lade Verträge…</div>
                ) : resolveContracts.length === 0 ? (
                  <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                    Keine aktiven Verträge für diese HFX-Nummer gefunden. Bitte prüfe den Vertragsstatus.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {resolveContracts.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setResolveContractId(c.id)}
                        className={`w-full text-left rounded-md border p-3 text-sm transition-colors ${
                          resolveContractId === c.id
                            ? "border-primary bg-primary/5 ring-1 ring-primary"
                            : "border-border hover:bg-muted/60"
                        }`}
                      >
                        <div className="font-medium">{c.customer_name}</div>
                        <div className="text-muted-foreground text-xs mt-0.5 flex flex-wrap gap-x-3">
                          <span>{c.product_name}</span>
                          {c.hfx_customer_number && <span className="font-mono">{c.hfx_customer_number}</span>}
                          <span>ab {new Date(c.start_date).toLocaleDateString("de-DE")}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <p className="text-xs text-muted-foreground">
                Nach der Zuordnung wird der Status auf <strong>Ausstehend</strong> gesetzt und der Eintrag kann normal abgerechnet werden.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => { setResolveCharge(null); setResolveContractId(""); }}>
                Abbrechen
              </Button>
              <Button
                onClick={handleResolveAssign}
                disabled={!resolveContractId || resolveSaving || resolveContracts.length === 0}
              >
                <UserCheck className="h-4 w-4 mr-2" />
                {resolveSaving ? "Wird gespeichert…" : "Vertrag zuordnen"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* C2 Dialoge: Stornieren, Manuelle Erstattung, Altfall-Vorschau */}
      <CancelInvoiceDialog
        invoice={isAdmin ? cancelTarget : null}
        submitting={cancelling}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelInvoice}
      />
      <ManualRefundDialog
        invoice={isAdmin ? manualRefundTarget : null}
        submitting={savingRefund}
        onClose={() => setManualRefundTarget(null)}
        onConfirm={handleRecordManualRefund}
      />
      <WaiveRefundDialog
        invoice={isAdmin ? waiveRefundTarget : null}
        submitting={savingWaiver}
        onClose={() => setWaiveRefundTarget(null)}
        onConfirm={handleWaiveRefund}
      />
      <CorrectRefundDateDialog
        invoice={isAdmin ? correctRefundTarget : null}
        submitting={correctingRefund}
        onClose={() => setCorrectRefundTarget(null)}
        onConfirm={handleCorrectRefundDate}
      />
      <BackfillPreviewDialog
        open={isAdmin && showBackfillDialog}
        loading={backfillLoading}
        executing={backfillExecuting}
        preview={backfillPreview}
        error={backfillError}
        onClose={() => setShowBackfillDialog(false)}
        onConfirmExecute={handleExecuteBackfill}
      />
    </MainLayout>
  );
}

