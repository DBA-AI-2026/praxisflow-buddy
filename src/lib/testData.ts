import { isTestCustomer } from "../../supabase/functions/_shared/testCustomers";

/**
 * Client-Einstieg für Testdaten-Erkennung (Name/Signatur beibehalten für PraxenJourney etc.).
 * SYNCHRONIZE: nutzt supabase/functions/_shared/testCustomers.ts <-> public.is_test_customer(text).
 */
export function isTestHfx(hfx: string | null | undefined): boolean {
  return isTestCustomer(hfx);
}
