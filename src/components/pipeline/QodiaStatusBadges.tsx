/**
 * Compact badge set for the generic provider-status model.
 * Used in the Pipeline (Abschlussphase + Kunden tabs) for Qodia today,
 * but designed to render any provider status row.
 */
import { format, differenceInDays } from "date-fns";
import { de } from "date-fns/locale";
import { AlertTriangle, CheckCircle2, Clock, FileText, XCircle } from "lucide-react";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";

export interface ProviderStatusRow {
  provider: string;
  sync_status: "not_started" | "transferred" | "error" | "unknown";
  registration_status: "not_registered" | "invited" | "registered" | "active";
  usage_status: "no_usage" | "first_usage" | "active" | "inactive";
  submitted_invoice_count_total: number;
  submitted_invoice_count_current_month: number;
  first_usage_at: string | null;
  last_usage_at: string | null;
  last_sync_at: string | null;
  sync_error_message: string | null;
  created_at?: string | null;
  manual_set_by?: string | null;
  manual_set_at?: string | null;
  auto_overridden_at?: string | null;
  /** Plan-Upgrade (Qodia Pro) — fester Wertesatz, siehe Edge Function qodia-update-plan. */
  plan_upgrade_status?: "success" | "error" | "rate_limited" | "unreachable" | null;
  plan_upgrade_error?: string | null;
  plan_upgraded_at?: string | null;
  plan_upgrade_attempted_at?: string | null;
  /** Qodia-Abmeldung nach Vertragsende (Phase B, Migration 0036). */
  qodia_deactivation_status?: "pending" | "sent" | "failed" | "manual" | "not_applicable" | null;
  qodia_deactivation_attempted_at?: string | null;
  qodia_deactivated_at?: string | null;
  qodia_deactivation_error?: string | null;
}

const planCfg = {
  success:      { label: "Plan Pro",        cls: "bg-success/10 text-success" },
  error:        { label: "Plan-Fehler",     cls: "bg-destructive/10 text-destructive" },
  rate_limited: { label: "Plan: Limit",     cls: "bg-warning/15 text-warning" },
  unreachable:  { label: "Plan: kein Kontakt", cls: "bg-orange-500/10 text-orange-700 dark:text-orange-400" },
} as const;

/** Nur fehlgeschlagene oder unvollständige Versuche sind anzeigepflichtig. */
export function hasPlanUpgradeProblem(row?: ProviderStatusRow | null): boolean {
  if (!row) return false;
  if (row.plan_upgrade_status === "error" || row.plan_upgrade_status === "rate_limited" || row.plan_upgrade_status === "unreachable") {
    return true;
  }
  return !!row.plan_upgrade_attempted_at && !row.plan_upgraded_at;
}

/** Pill für problematische Plan-Upgrades; erfolgreiche Versuche bleiben unsichtbar. */
export function QodiaPlanPill({ row }: { row?: ProviderStatusRow | null }) {
  if (!hasPlanUpgradeProblem(row)) return null;
  const st = row?.plan_upgrade_status;
  const cfg = st && st in planCfg
    ? planCfg[st]
    : { label: "Plan: unvollständig", cls: "bg-warning/15 text-warning" };
  return (
    <Pill
      label={cfg.label}
      cls={cfg.cls}
      title={row?.plan_upgrade_error || "Plan-Upgrade ohne bestätigten Erfolg"}
    />
  );
}

const deactivationCfg = {
  pending: { label: "Abmeldung offen", cls: "bg-warning/15 text-warning" },
  failed: { label: "Abmeldung fehlgeschlagen", cls: "bg-destructive/10 text-destructive" },
  sent: { label: "Abgemeldet", cls: "bg-success/10 text-success" },
  manual: { label: "Manuell abgemeldet", cls: "bg-muted text-muted-foreground" },
  not_applicable: { label: "Nicht zutreffend", cls: "bg-muted text-muted-foreground" },
} as const;

/** Offene oder fehlgeschlagene Qodia-Abmeldungen sind für Admins anzeigepflichtig. */
export function hasDeactivationProblem(row?: ProviderStatusRow | null): boolean {
  return row?.qodia_deactivation_status === "failed" || row?.qodia_deactivation_status === "pending";
}

/** Admin-Pill für offene/fehlgeschlagene Qodia-Abmeldungen. */
export function QodiaDeactivationPill({ row }: { row?: ProviderStatusRow | null }) {
  if (!hasDeactivationProblem(row) || !row?.qodia_deactivation_status) return null;
  const st = row.qodia_deactivation_status;
  const cfg = deactivationCfg[st];
  const attempted = row.qodia_deactivation_attempted_at
    ? ` (Versuch: ${format(new Date(row.qodia_deactivation_attempted_at), "dd.MM.yy HH:mm", { locale: de })})`
    : "";
  const detail = row.qodia_deactivation_error
    ? `${row.qodia_deactivation_error}${attempted}`
    : `${cfg.label}${attempted}`;
  return <Pill label={cfg.label} cls={cfg.cls} title={detail} />;
}

/** Admin-Detailblock für offene/fehlgeschlagene Qodia-Abmeldungen im Vertragsdialog. */
export function QodiaDeactivationDetailBlock({ row }: { row?: ProviderStatusRow | null }) {
  if (!hasDeactivationProblem(row) || !row?.qodia_deactivation_status) return null;
  const isFailed = row.qodia_deactivation_status === "failed";
  const fmt = (v: string | null | undefined) =>
    v ? format(new Date(v), "dd.MM.yyyy HH:mm", { locale: de }) : "–";
  return (
    <div className={`rounded-md border p-4 space-y-3 ${isFailed ? "border-destructive/40 bg-destructive/5" : "border-warning/40 bg-warning/5"}`}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={`text-sm font-semibold ${isFailed ? "text-destructive" : "text-warning"}`}>
          {isFailed ? "Qodia-Abmeldung fehlgeschlagen" : "Qodia-Abmeldung offen"}
        </h3>
        <QodiaDeactivationPill row={row} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <dt className="text-muted-foreground">Status</dt>
        <dd className="text-foreground">{deactivationCfg[row.qodia_deactivation_status].label}</dd>
        <dt className="text-muted-foreground">Letzter Versuch</dt>
        <dd className="text-foreground">{fmt(row.qodia_deactivation_attempted_at)}</dd>
        {row.qodia_deactivation_error && (
          <>
            <dt className="text-destructive">Letzter Fehler</dt>
            <dd className="text-destructive break-all">{row.qodia_deactivation_error}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

const syncCfg = {
  not_started: { label: "Nicht übergeben", cls: "bg-muted text-muted-foreground" },
  transferred: { label: "Übergeben",       cls: "bg-blue-500/10 text-blue-700 dark:text-blue-400" },
  error:       { label: "Sync-Fehler",     cls: "bg-destructive/10 text-destructive" },
  unknown:     { label: "Unbekannt",       cls: "bg-muted text-muted-foreground" },
} as const;

const regCfg = {
  not_registered: { label: "Nicht registriert", cls: "bg-muted text-muted-foreground" },
  invited:        { label: "Eingeladen",        cls: "bg-warning/15 text-warning" },
  registered:     { label: "Registriert",       cls: "bg-blue-500/10 text-blue-700 dark:text-blue-400" },
  active:         { label: "Aktiv",             cls: "bg-success/10 text-success" },
} as const;

const usageCfg = {
  no_usage:    { label: "Keine Nutzung", cls: "bg-muted text-muted-foreground" },
  first_usage: { label: "Erste Nutzung", cls: "bg-warning/15 text-warning" },
  active:      { label: "Aktiv",         cls: "bg-success/10 text-success" },
  inactive:    { label: "Inaktiv",       cls: "bg-orange-500/10 text-orange-700 dark:text-orange-400" },
} as const;

export function Pill({ label, cls, title }: { label: string; cls: string; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${cls}`}
    >
      {label}
    </span>
  );
}

/**
 * Compact pill for Lead Qodia state, fed by the two lead booleans
 * (qodia_synced, qodia_conflict). Reuses Pill styling for visual
 * consistency with QodiaStatusCell on the Abschlussphase tab.
 */
export function QodiaLeadStatusCell({
  synced,
  conflict,
}: {
  synced: boolean;
  conflict?: boolean;
}) {
  if (synced) {
    return (
      <Pill
        label="Übergeben"
        cls={syncCfg.transferred.cls}
        title="Qodia-Account ist angelegt und übergeben."
      />
    );
  }
  if (conflict) {
    return (
      <Pill
        label="E-Mail-Konflikt"
        cls="bg-warning/15 text-warning"
        title="E-Mail-Adresse kollidiert mit einem bestehenden Qodia-Account."
      />
    );
  }
  return (
    <Pill
      label="Nicht übergeben"
      cls={syncCfg.not_started.cls}
      title="Noch kein Qodia-Account für diesen Lead angelegt."
    />
  );
}

/** Compact dual-pill: sync + registration status */
export function QodiaStatusCell({ row }: { row?: ProviderStatusRow | null }) {
  if (!row) {
    return <span className="text-[10px] text-muted-foreground/50">–</span>;
  }
  const sc = syncCfg[row.sync_status];
  const rc = regCfg[row.registration_status];
  return (
    <TooltipProvider>
      <div className="flex flex-col gap-0.5 items-start">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${sc.cls}`}>
              {sc.label}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {row.sync_status === "error" && row.sync_error_message
              ? row.sync_error_message
              : row.last_sync_at
                ? `Letzter Sync: ${format(new Date(row.last_sync_at), "dd.MM.yy HH:mm", { locale: de })}`
                : "Noch kein Sync"}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${rc.cls}`}>
              {rc.label}
            </span>
          </TooltipTrigger>
          <TooltipContent>Registrierungsstatus bei Qodia</TooltipContent>
        </Tooltip>
        <QodiaPlanPill row={row} />
      </div>
    </TooltipProvider>
  );
}

/** Usage cell: "23 gesamt | 5 Monat" */
export function QodiaUsageCell({ row }: { row?: ProviderStatusRow | null }) {
  if (!row) return <span className="text-[10px] text-muted-foreground/50">–</span>;
  const total = row.submitted_invoice_count_total;
  const month = row.submitted_invoice_count_current_month;
  if (total === 0) {
    return <span className="text-[11px] text-muted-foreground">0 Rechnungen</span>;
  }
  return (
    <div className="flex flex-col leading-tight">
      <span className="text-[11px] font-semibold text-foreground inline-flex items-center gap-1">
        <FileText className="h-3 w-3 text-muted-foreground" />
        {total} gesamt
      </span>
      {month > 0 && (
        <span className="text-[10px] text-muted-foreground">{month} im Monat</span>
      )}
    </div>
  );
}

/** Last activity cell with stale indicator */
export function QodiaLastActivityCell({ row }: { row?: ProviderStatusRow | null }) {
  if (!row || !row.last_usage_at) {
    return <span className="text-[10px] text-muted-foreground/50">keine Nutzung</span>;
  }
  const date = new Date(row.last_usage_at);
  const days = differenceInDays(new Date(), date);
  const stale = days > 30;
  return (
    <div className="flex flex-col leading-tight">
      <span className={`text-[11px] font-medium whitespace-nowrap ${stale ? "text-orange-600 dark:text-orange-400" : "text-foreground"}`}>
        {format(date, "dd.MM.yy", { locale: de })}
      </span>
      <span className="text-[10px] text-muted-foreground">vor {days} Tagen</span>
    </div>
  );
}

/** Inline warning icon for problematic states */
export function QodiaWarningIcon({ row, contractStatus }: {
  row?: ProviderStatusRow | null;
  contractStatus?: string;
}) {
  if (!row) return null;

  // Contract active but not transferred
  if (contractStatus === "aktiv" && row.sync_status === "not_started") {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertTriangle className="h-3 w-3 text-orange-500 shrink-0" />
          </TooltipTrigger>
          <TooltipContent>Vertrag aktiv, aber noch nicht an Qodia übergeben</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  // Sync error
  if (row.sync_status === "error") {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <XCircle className="h-3 w-3 text-destructive shrink-0" />
          </TooltipTrigger>
          <TooltipContent>{row.sync_error_message || "Sync-Fehler"}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  // Registered but no usage
  if (row.registration_status === "registered" && row.usage_status === "no_usage") {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Clock className="h-3 w-3 text-warning shrink-0" />
          </TooltipTrigger>
          <TooltipContent>Registriert, aber noch keine Nutzung</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  // Stale > 30 days
  if (row.usage_status === "inactive") {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertTriangle className="h-3 w-3 text-orange-500 shrink-0" />
          </TooltipTrigger>
          <TooltipContent>Seit über 30 Tagen keine Aktivität</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return null;
}

/** Detail block for contract-detail dialog */
export function QodiaDetailBlock({ row, planProblemsOnly = false }: { row?: ProviderStatusRow | null; planProblemsOnly?: boolean }) {
  if (planProblemsOnly && !hasPlanUpgradeProblem(row)) return null;
  if (!row) {
    return (
      <div className="rounded-md border border-border bg-muted/20 p-4 text-sm text-muted-foreground">
        Für dieses Produkt ist kein Qodia-Status hinterlegt.
      </div>
    );
  }
  const sc = syncCfg[row.sync_status];
  const rc = regCfg[row.registration_status];
  const uc = usageCfg[row.usage_status];

  const fmt = (v: string | null) =>
    v ? format(new Date(v), "dd.MM.yyyy HH:mm", { locale: de }) : "–";

  if (planProblemsOnly) {
    return (
      <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-destructive">Qodia-Plan-Upgrade fehlgeschlagen</h3>
          <QodiaPlanPill row={row} />
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <dt className="text-muted-foreground">Versuchszeitpunkt</dt>
          <dd className="text-foreground">{fmt(row.plan_upgrade_attempted_at ?? null)}</dd>
          <dt className="text-muted-foreground">Erfolgszeitpunkt</dt>
          <dd className="text-foreground">{fmt(row.plan_upgraded_at ?? null)}</dd>
          <dt className="text-destructive">Rohfehlermeldung</dt>
          <dd className="text-destructive break-all">{row.plan_upgrade_error || "Kein bestätigter Erfolg"}</dd>
        </dl>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-card p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Qodia-Status</h3>
        <div className="flex gap-1">
          <Pill label={sc.label} cls={sc.cls} />
          <Pill label={rc.label} cls={rc.cls} />
          <Pill label={uc.label} cls={uc.cls} />
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <dt className="text-muted-foreground">Übergabe an Qodia</dt>
        <dd className="text-foreground">{row.sync_status === "transferred" ? fmt(row.last_sync_at) : "noch nicht übergeben"}</dd>

        <dt className="text-muted-foreground">Erste Nutzung</dt>
        <dd className="text-foreground">{fmt(row.first_usage_at)}</dd>

        <dt className="text-muted-foreground">Letzte Nutzung</dt>
        <dd className="text-foreground">{fmt(row.last_usage_at)}</dd>

        <dt className="text-muted-foreground">Rechnungen gesamt</dt>
        <dd className="text-foreground font-medium">{row.submitted_invoice_count_total}</dd>

        <dt className="text-muted-foreground">Rechnungen aktueller Monat</dt>
        <dd className="text-foreground font-medium">{row.submitted_invoice_count_current_month}</dd>

        <dt className="text-muted-foreground">Plan-Upgrade</dt>
        <dd className={row.plan_upgrade_status && row.plan_upgrade_status !== "success" ? "text-destructive" : "text-foreground"}>
          {row.plan_upgrade_status
            ? `${planCfg[row.plan_upgrade_status].label} (Versuch: ${fmt(row.plan_upgrade_attempted_at ?? null)}${row.plan_upgraded_at ? `, erfolgreich: ${fmt(row.plan_upgraded_at)}` : ""})`
            : "kein Versuch"}
        </dd>

        {row.plan_upgrade_error && (
          <>
            <dt className="text-destructive">Plan-Fehlermeldung</dt>
            <dd className="text-destructive break-all">{row.plan_upgrade_error}</dd>
          </>
        )}

        {row.qodia_deactivation_status && (
          <>
            <dt className="text-muted-foreground">Qodia-Abmeldung</dt>
            <dd className={row.qodia_deactivation_status === "failed" ? "text-destructive" : "text-foreground"}>
              {deactivationCfg[row.qodia_deactivation_status].label}
              {row.qodia_deactivated_at ? ` (${fmt(row.qodia_deactivated_at)})` : row.qodia_deactivation_attempted_at ? ` (Versuch: ${fmt(row.qodia_deactivation_attempted_at)})` : ""}
            </dd>
          </>
        )}

        {row.qodia_deactivation_error && (
          <>
            <dt className="text-destructive">Abmelde-Fehler</dt>
            <dd className="text-destructive break-all">{row.qodia_deactivation_error}</dd>
          </>
        )}

        <dt className="text-muted-foreground">Letzter Sync</dt>
        <dd className="text-foreground">{fmt(row.last_sync_at)}</dd>

        {row.sync_error_message && (
          <>
            <dt className="text-destructive">Fehlermeldung</dt>
            <dd className="text-destructive">{row.sync_error_message}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
