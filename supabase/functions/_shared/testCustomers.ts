/**
 * Gemeinsame Testkunden-Erkennung für Frontend und Edge Functions.
 *
 * SYNCHRONIZE mit SQL-Funktion public.is_test_customer(text)
 * (drizzle/migrations/0039_test_customer_helper_and_refund_waiver.sql):
 * - Groß-/Kleinschreibung egal, führende/nachgestellte Leerzeichen entfernt, NULL/leer -> false
 * - true für:
 *   · Präfix 'HFX-I01070'
 *   · Präfix 'TEST-HARNESS'
 *   · 'HFX-001114' exakt oder mit Bindestrich-Anhang ('HFX-001114-...')
 *   · 'HFX-I01123' exakt oder mit Bindestrich-Anhang ('HFX-I01123-...')
 */
export function isTestCustomer(customerNumber?: string | null): boolean {
  if (!customerNumber) return false;
  const normalized = customerNumber.trim().toUpperCase();
  if (!normalized) return false;
  return (
    normalized.startsWith("HFX-I01070") ||
    normalized.startsWith("TEST-HARNESS") ||
    normalized === "HFX-001114" ||
    normalized.startsWith("HFX-001114-") ||
    normalized === "HFX-I01123" ||
    normalized.startsWith("HFX-I01123-")
  );
}