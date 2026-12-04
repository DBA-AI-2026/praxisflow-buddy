import type { Database } from "@/integrations/supabase/types";

export type AppRole = Database["public"]["Enums"]["app_role"];

export interface RoutePermission {
  path: string;
  allowedRoles: AppRole[];
}

// Define which roles can access each route
// NOTE: vertragsabteilung ist technisch vorhanden (DB-Enum, hooks), aber aktuell stillgelegt.
// Für eine spätere Reaktivierung einfach wieder in die jeweiligen allowedRoles aufnehmen.
export const routePermissions: RoutePermission[] = [
  // Base routes
  { path: "/", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },

  // Pipeline (zentraler Arbeitsbereich – ersetzt Interessenten, Kunden-Journey, Kundenstamm)
  { path: "/pipeline", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },

  // Legacy redirects (→ /pipeline) – permissions kept for ProtectedRoute compatibility
  { path: "/praxen", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/praxen-journey", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/interessenten", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/kunden", allowedRoles: ["user", "sales_lead", "regional_lead", "admin"] },

  // tippgeber: kein Zugriff auf Tickets, Lizenzen, Umsätze
  { path: "/tickets", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/lizenzen", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/umsaetze", allowedRoles: ["user", "sales_lead", "regional_lead", "fibu", "admin"] },

  // Reservierungen
  { path: "/reservierungen", allowedRoles: ["user", "sales_partner", "regional_lead", "admin"] },

  // Demo-Tracking
  { path: "/demo-tracking", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },

  // Sales Lead, Regional Lead and Admin routes
  { path: "/kalender", allowedRoles: ["sales_lead", "regional_lead", "admin"] },
  { path: "/export", allowedRoles: ["sales_lead", "admin"] },
  { path: "/integrationen", allowedRoles: ["admin"] },
  { path: "/admin/hubspot-sync", allowedRoles: ["admin"] },

  // Vertrieb routes (Vertragsdetail kontextbezogen, kein Nav-Eintrag)
  { path: "/vertrieb/vertriebler", allowedRoles: ["sales_lead", "regional_lead", "admin"] },
  { path: "/vertrieb/vertraege", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin"] },
  { path: "/vertrieb/provisionen", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "admin", "fibu"] },

  // Meine Vermittlungen – ausschließlich Vertriebspartner (Daten nur über get_my_referred_leads)
  { path: "/meine-vermittlungen", allowedRoles: ["sales_partner"] },

  // Rechnungen - Admin only
  { path: "/rechnungen", allowedRoles: ["admin", "fibu"] },

  // Rechnungsübersicht - nur lesen (Daten nur über get_invoices_readonly)
  { path: "/rechnungsuebersicht", allowedRoles: ["sales_lead", "admin"] },

  // Admin routes - Admin only
  { path: "/admin/access-requests", allowedRoles: ["admin"] },
  { path: "/admin/users", allowedRoles: ["admin"] },
  { path: "/admin/audit-logs", allowedRoles: ["admin"] },
  { path: "/admin/settings", allowedRoles: ["admin"] },
  { path: "/admin/products", allowedRoles: ["admin"] },
  { path: "/admin/agb", allowedRoles: ["admin"] },

  // Tools
  { path: "/tools/pdf-coordinates", allowedRoles: ["admin"] },
  { path: "/tools/email-preview", allowedRoles: ["admin"] },
  { path: "/admin/email-preview", allowedRoles: ["admin"] },
  { path: "/admin/email-settings", allowedRoles: ["admin"] },

  // Sicherheit (2FA) - alle aktiven Rollen inkl. tippgeber
  { path: "/sicherheit", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "tippgeber", "admin", "fibu"] },
  { path: "/mein-konto", allowedRoles: ["user", "sales_partner", "sales_lead", "regional_lead", "tippgeber", "admin", "fibu"] },

  // Tipp-Leads
  { path: "/tipp-leads", allowedRoles: ["tippgeber", "user", "sales_lead", "regional_lead", "admin"] },

  // PLZ-Mapping Verwaltung
  { path: "/admin/plz-mapping", allowedRoles: ["admin", "sales_lead"] },

  // Systemdokumentation
  { path: "/admin/documentation", allowedRoles: ["admin"] },

  // Contract Inspect (Admin-Diagnose-Tool, kein Sidebar-Eintrag)
  { path: "/admin/contract-inspect", allowedRoles: ["admin"] },

  // Buchhaltung
  { path: "/buchhaltung", allowedRoles: ["admin", "fibu"] },

  // Qodia-Verbrauch
  { path: "/qodia-verbrauch", allowedRoles: ["admin", "sales_lead"] },

  // Rollen-Übersicht (nur Admin)
  { path: "/admin/rollen-uebersicht", allowedRoles: ["admin"] },

  // FiBu Reconciliation (Phase 1 Monitoring)
  { path: "/admin/fibu-reconciliation", allowedRoles: ["admin"] },

  // Temporäres Admin-Tool: Test-Leads aufräumen
  { path: "/admin/lead-cleanup", allowedRoles: ["admin"] },

  // Campaign Mint (still stille Vertragsanlage — admin-only)
  { path: "/admin/campaign-mint", allowedRoles: ["admin"] },

  // GOÄ-Kampagne (Mailversand — admin-only)
  { path: "/admin/kampagne", allowedRoles: ["admin"] },

  // Einrichtungs-Mail „Zugang einrichten" (Mailversand — admin-only)
  { path: "/admin/zugang-info", allowedRoles: ["admin"] },



];

export function getRoutePermission(path: string): RoutePermission | undefined {
  return routePermissions.find((route) => route.path === path);
}

export function canAccessRoute(path: string, role: AppRole | null): boolean {
  if (!role) return false;
  
  const permission = getRoutePermission(path);
  
  // If no specific permission is defined, deny access
  if (!permission) return false;
  
  return permission.allowedRoles.includes(role);
}
