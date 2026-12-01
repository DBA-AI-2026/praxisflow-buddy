import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@14.21.0";
import { Resend } from "npm:resend@2.0.0";
import { requireActiveRole } from "../_shared/auth.ts";
import { renderInvoicePdfBase64 } from "../_shared/generateInvoicePdf.ts";
import { buildStornoEmail, type StornoRefundMailMode } from "../_shared/stornoEmail.ts";

function getCorsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
    "Access-Control-Allow-Credentials": "true",
  };
}

function json(status: number, body: Record<string, unknown>, corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface StripePaymentInspection {
  stripeInvoiceId: string;
  stripeStatus: string | null;
  paid: boolean;
  alreadyRefunded: boolean;
  refundable: boolean;
  chargeId: string | null;
  paymentIntentId: string | null;
  refundId: string | null;
  refundedAt: string | null;
  sepaIbanHint: string | null;
  error: string | null;
}

async function resolveStripeRefundDetails(
  stripe: Stripe,
  charge: Stripe.Charge | null,
  chargeId: string | null,
  paymentIntentId: string | null,
): Promise<{ refundId: string | null; refundedAt: string | null }> {
  const pickRefund = (list: Stripe.Refund[] | undefined | null): Stripe.Refund | null => {
    if (!list || list.length === 0) return null;
    return (
      list.find((r) => r.status === "succeeded" && typeof r.created === "number") ??
      list.find((r) => typeof r.created === "number") ??
      list[0] ??
      null
    );
  };

  let matched = pickRefund(charge?.refunds?.data);
  if (!matched?.created && (chargeId || paymentIntentId)) {
    try {
      const listParams: Stripe.RefundListParams = chargeId
        ? { charge: chargeId, limit: 10 }
        : { payment_intent: paymentIntentId!, limit: 10 };
      const listed = await stripe.refunds.list(listParams);
      matched = pickRefund(listed.data) ?? matched;
    } catch (err) {
      console.warn("[invoice-storno] stripe.refunds.list failed:", err instanceof Error ? err.message : String(err));
    }
  }

  const refundId = matched?.id ?? null;
  const refundedAt = typeof matched?.created === "number"
    ? new Date(matched.created * 1000).toISOString()
    : null;
  return { refundId, refundedAt };
}

async function inspectStripeInvoice(
  stripe: Stripe | null,
  stripeInvoiceId: string | null | undefined,
): Promise<StripePaymentInspection | null> {
  if (!stripe || !stripeInvoiceId) return null;
  try {
    const inv = await stripe.invoices.retrieve(stripeInvoiceId, {
      expand: ["charge", "payment_intent.latest_charge", "payment_intent.payment_method"],
    });
    const pi = typeof inv.payment_intent === "object" && inv.payment_intent ? inv.payment_intent : null;
    const chargeFromInv = typeof inv.charge === "object" && inv.charge ? inv.charge : null;
    const chargeFromPi = pi && typeof pi.latest_charge === "object" && pi.latest_charge ? pi.latest_charge : null;
    const charge = chargeFromInv || chargeFromPi;

    const chargeId = charge?.id ?? (typeof inv.charge === "string" ? inv.charge : null);
    const paymentIntentId = pi?.id ?? (typeof inv.payment_intent === "string" ? inv.payment_intent : null);

    const paid = inv.status === "paid" || Boolean(charge?.paid && charge?.status === "succeeded");
    const amountTotal = charge?.amount ?? inv.amount_paid ?? 0;
    const amountRefunded = charge?.amount_refunded ?? 0;
    const alreadyRefunded = Boolean(charge?.refunded) || (amountTotal > 0 && amountRefunded >= amountTotal);

    const { refundId, refundedAt } = alreadyRefunded
      ? await resolveStripeRefundDetails(stripe, charge, chargeId, paymentIntentId)
      : { refundId: null, refundedAt: null };

    const pm = pi && typeof pi.payment_method === "object" && pi.payment_method ? pi.payment_method : null;
    const sepa = (pm as any)?.sepa_debit ?? (charge as any)?.payment_method_details?.sepa_debit ?? null;
    const sepaIbanHint = sepa?.last4
      ? `${sepa.country ?? "DE"}•• •••• •••• •••• ${sepa.last4}${sepa.bank_code ? ` (BLZ ${sepa.bank_code})` : ""}`
      : null;

    return {
      stripeInvoiceId,
      stripeStatus: inv.status ?? null,
      paid,
      alreadyRefunded,
      refundable: paid && !alreadyRefunded && Boolean(chargeId || paymentIntentId),
      chargeId,
      paymentIntentId,
      refundId,
      refundedAt,
      sepaIbanHint,
      error: null,
    };
  } catch (err) {
    return {
      stripeInvoiceId,
      stripeStatus: null,
      paid: false,
      alreadyRefunded: false,
      refundable: false,
      chargeId: null,
      paymentIntentId: null,
      refundId: null,
      refundedAt: null,
      sepaIbanHint: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function notifyAdminsRefundFailed(
  supabaseAdmin: SupabaseClient,
  resend: Resend | null,
  params: {
    invoiceId: string;
    invoiceNumber: string;
    stornoNumber: string;
    customerName: string;
    customerNumber: string | null;
    contractId: string | null;
    grossAmount: number;
    sepaIbanHint: string | null;
    errorMessage: string;
  },
) {
  let contractIban: string | null = null;
  if (params.contractId) {
    const { data: ctr } = await supabaseAdmin
      .from("contracts")
      .select("iban")
      .eq("id", params.contractId)
      .maybeSingle();
    contractIban = ctr?.iban ?? null;
  }
  const ibanInfo = contractIban || params.sepaIbanHint || "nicht hinterlegt";

  await supabaseAdmin.from("fibu_audit_log").insert({
    action: "STORNO_STRIPE_REFUND_FAILED",
    entity_type: "invoice",
    entity_id: params.invoiceId,
    details: {
      invoice_number: params.invoiceNumber,
      storno_number: params.stornoNumber,
      customer_name: params.customerName,
      customer_number: params.customerNumber,
      gross_amount: params.grossAmount,
      iban: ibanInfo,
      error: params.errorMessage,
    },
  });

  if (!resend) return;

  const { data: adminRoles } = await supabaseAdmin
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin")
    .eq("is_active", true);

  const adminIds = (adminRoles ?? []).map((r: { user_id: string }) => r.user_id);
  let recipients: string[] = ["buchhaltung@hfx-honorarfuchs.de"];
  if (adminIds.length > 0) {
    const { data: profs } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .in("user_id", adminIds);
    const emails = (profs ?? [])
      .map((p: { email: string | null }) => p.email)
      .filter((e): e is string => Boolean(e && e.includes("@")));
    recipients = Array.from(new Set([...recipients, ...emails]));
  }

  try {
    await resend.emails.send({
      from: "HFX Sales Portal <noreply@hfx-honorarfuchs.de>",
      reply_to: "info@hfx-honorarfuchs.de",
      to: recipients,
      subject: `Erstattung per Überweisung nötig – ${params.invoiceNumber} (${params.customerName})`,
      html: `
        <h2>Stripe-Erstattung fehlgeschlagen – Überweisung erforderlich</h2>
        <p>Für die stornierte Rechnung <strong>${params.invoiceNumber}</strong> (Stornorechnung ${params.stornoNumber}) konnte die automatische Stripe-Erstattung nicht durchgeführt werden.</p>
        <table style="border-collapse:collapse;">
          <tr><td style="padding:4px 12px 4px 0;"><strong>Kunde:</strong></td><td>${params.customerName}${params.customerNumber ? ` (${params.customerNumber})` : ""}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;"><strong>Bruttobetrag:</strong></td><td>${Math.abs(params.grossAmount).toFixed(2)} €</td></tr>
          <tr><td style="padding:4px 12px 4px 0;"><strong>IBAN / SEPA-Mandat:</strong></td><td>${ibanInfo}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;"><strong>Grund:</strong></td><td>${params.errorMessage}</td></tr>
        </table>
        <p style="margin-top:16px;">Bitte erstatten Sie den Betrag per Überweisung und vermerken Sie die Erstattung anschließend im Portal über <strong>„Erstattung außerhalb von Stripe vermerken“</strong>.</p>
      `,
    });
  } catch (mailErr) {
    console.error("[invoice-storno] Admin alert mail failed:", mailErr);
  }
}

async function sendStornoCustomerEmail(params: {
  resend: Resend;
  supabaseAdmin: SupabaseClient;
  userId: string;
  variant: "A" | "B";
  refundMode: StornoRefundMailMode;
  orig: any;
  storno: any;
}): Promise<{ sent: boolean; warning?: string; error?: string }> {
  const { resend, supabaseAdmin, userId, variant, refundMode, orig, storno } = params;
  if (!storno.rechnungs_email) {
    return { sent: false, error: "Keine Rechnungs-E-Mail hinterlegt." };
  }

  const mail = buildStornoEmail({
    variant,
    refundMode,
    stornoNumber: storno.invoice_number,
    originalNumber: orig.invoice_number,
    originalDate: orig.invoice_date,
    grossAmount: Math.abs(Number(orig.gross_amount)),
  });

  let attachments: Array<{ filename: string; content: string }> = [];
  try {
    const pdfBase64 = await renderInvoicePdfBase64({
      invoice_number: storno.invoice_number,
      customer_name: storno.customer_name,
      customer_number: storno.customer_number,
      adresse: storno.adresse,
      plz: storno.plz,
      ort: storno.ort,
      rechnungs_email: storno.rechnungs_email,
      invoice_date: storno.invoice_date,
      positions: Array.isArray(storno.positions) ? storno.positions : [],
      net_amount: Number(storno.net_amount),
      tax_rate: Number(storno.tax_rate),
      tax_amount: Number(storno.tax_amount),
      gross_amount: Number(storno.gross_amount),
      document_type: "stornorechnung",
      original_invoice_number: orig.invoice_number,
      original_invoice_date: orig.invoice_date,
      original_was_paid: refundMode !== "not_paid",
    });
    attachments = [{ filename: `Stornorechnung-${storno.invoice_number}.pdf`, content: pdfBase64 }];
  } catch (pdfErr) {
    console.error("[invoice-storno] PDF rendering failed:", pdfErr);
  }

  const sendResult = await resend.emails.send({
    from: "HFX Honorarfuchs <noreply@hfx-honorarfuchs.de>",
    reply_to: "info@hfx-honorarfuchs.de",
    to: [storno.rechnungs_email],
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    attachments,
  });

  if ((sendResult as any)?.error) {
    return { sent: false, error: (sendResult as any).error.message || "E-Mail-Versand fehlgeschlagen" };
  }

  const updatePayload: Record<string, unknown> = {
    email_sent_at: new Date().toISOString(),
    email_sent_by: userId,
  };
  if (storno.status === "entwurf") {
    updatePayload.status = "versendet";
  }
  const { error: updErr } = await supabaseAdmin
    .from("invoices")
    .update(updatePayload)
    .eq("id", storno.id);

  if (updErr) {
    console.error("[invoice-storno] Status update after storno mail failed:", updErr.message);
    return { sent: true, warning: "Mail versendet, Status nicht aktualisiert" };
  }
  return { sent: true };
}

async function buildBackfillPreview(supabaseAdmin: SupabaseClient, stripe: Stripe | null) {
  const { data: stornoLinks } = await supabaseAdmin
    .from("invoices")
    .select("cancels_invoice_id")
    .not("cancels_invoice_id", "is", null);

  const alreadyBackedIds = new Set(
    (stornoLinks ?? []).map((r: { cancels_invoice_id: string }) => r.cancels_invoice_id),
  );

  const { data: origs, error } = await supabaseAdmin
    .from("invoices")
    .select("*")
    .eq("status", "storniert")
    .eq("document_type", "rechnung")
    .order("invoice_number", { ascending: true });

  if (error) throw error;

  const candidates = (origs ?? []).filter((inv: any) => !alreadyBackedIds.has(inv.id));
  const items: any[] = [];

  for (const inv of candidates) {
    const isTestcluster = String(inv.customer_number || "").startsWith("HFX-I01070");
    const notesLower = String(inv.notes || "").toLowerCase();
    const hasManualRefundNote = notesLower.includes("manuell erstattet");
    const willSendMail = !isTestcluster && Boolean(inv.email_sent_at && inv.rechnungs_email);
    const stripeInfo = !isTestcluster ? await inspectStripeInvoice(stripe, inv.stripe_invoice_id) : null;

    let willRefund = false;
    let refundAmount = 0;
    let hint = "";
    let mailVariant: StornoRefundMailMode | "none" = "not_paid";

    if (isTestcluster) {
      hint = "Testcluster";
      mailVariant = "none";
    } else if (inv.refunded_at) {
      hint = inv.refund_reference
        ? `Erstattung bereits vermerkt (${inv.refund_reference})`
        : "Erstattung per Überweisung erfolgt";
      mailVariant = "already_refunded";
    } else if (hasManualRefundNote) {
      hint = "Erstattung klären, Notiz: manuell erstattet";
      mailVariant = "already_refunded";
    } else if (stripeInfo?.alreadyRefunded) {
      hint = stripeInfo.refundedAt
        ? `In Stripe bereits erstattet am ${new Date(stripeInfo.refundedAt).toLocaleDateString("de-DE")} (${stripeInfo.refundId ?? "Charge erstattet"}) – wird vermerkt`
        : `In Stripe bereits erstattet (${stripeInfo.refundId ?? "Charge erstattet"}) – Erstattungsdatum prüfen`;
      mailVariant = "already_refunded";
    } else if (stripeInfo?.refundable) {
      willRefund = true;
      refundAmount = Number(inv.gross_amount);
      hint = "Stripe-Erstattung wird ausgelöst";
      mailVariant = "refund_stripe";
    } else if (stripeInfo?.error) {
      hint = `Stripe-Prüfung fehlgeschlagen: ${stripeInfo.error}`;
      mailVariant = "not_paid";
    } else {
      hint = stripeInfo?.stripeStatus
        ? `Kein erfolgreicher Stripe-Einzug (${stripeInfo.stripeStatus})`
        : "Nicht bezahlt / kein Stripe-Einzug";
      mailVariant = "not_paid";
    }

    items.push({
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      customer_name: inv.customer_name,
      customer_number: inv.customer_number,
      billing_period_month: inv.billing_period_month,
      invoice_date: inv.invoice_date,
      gross_amount: Number(inv.gross_amount),
      is_testcluster: isTestcluster,
      will_create_doc: true,
      will_send_mail: willSendMail,
      will_refund: willRefund,
      refund_amount: refundAmount,
      mail_variant: willSendMail ? mailVariant : "none",
      hint,
      stripe_status: stripeInfo?.stripeStatus ?? null,
      stripe_paid: stripeInfo?.paid ?? false,
      stripe_already_refunded: stripeInfo?.alreadyRefunded ?? false,
      refunded_at: inv.refunded_at ?? null,
      refund_reference: inv.refund_reference ?? null,
      _stripe: stripeInfo,
    });
  }

  const totalRefundAmount = items.reduce((sum, x) => sum + Number(x.refund_amount || 0), 0);
  return {
    items,
    total_count: items.length,
    mail_count: items.filter((x) => x.will_send_mail).length,
    refund_count: items.filter((x) => x.will_refund).length,
    total_refund_amount: Math.round(totalRefundAmount * 100) / 100,
  };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const corsHeaders = getCorsHeaders(origin);
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const guard = await requireActiveRole(req, ["admin"], corsHeaders);
    if (guard instanceof Response) return guard;
    const { userId, admin: supabaseAdmin } = guard;

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY_V2") || "";
    const stripe = stripeKey ? new Stripe(stripeKey, { apiVersion: "2023-10-16" }) : null;
    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    const resend = resendKey ? new Resend(resendKey) : null;

    const body = await req.json();
    const action = String(body?.action || "");

    // ── 1. Manuelle Erstattung außerhalb von Stripe vermerken ──
    if (action === "record_manual_refund") {
      const invoiceId = String(body?.invoice_id || "").trim();
      const refundedAtRaw = String(body?.refunded_at || "").trim();
      const refundReference = String(body?.refund_reference || "").trim();

      if (!invoiceId || !refundedAtRaw || !refundReference) {
        return json(400, { error: "Rechnung, Erstattungsdatum und Referenz sind erforderlich." }, corsHeaders);
      }

      const parsedDate = new Date(refundedAtRaw);
      if (Number.isNaN(parsedDate.getTime())) {
        return json(400, { error: "Ungültiges Erstattungsdatum." }, corsHeaders);
      }

      const { error: updErr } = await userClient
        .from("invoices")
        .update({
          refunded_at: parsedDate.toISOString(),
          refund_reference: refundReference,
        } as any)
        .eq("id", invoiceId);

      if (updErr) {
        return json(400, { error: updErr.message }, corsHeaders);
      }
      return json(200, { success: true }, corsHeaders);
    }

    // ── 2. Altfall-Vorschau (nur lesend + Stripe-Live-Check) ──
    if (action === "backfill_preview") {
      const preview = await buildBackfillPreview(supabaseAdmin, stripe);
      const cleanItems = preview.items.map(({ _stripe, ...rest }) => rest);
      return json(200, { ...preview, items: cleanItems }, corsHeaders);
    }

    // ── 3. Einzel-Storno ab jetzt ──
    if (action === "cancel") {
      const invoiceId = String(body?.invoice_id || "").trim();
      const reason = String(body?.reason || "").trim();
      if (!invoiceId || !reason) {
        return json(400, { error: "Rechnungs-ID und Stornogrund sind erforderlich." }, corsHeaders);
      }

      const { data: rpcData, error: rpcErr } = await userClient.rpc("cancel_invoice", {
        p_invoice_id: invoiceId,
        p_reason: reason,
      });
      if (rpcErr) {
        return json(400, { error: rpcErr.message }, corsHeaders);
      }

      const result = rpcData as any;
      const { data: orig } = await supabaseAdmin.from("invoices").select("*").eq("id", invoiceId).single();
      const { data: storno } = await supabaseAdmin
        .from("invoices")
        .select("*")
        .eq("id", result.storno_invoice_id)
        .single();

      let refundStatus: "not_needed" | "stripe_refunded" | "already_refunded" | "manual_required" = "not_needed";
      let refundMode: StornoRefundMailMode = "not_paid";
      let refundError: string | null = null;

      if (!result.is_testcluster && result.original_was_paid && orig) {
        const stripeInfo = await inspectStripeInvoice(stripe, orig.stripe_invoice_id);
        if (orig.refunded_at) {
          refundStatus = "already_refunded";
          refundMode = "already_refunded";
        } else if (stripeInfo?.alreadyRefunded) {
          refundStatus = "already_refunded";
          refundMode = "already_refunded";
          const alreadyRefundUpdate: Record<string, unknown> = {
            refund_reference: `Stripe-Erstattung ${stripeInfo.refundId ?? stripeInfo.chargeId ?? "bestätigt"} (bereits erstattet)`,
          };
          if (stripeInfo.refundedAt) {
            alreadyRefundUpdate.refunded_at = stripeInfo.refundedAt;
          }
          await supabaseAdmin
            .from("invoices")
            .update(alreadyRefundUpdate as any)
            .eq("id", orig.id);
        } else if (stripe && stripeInfo?.refundable) {
          try {
            const refundParams: Stripe.RefundCreateParams = stripeInfo.chargeId
              ? { charge: stripeInfo.chargeId }
              : { payment_intent: stripeInfo.paymentIntentId! };
            const refund = await stripe.refunds.create(refundParams);
            refundStatus = "stripe_refunded";
            refundMode = "refund_stripe";
            const newRefundUpdate: Record<string, unknown> = {
              refund_reference: `Stripe-Erstattung ${refund.id}`,
            };
            if (typeof refund.created === "number") {
              newRefundUpdate.refunded_at = new Date(refund.created * 1000).toISOString();
            }
            await supabaseAdmin
              .from("invoices")
              .update(newRefundUpdate as any)
              .eq("id", orig.id);
          } catch (err) {
            refundStatus = "manual_required";
            refundMode = "refund_manual_transfer";
            refundError = err instanceof Error ? err.message : String(err);
            await notifyAdminsRefundFailed(supabaseAdmin, resend, {
              invoiceId: orig.id,
              invoiceNumber: orig.invoice_number,
              stornoNumber: storno.invoice_number,
              customerName: orig.customer_name,
              customerNumber: orig.customer_number,
              contractId: orig.contract_id,
              grossAmount: Number(orig.gross_amount),
              sepaIbanHint: stripeInfo.sepaIbanHint,
              errorMessage: refundError,
            });
          }
        } else {
          refundStatus = "manual_required";
          refundMode = "refund_manual_transfer";
          refundError = stripeInfo?.error || "Keine erstattbare Stripe-Zahlung gefunden.";
          await notifyAdminsRefundFailed(supabaseAdmin, resend, {
            invoiceId: orig.id,
            invoiceNumber: orig.invoice_number,
            stornoNumber: storno.invoice_number,
            customerName: orig.customer_name,
            customerNumber: orig.customer_number,
            contractId: orig.contract_id,
            grossAmount: Number(orig.gross_amount),
            sepaIbanHint: stripeInfo?.sepaIbanHint ?? null,
            errorMessage: refundError,
          });
        }
      }

      let mailResult: { sent: boolean; warning?: string; error?: string } = { sent: false };
      if (!result.is_testcluster && result.original_was_sent && orig && storno && resend) {
        mailResult = await sendStornoCustomerEmail({
          resend,
          supabaseAdmin,
          userId,
          variant: "A",
          refundMode,
          orig,
          storno,
        });
      }

      return json(
        200,
        {
          success: true,
          ...result,
          refund_status: refundStatus,
          refund_error: refundError,
          mail_sent: mailResult.sent,
          mail_warning: mailResult.warning ?? null,
          mail_error: mailResult.error ?? null,
        },
        corsHeaders,
      );
    }

    // ── 4. Altfall-Ausführung nach Bestätigung ──
    if (action === "backfill_execute") {
      const preview = await buildBackfillPreview(supabaseAdmin, stripe);
      const previewByOrigId = new Map(preview.items.map((item) => [item.invoice_id, item]));

      const { data: rpcData, error: rpcErr } = await userClient.rpc("backfill_storno_documents");
      if (rpcErr) {
        return json(400, { error: rpcErr.message }, corsHeaders);
      }

      const createdItems = ((rpcData as any)?.items ?? []) as any[];
      const results: any[] = [];

      for (const item of createdItems) {
        const prev = previewByOrigId.get(item.original_invoice_id);
        const { data: orig } = await supabaseAdmin
          .from("invoices")
          .select("*")
          .eq("id", item.original_invoice_id)
          .single();
        const { data: storno } = await supabaseAdmin
          .from("invoices")
          .select("*")
          .eq("id", item.storno_invoice_id)
          .single();

        if (!orig || !storno) continue;

        if (item.is_testcluster) {
          results.push({
            original_invoice_number: item.original_invoice_number,
            storno_invoice_number: item.storno_invoice_number,
            is_testcluster: true,
            refund_status: "not_needed",
            mail_sent: false,
          });
          continue;
        }

        const stripeInfo: StripePaymentInspection | null = prev?._stripe ?? null;
        const notesLower = String(orig.notes || "").toLowerCase();
        let refundStatus: "not_needed" | "stripe_refunded" | "already_refunded" | "manual_required" = "not_needed";
        let refundMode: StornoRefundMailMode = "not_paid";
        let refundError: string | null = null;

        if (orig.refunded_at) {
          refundStatus = "already_refunded";
          refundMode = "already_refunded";
        } else if (notesLower.includes("manuell erstattet")) {
          refundStatus = "already_refunded";
          refundMode = "already_refunded";
        } else if (stripeInfo?.alreadyRefunded) {
          refundStatus = "already_refunded";
          refundMode = "already_refunded";
          const alreadyRefundUpdate: Record<string, unknown> = {
            refund_reference: `Stripe-Erstattung ${stripeInfo.refundId ?? stripeInfo.chargeId ?? "bestätigt"} (bereits erstattet)`,
          };
          if (stripeInfo.refundedAt) {
            alreadyRefundUpdate.refunded_at = stripeInfo.refundedAt;
          }
          await supabaseAdmin
            .from("invoices")
            .update(alreadyRefundUpdate as any)
            .eq("id", orig.id);
        } else if (stripe && stripeInfo?.refundable) {
          try {
            const refundParams: Stripe.RefundCreateParams = stripeInfo.chargeId
              ? { charge: stripeInfo.chargeId }
              : { payment_intent: stripeInfo.paymentIntentId! };
            const refund = await stripe.refunds.create(refundParams);
            refundStatus = "stripe_refunded";
            refundMode = "refund_stripe";
            const newRefundUpdate: Record<string, unknown> = {
              refund_reference: `Stripe-Erstattung ${refund.id}`,
            };
            if (typeof refund.created === "number") {
              newRefundUpdate.refunded_at = new Date(refund.created * 1000).toISOString();
            }
            await supabaseAdmin
              .from("invoices")
              .update(newRefundUpdate as any)
              .eq("id", orig.id);
          } catch (err) {
            refundStatus = "manual_required";
            refundMode = "refund_manual_transfer";
            refundError = err instanceof Error ? err.message : String(err);
            await notifyAdminsRefundFailed(supabaseAdmin, resend, {
              invoiceId: orig.id,
              invoiceNumber: orig.invoice_number,
              stornoNumber: storno.invoice_number,
              customerName: orig.customer_name,
              customerNumber: orig.customer_number,
              contractId: orig.contract_id,
              grossAmount: Number(orig.gross_amount),
              sepaIbanHint: stripeInfo.sepaIbanHint,
              errorMessage: refundError,
            });
          }
        }

        let mailResult: { sent: boolean; warning?: string; error?: string } = { sent: false };
        if (item.original_was_sent && resend && storno.rechnungs_email) {
          mailResult = await sendStornoCustomerEmail({
            resend,
            supabaseAdmin,
            userId,
            variant: "B",
            refundMode,
            orig,
            storno,
          });
        }

        results.push({
          original_invoice_number: item.original_invoice_number,
          storno_invoice_number: item.storno_invoice_number,
          is_testcluster: false,
          refund_status: refundStatus,
          refund_error: refundError,
          mail_sent: mailResult.sent,
          mail_warning: mailResult.warning ?? null,
          mail_error: mailResult.error ?? null,
        });
      }

      return json(
        200,
        {
          success: true,
          created_count: createdItems.length,
          items: results,
        },
        corsHeaders,
      );
    }

    return json(400, { error: `Unbekannte Aktion: ${action}` }, corsHeaders);
  } catch (err) {
    console.error("[invoice-storno] Unhandled error:", err);
    return json(500, { error: err instanceof Error ? err.message : String(err) }, corsHeaders);
  }
});