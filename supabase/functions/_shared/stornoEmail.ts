import { renderBrandedEmail } from "./email-templates/baseEmailLayout.ts";

export type StornoMailVariant = "A" | "B";
export type StornoRefundMailMode =
  | "refund_stripe"
  | "refund_manual_transfer"
  | "already_refunded"
  | "not_paid";

export interface StornoEmailInput {
  variant: StornoMailVariant;
  refundMode: StornoRefundMailMode;
  stornoNumber: string;
  originalNumber: string;
  originalDate: string;
  grossAmount: number;
}

export interface StornoEmailResult {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

export function formatGermanDate(dateStr?: string | null): string {
  if (!dateStr) return "–";
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  } catch {
    return dateStr;
  }
}

export function formatEuroAmount(value: number): string {
  return Math.abs(Number(value || 0)).toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function buildRefundParagraph(refundMode: StornoRefundMailMode, grossFormatted: string): string {
  switch (refundMode) {
    case "already_refunded":
      return `Den Betrag von ${grossFormatted} € haben wir Ihnen bereits erstattet.`;
    case "refund_stripe":
      return `Den Betrag von ${grossFormatted} € erstatten wir auf das Konto, von dem er eingezogen wurde. Die Gutschrift erscheint in der Regel innerhalb weniger Werktage.`;
    case "refund_manual_transfer":
      return `Den Betrag von ${grossFormatted} € erstatten wir auf Ihr Konto. Die Gutschrift erscheint in der Regel innerhalb weniger Werktage.`;
    case "not_paid":
    default:
      return "Es wurde kein Betrag eingezogen, für Sie entstehen keine Kosten.";
  }
}

export function buildStornoEmail(input: StornoEmailInput): StornoEmailResult {
  const originalDateFormatted = formatGermanDate(input.originalDate);
  const grossFormatted = formatEuroAmount(input.grossAmount);

  const subject = `Stornorechnung zu Ihrer Rechnung ${input.originalNumber}`;
  const preheader = input.variant === "A"
    ? "Ihre Rechnung wurde aufgehoben. Die Stornorechnung liegt bei."
    : "Formaler Abschluss einer bereits stornierten Rechnung";

  const introParagraph = input.variant === "A"
    ? `anbei erhalten Sie die Stornorechnung ${input.stornoNumber} zu unserer Rechnung ${input.originalNumber} vom ${originalDateFormatted}. Damit ist die Rechnung einschließlich der ausgewiesenen Umsatzsteuer aufgehoben.`
    : `unsere Rechnung ${input.originalNumber} vom ${originalDateFormatted} wurde bereits storniert. Mit der beiliegenden Stornorechnung ${input.stornoNumber} schließen wir den Vorgang auch formal ab. Sie hebt die ursprüngliche Rechnung einschließlich der ausgewiesenen Umsatzsteuer auf.`;

  const refundParagraph = buildRefundParagraph(input.refundMode, grossFormatted);
  const closingNote = "Bitte legen Sie die Stornorechnung zu Ihren Unterlagen. Für Sie ist nichts weiter zu tun.";
  const contactNote = "Bei Fragen erreichen Sie uns unter info@hfx-honorarfuchs.de.";

  const bodyHtml = [
    `<p style="font-size:15px;">Sehr geehrte Damen und Herren,</p>`,
    `<p>${introParagraph}</p>`,
    `<p>${refundParagraph}</p>`,
    `<p>${closingNote}</p>`,
    `<p>${contactNote}</p>`,
    `<p style="margin-top:20px;">Freundliche Grüße<br/><strong>Ihr Team von HFX Honorarfuchs</strong></p>`,
  ].join("\n");

  const bodyText = [
    "Sehr geehrte Damen und Herren,",
    "",
    introParagraph,
    "",
    refundParagraph,
    "",
    closingNote,
    "",
    contactNote,
    "",
    "Freundliche Grüße",
    "Ihr Team von HFX Honorarfuchs",
  ].join("\n");

  const { html, text } = renderBrandedEmail({
    subheadline: "Stornorechnung",
    preheader,
    bodyHtml,
    bodyText,
  });

  return { subject, preheader, html, text };
}