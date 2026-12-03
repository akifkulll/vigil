/**
 * The company page's report selection (#243): which report is shown, how each report is named, and which reports
 * were corrected by a later filing. The chosen report is in the URL (`?rapor=<document id>`), so a link keeps it and
 * the page works without JavaScript.
 */
import type { CompanyDetail, CompanyReport, Consolidation, StatementName } from "@vigil/api-types";

export const CONSOLIDATION_LABELS: Readonly<Record<Consolidation, string>> = {
  consolidated: "Konsolide",
  solo: "Konsolide olmayan",
};

export const reportLabel = (r: Pick<CompanyReport, "year" | "quarter" | "consolidation">) =>
  `${r.year} · ${r.quarter}. çeyrek · ${CONSOLIDATION_LABELS[r.consolidation]}`;

export const companyReportHref = (code: string, documentId: string) =>
  `/sirketler/${encodeURIComponent(code)}?rapor=${encodeURIComponent(documentId)}`;

/** document id → the document that corrects it, for the reports of one company. */
export function correctedBy(reports: readonly CompanyReport[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of reports) if (r.corrects) out.set(r.corrects, r.document_id);
  return out;
}

export interface ReportSelection {
  report: CompanyReport | null;
  /** The URL asked for a report this company does not have; the latest one is shown instead. */
  unknown: string | null;
}

/** The report named in the URL, or the latest one (the API lists reports newest first). */
export function selectReport(
  company: Pick<CompanyDetail, "reports" | "latest_report">,
  rapor?: string,
): ReportSelection {
  const latest =
    company.reports.find((r) => r.document_id === company.latest_report?.document_id) ?? company.reports[0] ?? null;
  if (!rapor) return { report: latest, unknown: null };
  const chosen = company.reports.find((r) => r.document_id === rapor);
  return chosen ? { report: chosen, unknown: null } : { report: latest, unknown: rapor };
}

/** The statement tabs of the company page (#244), in KAP's order; `id` is what the URL carries (`?tablo=`). */
export const STATEMENT_TABS: readonly {
  id: string;
  statement: StatementName;
  label: string;
  /** Income and cash flow cover a period, so they have a 3-month view (#245); the balance sheet is a point in time. */
  hasViews: boolean;
}[] = [
  { id: "bilanco", statement: "balance_sheet", label: "Bilanço", hasViews: false },
  { id: "gelir", statement: "income_statement", label: "Gelir tablosu", hasViews: true },
  { id: "nakit", statement: "cash_flow", label: "Nakit akışı", hasViews: true },
];

/** The tab named in the URL, or the balance sheet. */
export const statementTab = (tablo?: string) =>
  STATEMENT_TABS.find((t) => t.id === tablo) ?? (STATEMENT_TABS[0] as (typeof STATEMENT_TABS)[number]);

export type StatementView = "cumulative" | "three_month";

/** The 3-month / cumulative views (#245); `id` is what the URL carries (`?gosterim=`). Cumulative is the default. */
export const STATEMENT_VIEWS: readonly { id: string; view: StatementView; label: string }[] = [
  { id: "kumulatif", view: "cumulative", label: "Kümülatif" },
  { id: "3ay", view: "three_month", label: "3 aylık" },
];

export const statementView = (gosterim?: string) =>
  STATEMENT_VIEWS.find((v) => v.id === gosterim) ?? (STATEMENT_VIEWS[0] as (typeof STATEMENT_VIEWS)[number]);

/** A company page URL with the given report, tab and view; parameters left out are left out of the URL. */
export function companyPageHref(code: string, q: { rapor?: string; tablo?: string; gosterim?: string }): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
  const s = params.toString();
  return `/sirketler/${encodeURIComponent(code)}${s ? `?${s}` : ""}`;
}
