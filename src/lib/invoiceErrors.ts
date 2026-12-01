const KNOWN_GERMAN_PATTERNS = [
  "ist unveränderbar",
  "sind unveränderbar",
  "Unzulässiger Rechnungs-Statuswechsel",
  "Externe Rechnungsnummern werden nicht akzeptiert",
  "Rechnungen sind revisionssicher und dürfen nicht gelöscht werden",
  "Rechnungs-Statusprotokoll",
  "Stornogrund ist erforderlich",
  "Stornobeleg",
  "Erstattungsdatum",
  "Erstattungsreferenz",
  "Nur Administratoren",
  "existiert bereits ein Stornobeleg",
];

export function isForbiddenTestCustomerNumber(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.trim().toUpperCase().includes("TEST-HARNESS");
}

export function canMarkInvoiceAsPaid(status: string): boolean {
  return status === "versendet" || status === "zahlung_fehlgeschlagen";
}

export function canCancelInvoice(invoice: {
  status: string;
  document_type?: string | null;
}): boolean {
  if (invoice.document_type === "stornorechnung") return false;
  return ["versendet", "bezahlt", "zahlung_fehlgeschlagen", "ohne_versand"].includes(invoice.status);
}

export function formatInvoiceDbError(error: unknown): string {
  const errObj = (error && typeof error === "object" ? error : {}) as {
    message?: string;
    code?: string;
    details?: string;
  };
  const raw = typeof error === "string" ? error : (errObj.message ?? "");
  const code = errObj.code ?? "";

  if (raw && KNOWN_GERMAN_PATTERNS.some((p) => raw.includes(p))) {
    return raw;
  }

  const lower = raw.toLowerCase();
  if (code === "23505" || lower.includes("duplicate key") || lower.includes("unique constraint")) {
    return "Für diesen Vertrag und Abrechnungszeitraum existiert bereits eine Rechnung.";
  }
  if (code === "42501" || lower.includes("permission denied") || lower.includes("row-level security")) {
    return "Keine Berechtigung für diese Aktion auf Rechnungen.";
  }
  if (code === "23001" || lower.includes("restrict_violation")) {
    return "Diese Aktion ist für revisionssichere Rechnungen nicht zulässig.";
  }
  if (code === "23514" || lower.includes("check constraint") || lower.includes("check_violation")) {
    return "Die Eingabe oder der Statuswechsel ist nicht zulässig.";
  }
  if (code === "23503" || lower.includes("foreign key")) {
    return "Die zugehörige Verknüpfung (z. B. Vertrag) wurde nicht gefunden.";
  }
  if (code === "22P02" || lower.includes("invalid input syntax")) {
    return "Bitte prüfen Sie die eingegebenen Werte auf ein gültiges Format.";
  }

  return "Die Datenbank hat die Aktion abgelehnt. Bitte prüfen Sie Ihre Eingaben oder versuchen Sie es erneut.";
}