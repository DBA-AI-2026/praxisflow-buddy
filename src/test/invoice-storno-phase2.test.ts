import { describe, expect, it } from "vitest";
import { buildStornoEmail } from "../../supabase/functions/_shared/stornoEmail";
import { canCancelInvoice } from "@/lib/invoiceErrors";
import { generateInvoicePdfV2 } from "@/lib/generateInvoicePdfV2";

describe("Auftrag C2 Phase 2 – Storno-Mails, Regeln & PDF", () => {
  it("erzeugt Text A (Storno ab jetzt) mit korrekter Anrede, Preheader, Varianten und ohne Qodia", () => {
    const paidStripe = buildStornoEmail({
      variant: "A",
      refundMode: "refund_stripe",
      stornoNumber: "RE-2026-0096",
      originalNumber: "RE-2026-0095",
      originalDate: "2026-11-01",
      grossAmount: 119,
    });
    expect(paidStripe.subject).toBe("Stornorechnung zu Ihrer Rechnung RE-2026-0095");
    expect(paidStripe.preheader).toBe("Ihre Rechnung wurde aufgehoben. Die Stornorechnung liegt bei.");
    expect(paidStripe.text).toContain("Sehr geehrte Damen und Herren,");
    expect(paidStripe.text).toContain("Stornorechnung RE-2026-0096 zu unserer Rechnung RE-2026-0095 vom 01.11.2026");
    expect(paidStripe.text).toContain("Den Betrag von 119,00 € erstatten wir auf das Konto, von dem er eingezogen wurde.");
    expect(paidStripe.html.toLowerCase()).not.toContain("qodia");

    const fallback = buildStornoEmail({
      variant: "A",
      refundMode: "refund_manual_transfer",
      stornoNumber: "RE-2026-0096",
      originalNumber: "RE-2026-0095",
      originalDate: "2026-11-01",
      grossAmount: 119,
    });
    expect(fallback.text).toContain("Den Betrag von 119,00 € erstatten wir auf Ihr Konto.");
    expect(fallback.text).not.toContain("von dem er eingezogen wurde");

    const unpaid = buildStornoEmail({
      variant: "A",
      refundMode: "not_paid",
      stornoNumber: "RE-2026-0096",
      originalNumber: "RE-2026-0095",
      originalDate: "2026-11-01",
      grossAmount: 119,
    });
    expect(unpaid.text).toContain("Es wurde kein Betrag eingezogen, für Sie entstehen keine Kosten.");
  });

  it("erzeugt Text B (Altfall) für bereits erstattet (z. B. RE-2026-0042), Erstattung jetzt und nicht bezahlt", () => {
    const alreadyRefunded = buildStornoEmail({
      variant: "B",
      refundMode: "already_refunded",
      stornoNumber: "RE-2026-0102",
      originalNumber: "RE-2026-0042",
      originalDate: "2026-08-04",
      grossAmount: 1130.98,
    });
    expect(alreadyRefunded.subject).toBe("Stornorechnung zu Ihrer Rechnung RE-2026-0042");
    expect(alreadyRefunded.preheader).toBe("Formaler Abschluss einer bereits stornierten Rechnung");
    expect(alreadyRefunded.text).toContain("Sehr geehrte Damen und Herren,");
    expect(alreadyRefunded.text).toContain("Den Betrag von 1.130,98 € haben wir Ihnen bereits erstattet.");
    expect(alreadyRefunded.html.toLowerCase()).not.toContain("qodia");
  });

  it("prüft canCancelInvoice korrekt nach Belegtyp und Status", () => {
    expect(canCancelInvoice({ status: "bezahlt", document_type: "rechnung" })).toBe(true);
    expect(canCancelInvoice({ status: "versendet", document_type: "rechnung" })).toBe(true);
    expect(canCancelInvoice({ status: "zahlung_fehlgeschlagen", document_type: "rechnung" })).toBe(true);
    expect(canCancelInvoice({ status: "ohne_versand", document_type: "rechnung" })).toBe(true);
    expect(canCancelInvoice({ status: "entwurf", document_type: "rechnung" })).toBe(false);
    expect(canCancelInvoice({ status: "storniert", document_type: "rechnung" })).toBe(false);
    expect(canCancelInvoice({ status: "versendet", document_type: "stornorechnung" })).toBe(false);
  });

  it("erzeugt ein valides Stornorechnungs-PDF im Storno-Modus", async () => {
    const bytes = await generateInvoicePdfV2({
      invoice_number: "RE-2026-0096",
      customer_name: "Praxis Muster",
      customer_number: "HFX-I90002",
      invoice_date: "2026-12-01",
      positions: [{ description: "GOÄ Nutzung", quantity: 10, unit_price: -10 }],
      net_amount: -100,
      tax_rate: 19,
      tax_amount: -19,
      gross_amount: -119,
      document_type: "stornorechnung",
      original_invoice_number: "RE-2026-0095",
      original_invoice_date: "2026-11-01",
      original_was_paid: true,
    });
    expect(bytes.byteLength).toBeGreaterThan(500);
  });
});