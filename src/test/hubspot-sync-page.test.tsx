import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { canAccessRoute } from "@/config/routePermissions";
import HubspotSync from "@/pages/admin/HubspotSync";

const mockFrom = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

function setupSupabaseReadMocks(opts: {
  lastRunAt: string | null;
  mode?: "testlauf" | "aktiv";
  rows?: Array<Record<string, unknown>>;
}) {
  const settings = {
    id: 1,
    mode: opts.mode ?? "testlauf",
    sync_start_at: null,
    last_run_at: opts.lastRunAt,
    last_run_ok: true,
    last_run_error: null,
  };
  const rows = opts.rows ?? [
    {
      conversion_id: "conv-test-1",
      form_id: "a64c5dab-c1fd-4cb1-bc0c-138710a497bd",
      submitted_at: "2026-12-04T10:00:00.000Z",
      page_url: "https://honorarfuchs.de/goae",
      email: "praxis@example.de",
      praxis_name: "Praxis Test",
      payload: { praxis_name: "Praxis Test", email: "praxis@example.de", mobilnummer: "" },
      status: "vorgemerkt",
      attempts: 0,
      next_attempt_at: null,
      last_attempt_at: null,
      last_http_status: null,
      last_error: null,
      hfx_customer_number: null,
      sent_at: null,
    },
  ];

  mockFrom.mockImplementation((table: string) => {
    if (table === "hubspot_sync_settings") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: settings, error: null }),
          }),
        }),
      };
    }
    return {
      select: (_cols: string, selectOpts?: { head?: boolean }) => {
        if (selectOpts?.head) {
          return {
            eq: (_col: string, status: string) =>
              Promise.resolve({ count: status === "wartet" ? 2 : status === "abgelehnt" ? 1 : 0, error: null }),
          };
        }
        return {
          order: () => ({
            limit: () => Promise.resolve({ data: rows, error: null }),
          }),
        };
      },
    };
  });
}

describe("HubspotSync route permissions", () => {
  it("allows only admin on /admin/hubspot-sync", () => {
    expect(canAccessRoute("/admin/hubspot-sync", "admin")).toBe(true);
    expect(canAccessRoute("/admin/hubspot-sync", "sales_lead")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", "regional_lead")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", "user")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", "sales_partner")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", "fibu")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", "tippgeber")).toBe(false);
    expect(canAccessRoute("/admin/hubspot-sync", null)).toBe(false);
  });
});

describe("HubspotSync page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows stale warning banner when last_run_at is older than 5 minutes", async () => {
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    setupSupabaseReadMocks({ lastRunAt: tenMinAgo });

    render(
      <MemoryRouter>
        <HubspotSync />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Abgleich läuft nicht – letzter Lauf vor 10 Minuten/i)).toBeTruthy();
  });

  it("requires confirmation before activate and send_now, and displays throttled response + reloads", async () => {
    const oneMinAgo = new Date(Date.now() - 60 * 1000).toISOString();
    setupSupabaseReadMocks({ lastRunAt: oneMinAgo });

    const throttleResponse = new Response(
      JSON.stringify({
        ok: false,
        throttled: true,
        error: "Grenze erreicht, nächster Versand möglich ab 04.12.2026, 13:45",
      }),
      { status: 429, headers: { "Content-Type": "application/json" } },
    );
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: new FunctionsHttpError(throttleResponse),
    });

    render(
      <MemoryRouter>
        <HubspotSync />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Praxis Test")).toBeTruthy();
    expect(screen.queryByText(/Abgleich läuft nicht/i)).toBeNull();

    // Aktiv schalten opens confirmation dialog without calling function yet
    fireEvent.click(screen.getByRole("button", { name: /Aktiv schalten/i }));
    expect(
      await screen.findByText(/Ab jetzt werden neue GOÄ-Anfragen automatisch ans Portal übergeben/i),
    ).toBeTruthy();
    expect(mockInvoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Abbrechen/i }));

    // Jetzt senden opens confirmation dialog, then invokes send_now and shows throttle message
    const callsBefore = mockFrom.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /Jetzt senden/i }));
    expect(
      await screen.findByText(/Das legt ein Qodia-Konto an und verschickt Zugangsdaten an diese Adresse/i),
    ).toBeTruthy();
    expect(mockInvoke).not.toHaveBeenCalled();

    const confirmButtons = screen.getAllByRole("button", { name: /Jetzt senden/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(/Grenze erreicht, nächster Versand möglich ab 04\.12\.2026, 13:45/i),
    ).toBeTruthy();
    expect(mockInvoke).toHaveBeenCalledWith("hubspot-goae-sync", {
      body: { action: "send_now", conversion_id: "conv-test-1" },
    });
    await waitFor(() => {
      expect(mockFrom.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });
});