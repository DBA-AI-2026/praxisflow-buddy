import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  CalendarDays,
  Download,
  Euro,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  Search,
  TrendingUp,
  Users,
  WalletCards,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { MainLayout } from "@/components/layout/MainLayout";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/hooks/useUserRole";
import { supabase } from "@/lib/supabaseClient";
import { UmsatzMonthlyMailSection } from "@/components/umsatz/UmsatzMonthlyMailSection";
import { downloadUmsatzExcel } from "@/lib/umsatzExcelExport";
import {
  aggregateUmsatzRows,
  buildUmsatzMonthlyRows,
  getUmsatzPeriodRange,
  normalizeUmsatzInvoiceRow,
  normalizeUmsatzOverviewRow,
  summarizeUmsatzRows,
  type UmsatzInvoiceRow,
  type UmsatzOverviewRow,
  type UmsatzPeriodMode,
  type UmsatzSummaryRow,
} from "@/lib/umsatzReport";

const ALL = "all";
const GERMAN_MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const currencyFormatter = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
});
const percentFormatter = new Intl.NumberFormat("de-DE", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const integerFormatter = new Intl.NumberFormat("de-DE");

const chartConfig = {
  grundgebuehr: { label: "Grundgebühr netto", color: "hsl(var(--primary))" },
  nutzung: { label: "Nutzung netto", color: "hsl(var(--warning))" },
  vereinnahmt: { label: "Vereinnahmt brutto", color: "hsl(var(--success))" },
} satisfies ChartConfig;

interface AdOption {
  id: string;
  name: string;
  role: string;
  regionalLeadId: string | null;
  regionalLeadName: string | null;
}

interface InvoiceQuery {
  from: string;
  to: string;
  product: string;
  customer: string;
}

type SortKey = "label" | "umsatz_netto" | "vereinnahmt_brutto" | "offen_brutto" | "prov_angelegt" | "vertraege_aktiv";
type SortDirection = "asc" | "desc";

function formatCurrency(value: number) {
  return currencyFormatter.format(Number(value) || 0);
}

function formatDate(value: string | null, includeTime = false) {
  if (!value) return "–";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("de-DE", includeTime
    ? { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" }
    : { dateStyle: "short", timeZone: "Europe/Berlin" }).format(date);
}

function formatMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const label = GERMAN_MONTHS[monthNumber - 1];
  return label ? `${label.slice(0, 3)} ${year}` : month;
}

async function fetchInvoices(
  query: InvoiceQuery,
  partnerIds: string[] | null,
): Promise<UmsatzInvoiceRow[]> {
  if (partnerIds && partnerIds.length === 0) return [];
  const ids = partnerIds ?? [null];
  const responses = await Promise.all(ids.map(async (partnerId) => {
    const { data, error } = await supabase.rpc("get_umsatz_rechnungen", {
      p_from: query.from,
      p_to: query.to,
      p_sales_partner_id: partnerId ?? undefined,
      p_product: query.product || undefined,
      p_customer: query.customer || undefined,
    });
    if (error) throw error;
    return ((data ?? []) as unknown as Record<string, unknown>[]).map(normalizeUmsatzInvoiceRow);
  }));
  return responses.flat();
}

function MetricCard({
  title,
  value,
  icon,
  children,
}: {
  title: string;
  value: string;
  icon: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <div className="text-muted-foreground">{icon}</div>
      </CardHeader>
      <CardContent className="p-4 pt-0">
        <div className="text-xl font-semibold tracking-tight">{value}</div>
        {children && <div className="mt-2 space-y-1 text-xs text-muted-foreground">{children}</div>}
      </CardContent>
    </Card>
  );
}

export default function Umsaetze() {
  const { toast } = useToast();
  const { role, isAdmin, isLoading: roleLoading } = useUserRole();
  const initialYear = useMemo(() => getUmsatzPeriodRange("year"), []);
  const [periodMode, setPeriodMode] = useState<UmsatzPeriodMode>("year");
  const [from, setFrom] = useState(initialYear.from);
  const [to, setTo] = useState(initialYear.to);
  const [selectedAd, setSelectedAd] = useState(ALL);
  const [selectedTeam, setSelectedTeam] = useState(ALL);
  const [product, setProduct] = useState(ALL);
  const [customerInput, setCustomerInput] = useState("");
  const [customer, setCustomer] = useState("");
  const [overviewRows, setOverviewRows] = useState<UmsatzOverviewRow[]>([]);
  const [invoiceRows, setInvoiceRows] = useState<UmsatzInvoiceRow[]>([]);
  const [adOptions, setAdOptions] = useState<AdOption[]>([]);
  const [productOptions, setProductOptions] = useState<string[]>([]);
  const [customerOptions, setCustomerOptions] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"ad" | "team">("ad");
  const [sortKey, setSortKey] = useState<SortKey>("umsatz_netto");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [exporting, setExporting] = useState(false);
  const [selectedSummary, setSelectedSummary] = useState<UmsatzSummaryRow | null>(null);
  const [detailRows, setDetailRows] = useState<UmsatzInvoiceRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const requestId = useRef(0);

  const canSeeAll = role === "admin" || role === "sales_lead" || role === "fibu";
  const hidePeopleFilters = role === "user";

  const teamOptions = useMemo(() => {
    const teams = new Map<string, string>();
    for (const option of adOptions) {
      if (option.regionalLeadId) {
        teams.set(option.regionalLeadId, option.regionalLeadName || "Unbekanntes Team");
      }
    }
    return Array.from(teams.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
  }, [adOptions]);

  const sortedAdOptions = useMemo(
    () => [...adOptions].sort((a, b) => a.name.localeCompare(b.name, "de") || a.role.localeCompare(b.role, "de")),
    [adOptions],
  );

  const selectedPartnerIds = useMemo(() => {
    if (selectedAd !== ALL) return [selectedAd];
    if (selectedTeam !== ALL) {
      return adOptions.filter((option) => option.regionalLeadId === selectedTeam).map((option) => option.id);
    }
    return null;
  }, [selectedAd, selectedTeam, adOptions]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setCustomer(customerInput.trim()), 350);
    return () => window.clearTimeout(timeout);
  }, [customerInput]);

  const registerOptions = useCallback((newOverview: UmsatzOverviewRow[], newInvoices: UmsatzInvoiceRow[]) => {
    setAdOptions((current) => {
      const merged = new Map(current.map((option) => [`${option.id}:${option.role}`, option]));
      for (const row of newOverview) {
        if (!row.sales_partner_id) continue;
        const key = `${row.sales_partner_id}:${row.rolle}`;
        if (!merged.has(key)) {
          merged.set(key, {
            id: row.sales_partner_id,
            name: row.ad_name,
            role: row.rolle,
            regionalLeadId: row.regional_lead_id,
            regionalLeadName: row.regional_lead_name,
          });
        }
      }
      return Array.from(merged.values());
    });
    setProductOptions((current) => Array.from(new Set([
      ...current,
      ...newInvoices.map((row) => row.produkt).filter((value): value is string => Boolean(value)),
    ])).sort((a, b) => a.localeCompare(b, "de")));
    setCustomerOptions((current) => Array.from(new Set([
      ...current,
      ...newInvoices.flatMap((row) => [row.kunde, row.kundennr]).filter((value): value is string => Boolean(value)),
    ])).sort((a, b) => a.localeCompare(b, "de")));
  }, []);

  const loadData = useCallback(async () => {
    if (roleLoading || !role) return;
    const currentRequest = ++requestId.current;
    setIsLoading(true);
    setLoadError(null);

    try {
      if (from > to) throw new Error("Das Enddatum darf nicht vor dem Startdatum liegen.");
      const query = {
        from,
        to,
        product: product === ALL ? "" : product,
        customer,
      };
      const [overviewResponse, invoices] = await Promise.all([
        supabase.rpc("get_umsatz_uebersicht", {
          p_from: from,
          p_to: to,
          p_sales_partner_ids: selectedPartnerIds ?? undefined,
          p_product: query.product || undefined,
          p_customer: query.customer || undefined,
        }),
        fetchInvoices(query, selectedPartnerIds),
      ]);
      if (overviewResponse.error) throw overviewResponse.error;
      const overview = ((overviewResponse.data ?? []) as unknown as Record<string, unknown>[])
        .map(normalizeUmsatzOverviewRow);
      if (currentRequest !== requestId.current) return;
      setOverviewRows(overview);
      setInvoiceRows(invoices);
      registerOptions(overview, invoices);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      console.error("Umsatzübersicht konnte nicht geladen werden:", error);
      setLoadError(error instanceof Error ? error.message : "Umsätze konnten nicht geladen werden.");
    } finally {
      if (currentRequest === requestId.current) setIsLoading(false);
    }
  }, [roleLoading, role, from, to, product, customer, selectedPartnerIds, registerOptions]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const visibleRows = useMemo(
    () => canSeeAll ? overviewRows : overviewRows.filter((row) => row.sales_partner_id !== null),
    [overviewRows, canSeeAll],
  );
  const visibleInvoiceRows = useMemo(
    () => canSeeAll ? invoiceRows : invoiceRows.filter((row) => row.sales_partner_id !== null),
    [invoiceRows, canSeeAll],
  );
  const totals = useMemo(() => summarizeUmsatzRows(visibleRows), [visibleRows]);
  const monthlyRows = useMemo(() => buildUmsatzMonthlyRows(visibleRows), [visibleRows]);
  const summaryRows = useMemo(
    () => aggregateUmsatzRows(visibleRows, viewMode).filter((row) => canSeeAll || !row.unassigned),
    [visibleRows, viewMode, canSeeAll],
  );
  const sortedSummaryRows = useMemo(() => {
    return [...summaryRows].sort((a, b) => {
      const left = sortKey === "label" ? a.label : a[sortKey];
      const right = sortKey === "label" ? b.label : b[sortKey];
      const comparison = typeof left === "string"
        ? left.localeCompare(String(right), "de")
        : Number(left) - Number(right);
      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [summaryRows, sortKey, sortDirection]);

  const changePeriod = (mode: UmsatzPeriodMode) => {
    setPeriodMode(mode);
    if (mode !== "custom") {
      const range = getUmsatzPeriodRange(mode);
      setFrom(range.from);
      setTo(range.to);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((current) => current === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDirection(key === "label" ? "asc" : "desc");
    }
  };

  const sortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3.5 w-3.5" />;
    return sortDirection === "asc" ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />;
  };

  const openDetails = async (summary: UmsatzSummaryRow) => {
    setSelectedSummary(summary);
    setDetailRows([]);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const query = {
        from,
        to,
        product: product === ALL ? "" : product,
        customer,
      };
      let rows: UmsatzInvoiceRow[];
      if (summary.unassigned) {
        rows = (await fetchInvoices(query, null)).filter((row) => row.sales_partner_id === null);
      } else {
        const partnerIds = viewMode === "ad"
          ? summary.sales_partner_id ? [summary.sales_partner_id] : []
          : summary.memberIds;
        rows = await fetchInvoices(query, partnerIds);
      }
      setDetailRows(rows);
    } catch (error) {
      console.error("Rechnungsdetails konnten nicht geladen werden:", error);
      setDetailError(error instanceof Error ? error.message : "Rechnungen konnten nicht geladen werden.");
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExcelExport = async () => {
    setExporting(true);
    try {
      await downloadUmsatzExcel(visibleRows, visibleInvoiceRows, from, to);
      toast({ title: "Excel-Export erstellt", description: `Zeitraum: ${formatDate(from)} bis ${formatDate(to)}` });
    } catch (error) {
      console.error("Excel-Export fehlgeschlagen:", error);
      toast({
        title: "Excel-Export fehlgeschlagen",
        description: error instanceof Error ? error.message : "Die Datei konnte nicht erstellt werden.",
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <MainLayout title="Umsätze" subtitle="Live-Auswertung aus Erlösen, Zahlungen, Verträgen und Provisionen">
      <div className="space-y-6">
        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-lg">Zeitraum und Filter</CardTitle>
                <CardDescription>Kalenderdaten werden in deutscher Zeit ausgewertet.</CardDescription>
              </div>
              <Button onClick={handleExcelExport} disabled={exporting || isLoading || visibleRows.length === 0}>
                {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                Excel-Export
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="umsatz-period">Zeitraum</Label>
                <Select value={periodMode} onValueChange={(value) => changePeriod(value as UmsatzPeriodMode)}>
                  <SelectTrigger id="umsatz-period"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="month">Monat</SelectItem>
                    <SelectItem value="quarter">Quartal</SelectItem>
                    <SelectItem value="year">Jahr</SelectItem>
                    <SelectItem value="custom">Frei</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="umsatz-from">Von</Label>
                <Input id="umsatz-from" type="date" value={from} max={to} disabled={periodMode !== "custom"}
                  onChange={(event) => setFrom(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="umsatz-to">Bis</Label>
                <Input id="umsatz-to" type="date" value={to} min={from} disabled={periodMode !== "custom"}
                  onChange={(event) => setTo(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="umsatz-customer">Kunde</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="umsatz-customer" list="umsatz-customer-options" className="pl-9"
                    placeholder="Name oder HFX-Nummer" value={customerInput}
                    onChange={(event) => setCustomerInput(event.target.value)} />
                  <datalist id="umsatz-customer-options">
                    {customerOptions.map((option) => <option key={option} value={option} />)}
                  </datalist>
                </div>
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {!hidePeopleFilters && (
                <div className="space-y-2">
                  <Label htmlFor="umsatz-ad">AD</Label>
                  <Select value={selectedAd} onValueChange={(value) => { setSelectedAd(value); setSelectedTeam(ALL); }}>
                    <SelectTrigger id="umsatz-ad"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Alle AD</SelectItem>
                      {sortedAdOptions.map((option) => (
                        <SelectItem key={`${option.id}:${option.role}`} value={option.id}>
                          {option.name}{option.role !== "user" ? ` · ${option.role}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {!hidePeopleFilters && (
                <div className="space-y-2">
                  <Label htmlFor="umsatz-team">Regionalleiter-Team</Label>
                  <Select value={selectedTeam} onValueChange={(value) => { setSelectedTeam(value); setSelectedAd(ALL); }}>
                    <SelectTrigger id="umsatz-team"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Alle Teams</SelectItem>
                      {teamOptions.map((option) => <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="umsatz-product">Produkt</Label>
                <Select value={product} onValueChange={setProduct}>
                  <SelectTrigger id="umsatz-product"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Alle Produkte</SelectItem>
                    {productOptions.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        {loadError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Auswertung nicht verfügbar</AlertTitle>
            <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>{loadError}</span>
              <Button variant="outline" size="sm" onClick={() => void loadData()}>
                <RefreshCw className="mr-2 h-4 w-4" />Erneut laden
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <div className={`space-y-6 ${isLoading ? "opacity-60" : ""}`} aria-busy={isLoading}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <MetricCard title="Umsatz netto" value={formatCurrency(totals.umsatz_netto)} icon={<Euro className="h-4 w-4" />}>
              <div>Brutto: {formatCurrency(totals.umsatz_brutto)}</div>
              <div>Grundgebühr: {formatCurrency(totals.davon_grundgebuehr_netto)}</div>
              <div>Nutzung: {formatCurrency(totals.davon_nutzung_netto)}</div>
              <div>davon Stornos: {formatCurrency(totals.storno_netto)}</div>
            </MetricCard>
            <MetricCard title="Vereinnahmt" value={formatCurrency(totals.vereinnahmt_brutto)} icon={<WalletCards className="h-4 w-4" />}>
              <div>Zahlungen abzüglich Erstattungen</div>
            </MetricCard>
            <MetricCard title="Offen" value={formatCurrency(totals.offen_brutto)} icon={<CalendarDays className="h-4 w-4" />}>
              <div>Versendet oder Zahlung fehlgeschlagen</div>
            </MetricCard>
            <MetricCard title="Erstattet" value={formatCurrency(totals.erstattet_brutto)} icon={<RefreshCw className="h-4 w-4" />}>
              <div>Rechnungsbrutto zum Erstattungsdatum</div>
            </MetricCard>
            <MetricCard title="Verträge aktiv" value={integerFormatter.format(totals.vertraege_aktiv)} icon={<Users className="h-4 w-4" />}>
              <div className="flex items-center gap-1">
                Neu: {integerFormatter.format(totals.vertraege_neu)} · Gekündigt: {integerFormatter.format(totals.vertraege_gekuendigt)}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" className="inline-flex text-muted-foreground" aria-label="Hinweis zu aktiven Verträgen">
                        <Info className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>Stand Monatsende, abgeleitet aus Beginn und Vertragsende</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            </MetricCard>
            <MetricCard title="Provision angelegt" value={formatCurrency(totals.prov_angelegt)} icon={<TrendingUp className="h-4 w-4" />}>
              <div>Ausgezahlt: {formatCurrency(totals.prov_ausgezahlt)}</div>
              <div>Provisionsquote: {percentFormatter.format(totals.provisionsquote)}</div>
            </MetricCard>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg"><BarChart3 className="h-5 w-5" />Monatsverlauf</CardTitle>
              <CardDescription>Nettoerlöse gestapelt nach Grundgebühr und Nutzung, dazu vereinnahmte Bruttobeträge.</CardDescription>
            </CardHeader>
            <CardContent>
              {monthlyRows.length === 0 ? (
                <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">Keine Daten im gewählten Zeitraum.</div>
              ) : (
                <ChartContainer config={chartConfig} className="h-72 w-full">
                  <ComposedChart data={monthlyRows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="monat" tickLine={false} axisLine={false} tickFormatter={formatMonth} />
                    <YAxis tickLine={false} axisLine={false} width={70} tickFormatter={(value) => `${Number(value).toLocaleString("de-DE")} €`} />
                    <ChartTooltip content={<ChartTooltipContent formatter={(value) => formatCurrency(Number(value))} />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar dataKey="grundgebuehr" stackId="umsatz" fill="var(--color-grundgebuehr)" />
                    <Bar dataKey="nutzung" stackId="umsatz" fill="var(--color-nutzung)" radius={[4, 4, 0, 0]} />
                    <Line type="monotone" dataKey="vereinnahmt" stroke="var(--color-vereinnahmt)" strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-lg">Umsätze {viewMode === "ad" ? "je AD" : "je Team"}</CardTitle>
                  <CardDescription>Eine Zeile öffnet die zugehörigen Rechnungen und Zahlungsinformationen.</CardDescription>
                </div>
                <div className="flex gap-1 rounded-lg border bg-muted/30 p-1">
                  <Button size="sm" variant={viewMode === "ad" ? "default" : "ghost"} onClick={() => setViewMode("ad")}>je AD</Button>
                  <Button size="sm" variant={viewMode === "team" ? "default" : "ghost"} onClick={() => setViewMode("team")}>je Team</Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead><Button variant="ghost" size="sm" onClick={() => toggleSort("label")}>{viewMode === "ad" ? "AD" : "Team"}{sortIcon("label")}</Button></TableHead>
                      <TableHead className="text-right"><Button variant="ghost" size="sm" onClick={() => toggleSort("umsatz_netto")}>Netto{sortIcon("umsatz_netto")}</Button></TableHead>
                      <TableHead className="text-right">Grundgebühr</TableHead>
                      <TableHead className="text-right">Nutzung</TableHead>
                      <TableHead className="text-right">Stornos</TableHead>
                      <TableHead className="text-right"><Button variant="ghost" size="sm" onClick={() => toggleSort("vereinnahmt_brutto")}>Vereinnahmt{sortIcon("vereinnahmt_brutto")}</Button></TableHead>
                      <TableHead className="text-right"><Button variant="ghost" size="sm" onClick={() => toggleSort("offen_brutto")}>Offen{sortIcon("offen_brutto")}</Button></TableHead>
                      <TableHead className="text-right">Erstattet</TableHead>
                      <TableHead className="text-right"><Button variant="ghost" size="sm" onClick={() => toggleSort("vertraege_aktiv")}>Aktiv{sortIcon("vertraege_aktiv")}</Button></TableHead>
                      <TableHead className="text-right">Neu / gekündigt</TableHead>
                      <TableHead className="text-right"><Button variant="ghost" size="sm" onClick={() => toggleSort("prov_angelegt")}>Provision{sortIcon("prov_angelegt")}</Button></TableHead>
                      <TableHead className="text-right">Ausgezahlt</TableHead>
                      <TableHead className="text-right">Quote</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedSummaryRows.length === 0 ? (
                      <TableRow><TableCell colSpan={13} className="h-24 text-center text-muted-foreground">Keine Daten im gewählten Zeitraum.</TableCell></TableRow>
                    ) : sortedSummaryRows.map((row) => (
                      <TableRow key={row.key} className="cursor-pointer" onClick={() => void openDetails(row)}>
                        <TableCell>
                          <button type="button" className="text-left font-medium text-primary hover:underline" onClick={(event) => { event.stopPropagation(); void openDetails(row); }}>
                            {row.label}
                          </button>
                          <div className="text-xs text-muted-foreground">{row.subtitle}</div>
                        </TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(row.umsatz_netto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.davon_grundgebuehr_netto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.davon_nutzung_netto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.storno_netto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.vereinnahmt_brutto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.offen_brutto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.erstattet_brutto)}</TableCell>
                        <TableCell className="text-right">{integerFormatter.format(row.vertraege_aktiv)}</TableCell>
                        <TableCell className="text-right">{integerFormatter.format(row.vertraege_neu)} / {integerFormatter.format(row.vertraege_gekuendigt)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.prov_angelegt)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.prov_ausgezahlt)}</TableCell>
                        <TableCell className="text-right">{percentFormatter.format(row.provisionsquote)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  {sortedSummaryRows.length > 0 && (
                    <TableFooter>
                      <TableRow>
                        <TableCell className="font-semibold">Gesamt</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.umsatz_netto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.davon_grundgebuehr_netto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.davon_nutzung_netto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.storno_netto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.vereinnahmt_brutto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.offen_brutto)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.erstattet_brutto)}</TableCell>
                        <TableCell className="text-right font-semibold">{integerFormatter.format(totals.vertraege_aktiv)}</TableCell>
                        <TableCell className="text-right font-semibold">{integerFormatter.format(totals.vertraege_neu)} / {integerFormatter.format(totals.vertraege_gekuendigt)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.prov_angelegt)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatCurrency(totals.prov_ausgezahlt)}</TableCell>
                        <TableCell className="text-right font-semibold">{percentFormatter.format(totals.provisionsquote)}</TableCell>
                      </TableRow>
                    </TableFooter>
                  )}
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>

        {isLoading && (
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />Aktuelle Umsatzdaten werden geladen …
          </div>
        )}

        {isAdmin && <UmsatzMonthlyMailSection isAdmin={isAdmin} />}

        <Dialog open={selectedSummary !== null} onOpenChange={(open) => { if (!open) setSelectedSummary(null); }}>
          <DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Rechnungen · {selectedSummary?.label}</DialogTitle>
              <DialogDescription>{formatDate(from)} bis {formatDate(to)} · {detailRows.length} Vorgänge</DialogDescription>
            </DialogHeader>
            {detailLoading ? (
              <div className="flex h-40 items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Rechnungen werden geladen …</div>
            ) : detailError ? (
              <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Details nicht verfügbar</AlertTitle><AlertDescription>{detailError}</AlertDescription></Alert>
            ) : detailRows.length === 0 ? (
              <div className="flex h-32 flex-col items-center justify-center gap-2 text-muted-foreground"><FileText className="h-6 w-6" />Keine Rechnungen für diese Auswahl.</div>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Datum</TableHead><TableHead>Beleg</TableHead><TableHead>Kunde</TableHead><TableHead>Produkt</TableHead>
                      <TableHead>Typ / Status</TableHead><TableHead className="text-right">Netto</TableHead><TableHead className="text-right">Brutto</TableHead>
                      <TableHead>Bezahlt am</TableHead><TableHead>Erstattet am</TableHead><TableHead className="text-right">Provision</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailRows.map((row, index) => (
                      <TableRow key={`${row.invoice_id ?? row.rechnungsnr}:${index}`}>
                        <TableCell>{formatDate(row.datum)}</TableCell>
                        <TableCell className="font-medium">{row.rechnungsnr}</TableCell>
                        <TableCell><div>{row.kunde}</div><div className="text-xs text-muted-foreground">{row.kundennr}</div></TableCell>
                        <TableCell>{row.produkt || "–"}</TableCell>
                        <TableCell><div className="flex flex-col gap-1"><Badge variant={row.typ === "Storno" ? "destructive" : "outline"}>{row.typ}</Badge><span className="text-xs text-muted-foreground">{row.status}</span></div></TableCell>
                        <TableCell className="text-right">{formatCurrency(row.netto)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.brutto)}</TableCell>
                        <TableCell>{formatDate(row.bezahlt_am, true)}</TableCell>
                        <TableCell>{formatDate(row.erstattet_am, true)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(row.provision_angelegt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
