import React from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { canAccessRoute, routePermissions } from "@/config/routePermissions";
import { getLoginRoute, requiresMfa, ROLE_PRIORITY, type AppRole } from "@/lib/roles";

const mocks = vi.hoisted(() => ({
  role: { isAdmin: false, isFibu: true, isSalesLead: false, isSalesPartner: false, isTippgeber: false, isRegionalLead: false, isUser: false },
  invoke: vi.fn(), from: vi.fn(), audit: vi.fn(), query: vi.fn(), write: vi.fn(),
  existing: null as null | { id: string; is_active: boolean }, readError: null as null | { message: string },
}));
vi.mock("@/hooks/useUserRole", () => ({ useUserRole: () => mocks.role }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "test-user" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/useAuditLog", () => ({ logAuditEvent: mocks.audit }));
vi.mock("@/components/layout/MainLayout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {
  from: mocks.from, functions: { invoke: mocks.invoke },
  auth: { getSession: async () => ({ data: { session: { user: { id: "test-user" } } } }) },
} }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: string[]; enabled?: boolean }) => {
    mocks.query(options);
    const key = options.queryKey[0];
    const event = { id: "event", status: "draft", export_status: "open", event_type: "invoice_created", occurred_at: "2026-12-01T08:00:00Z", amount_gross: 119 };
    const approved = { ...event, id: "approved", status: "approved" };
    const productCommissions = [
      { id: "c-goae", product_name: "HFX GOÄ", commission_type: "festbetrag", commission_value: 100, description: null, is_active: true, created_at: "2026-01-01", updated_at: "2026-01-01" },
      { id: "c-ebm", product_name: "HFX EBM", commission_type: "festbetrag", commission_value: 100, description: null, is_active: false, created_at: "2026-01-01", updated_at: "2026-01-01" },
    ];
    const completeness = {
      invoices_without_revenue_event: 0,
      paid_invoices_without_payment_event: 0,
      storno_without_original: 0,
      missing_revenue_invoice_numbers: [],
      missing_payment_invoice_numbers: [],
      missing_original_storno_numbers: [],
      checked_at: "2026-12-02T08:30:00Z",
    };
    const data =
      key === "fibu-events"
        ? [event, approved]
        : key === "product-commissions"
          ? productCommissions
          : key === "fibu-completeness"
            ? completeness
            : key === "fibu-revenue-events"
              ? { events: [approved], invoiceLookup: {} }
              : key === "fibu-export-settings"
                ? { recipient_email: "peters@carecapital.de", locking_enabled: false }
                : [];
    return { data, isLoading: false, refetch: vi.fn() };
  },
  useMutation: (options: unknown) => ({ mutate: vi.fn(), isPending: false, options }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
import { grantUserRole, getPreviouslyAuthorizedUsers } from "@/lib/adminRoleActions";
import { useLexwareIntegration } from "@/hooks/useLexwareIntegration";
import Buchhaltung from "@/pages/Buchhaltung";
import Rechnungen from "@/pages/Rechnungen";
import Provisionen from "@/pages/vertrieb/Provisionen";

const invoice = { id: "invoice", invoice_number: "TEST-1", customer_name: "Testpraxis", invoice_date: "2026-12-01", status: "entwurf", positions: [], gross_amount: 119, net_amount: 100, tax_rate: 19, tax_amount: 19, rechnungs_email: "test@example.invalid", created_at: "2026-12-01T08:00:00Z" };
const usage = { id: "usage", hfx_customer_number: "HFX-TEST", unit_description: "Testverbrauch", period_from: "2026-11-01", period_to: "2026-11-30", quantity: 1, net_amount: 100, status: "ungeklaert" };
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks.role, { isAdmin: false, isFibu: true, isSalesLead: false, isSalesPartner: false, isTippgeber: false, isRegionalLead: false, isUser: false });
  mocks.existing = null; mocks.readError = null;
  mocks.invoke.mockResolvedValue({ data: {}, error: null });
  mocks.from.mockImplementation((table: string) => {
    const data = table === "invoices" ? [invoice] : table === "usage_charges" ? [usage] : [];
    const q: Record<string, unknown> = {};
    for (const op of ["select", "eq", "order", "limit", "gte", "lte"]) q[op] = vi.fn(() => q);
    q.update = vi.fn((value) => { mocks.write("update", value); return q; });
    q.insert = vi.fn((value) => { mocks.write("insert", value); return q; });
    q.maybeSingle = async () => ({ data: mocks.existing, error: mocks.readError });
    q.then = (resolve: (value: unknown) => void) => resolve({ data, error: null });
    return q;
  });
});
afterEach(cleanup);
const open = (page: React.ReactNode) => render(<MemoryRouter>{page}</MemoryRouter>);
// Radix tabs activate on pointer/mouse down rather than click.
const tab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });

describe("fibu permissions", () => {
  it("allows exactly the six approved routes including /umsaetze, never /export or admin", () => {
    expect(routePermissions.filter((r) => canAccessRoute(r.path, "fibu")).map((r) => r.path).sort())
      .toEqual(["/buchhaltung", "/rechnungen", "/umsaetze", "/vertrieb/provisionen", "/sicherheit", "/mein-konto"].sort());
    expect(canAccessRoute("/export", "fibu")).toBe(false);
    expect(canAccessRoute("/admin/users", "fibu")).toBe(false);
  });
  it("sends fibu to accounting without changing admin or tipster login", () => {
    expect(getLoginRoute(["fibu"])).toBe("/buchhaltung");
    expect(getLoginRoute(["admin", "fibu"])).toBe("/");
    expect(getLoginRoute(["tippgeber"])).toBe("/tipp-leads");
  });
  it("requires MFA for fibu, admin and sales lead, including multi-role accounts", () => {
    expect(requiresMfa(["fibu"])).toBe(true);
    expect(requiresMfa(["user", "fibu"])).toBe(true);
    expect(requiresMfa(["admin"])).toBe(true);
    expect(requiresMfa(["sales_lead"])).toBe(true);
    expect(requiresMfa(["sales_partner"])).toBe(false);
  });
  it.each(ROLE_PRIORITY.filter((r) => r !== "admin"))("hides accounting write actions for non-admin %s", (role: AppRole) => {
    Object.assign(mocks.role, { isFibu: role === "fibu", isSalesLead: role === "sales_lead" });
    open(<Buchhaltung />);
    expect(screen.queryByRole("button", { name: "Abrechnung auslösen" })).toBeNull();
    tab(/^Kosten/);
    expect(screen.queryByRole("button", { name: "CSV-Import" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Kostenposten" })).toBeNull();
    tab(/Geschäftsvorfälle/);
    expect(screen.queryByRole("button", { name: "Freigeben" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sperren" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Korrektur erstellen" })).toBeNull();
    expect(screen.queryByRole("button", { name: /exportieren/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Jetzt an Fibu senden" })).toBeNull();
    expect(screen.queryByTestId("fibu-mail-export-section")).toBeNull();
  });
  it("preserves all three accounting direct CSV exports for fibu", () => {
    open(<Buchhaltung />);
    expect(screen.getByRole("button", { name: "CSV Erlöse" })).toBeVisible();
    expect(screen.getByTestId("fibu-revenue-reconciliation")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Alt: manuelle Umsätze" })).toBeNull();
    tab(/^Provisionen/);
    expect(screen.getByRole("button", { name: "CSV Direktexport (Legacy)" })).toBeVisible();
    tab(/^Kosten/);
    expect(screen.getByRole("button", { name: "CSV Direktexport (Legacy)" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Integrationen" })).toBeNull();
  });
  it("preserves accounting write controls for real admins", () => {
    Object.assign(mocks.role, { isAdmin: true, isFibu: false });
    open(<Buchhaltung />);
    expect(screen.getByRole("button", { name: "Abrechnung auslösen" })).toBeVisible();
    tab(/^Kosten/);
    expect(screen.getByRole("button", { name: "CSV-Import" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Kostenposten" })).toBeVisible();
    tab(/Geschäftsvorfälle/);
    expect(screen.getByRole("button", { name: "Freigeben" })).toBeVisible();
    expect(screen.getByRole("button", { name: /exportieren/ })).toBeVisible();
    expect(screen.getByTestId("fibu-mail-export-section")).toBeVisible();
    expect(screen.getByRole("button", { name: "Jetzt an Fibu senden" })).toBeVisible();
    expect(screen.getByTestId("fibu-completeness-section")).toBeVisible();
    expect(screen.getByText("Rechnungen ohne Erlös-Vorfall")).toBeVisible();
    expect(screen.getByText("Bezahlte Rechnungen ohne Zahlungsvorfall")).toBeVisible();
    expect(screen.getByText("Storno-Gegenbuchungen ohne Original")).toBeVisible();
  });
  it("shows completeness section for fibu and hides it (disabling query) for sales_lead", () => {
    Object.assign(mocks.role, { isAdmin: false, isFibu: true, isSalesLead: false });
    open(<Buchhaltung />);
    tab(/Geschäftsvorfälle/);
    expect(screen.getByTestId("fibu-completeness-section")).toBeVisible();
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["fibu-completeness"], enabled: true }));

    cleanup();
    mocks.query.mockClear();
    Object.assign(mocks.role, { isAdmin: false, isFibu: false, isSalesLead: true });
    open(<Buchhaltung />);
    tab(/Geschäftsvorfälle/);
    expect(screen.queryByTestId("fibu-completeness-section")).toBeNull();
    expect(mocks.query).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["fibu-completeness"], enabled: false }));
  });
  it("does not fetch Lexware settings for fibu", async () => {
    renderHook(() => useLexwareIntegration());
    await waitFor(() => expect(mocks.invoke).not.toHaveBeenCalled());
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("fetches Lexware settings for admins", async () => {
    mocks.role.isAdmin = true;
    renderHook(() => useLexwareIntegration());
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("lexware-integration", { body: { action: "get-settings" } }));
  });
  it.each(ROLE_PRIORITY.filter((r) => r !== "admin"))("hides invoice write actions for non-admin %s", async (role: AppRole) => {
    mocks.role.isFibu = role === "fibu";
    open(<Rechnungen />);
    await screen.findByText("TEST-1");
    expect(screen.queryByRole("button", { name: "Neue Rechnung" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Per E-Mail versenden" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Löschen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByRole("button", { name: "PDF herunterladen" })).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Per E-Mail versenden" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    tab(/Nutzungsgebühren/);
    await screen.findByText("Testverbrauch");
    expect(screen.queryByRole("button", { name: "Vertrag zuordnen" })).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("disables and hides every incomplete commission section for fibu", () => {
    open(<Provisionen />);
    expect(screen.getByRole("tab", { name: /Provisionsauszahlungen/ })).toBeVisible();
    expect(screen.getByRole("tab", { name: /Provisionssätze/ })).toBeVisible();
    for (const name of [/Vorschau/, /Bestandskunden/, /Meilensteine/, /Regelwerk/])
      expect(screen.queryByRole("tab", { name })).toBeNull();
    for (const key of ["commission-preview-signups", "commission-forecast", "tippgeber-milestones"]) {
      const options = mocks.query.mock.calls.map(([o]) => o).find((o) => o.queryKey[0] === key);
      expect(options?.enabled).toBe(false);
    }
  });
  it.each([
    { label: "sales_lead", flags: { isSalesLead: true, isFibu: false } },
    { label: "regional_lead", flags: { isRegionalLead: true, isFibu: false } },
    { label: "user", flags: { isUser: true, isFibu: false } },
    { label: "tippgeber", flags: { isTippgeber: true, isFibu: false } },
    { label: "admin", flags: { isAdmin: true, isFibu: false } },
  ])("shows HFX GOÄ Regelwerk tab for $label", ({ flags }) => {
    Object.assign(mocks.role, flags);
    open(<Provisionen />);
    expect(screen.getByRole("tab", { name: "HFX GOÄ Regelwerk" })).toBeVisible();
  });
  it.each([
    { label: "sales_lead", flags: { isSalesLead: true, isFibu: false } },
    { label: "regional_lead", flags: { isRegionalLead: true, isFibu: false } },
    { label: "user", flags: { isUser: true, isFibu: false } },
    { label: "fibu", flags: { isFibu: true } },
  ])("hides HFX GOÄ row in Provisionssätze and shows hint for $label", ({ flags }) => {
    Object.assign(mocks.role, flags);
    open(<Provisionen />);
    tab(/Provisionssätze \(1\)/);
    expect(screen.queryByText("HFX GOÄ")).toBeNull();
    expect(screen.getByText("HFX EBM")).toBeVisible();
    expect(screen.getByText("HFX GOÄ: siehe Reiter HFX GOÄ Regelwerk")).toBeVisible();
  });
  it("keeps HFX GOÄ row visible in Provisionssätze for admin without hint", () => {
    Object.assign(mocks.role, { isAdmin: true, isFibu: false });
    open(<Provisionen />);
    tab(/Provisionssätze \(2\)/);
    expect(screen.getByText("HFX GOÄ")).toBeVisible();
    expect(screen.getByText("HFX EBM")).toBeVisible();
    expect(screen.queryByText("HFX GOÄ: siehe Reiter HFX GOÄ Regelwerk")).toBeNull();
  });
});

describe("role restoration and roleless accounts", () => {
  it("reactivates an existing inactive row instead of inserting and logs ROLE_GRANT", async () => {
    mocks.existing = { id: "original-role", is_active: false };
    await grantUserRole("former-admin", "admin");
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith("update", { is_active: true });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ROLE_GRANT", success: true }));
    const query = mocks.from.mock.results[1].value;
    expect(query.eq).toHaveBeenCalledWith("id", "original-role");
  });
  it("inserts a truly new fibu role and logs ROLE_GRANT", async () => {
    await grantUserRole("former-admin", "fibu");
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith("insert", { user_id: "former-admin", role: "fibu", is_active: true });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ROLE_GRANT", success: true }));
  });
  it("does not insert when the existing-row read fails", async () => {
    mocks.readError = { message: "denied" };
    await expect(grantUserRole("former-admin", "fibu")).rejects.toEqual({ message: "denied" });
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ROLE_GRANT", success: false }));
  });
  it("includes only former authorized accounts without any active role", () => {
    const profiles = ["former", "active", "never"].map((user_id) => ({ user_id, full_name: user_id, email: `${user_id}@example.invalid`, last_seen_at: "2026-12-01T10:52:00Z" }));
    const rows = [
      { user_id: "former", role: "admin" as const, is_active: false, created_at: "2026-03-01" },
      { user_id: "active", role: "admin" as const, is_active: false, created_at: "2026-03-01" },
      { user_id: "active", role: "fibu" as const, is_active: true, created_at: "2026-12-01" },
    ];
    const users = getPreviouslyAuthorizedUsers(rows, profiles);
    expect(users.map((u) => u.user_id)).toEqual(["former"]);
    expect(users[0]?.previousRoles).toEqual(["admin"]);
    expect(users[0]?.last_seen_at).toBe("2026-12-01T10:52:00Z");
  });
});
