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
export const STATEMENT_TABS: readonly { id: string; statement: StatementName; label: string }[] = [
  { id: "bilanco", statement: "balance_sheet", label: "Bilanço" },
  { id: "gelir", statement: "income_statement", label: "Gelir tablosu" },
  { id: "nakit", statement: "cash_flow", label: "Nakit akışı" },
];

/** The tab named in the URL, or the balance sheet. */
export const statementTab = (tablo?: string) =>
  STATEMENT_TABS.find((t) => t.id === tablo) ?? (STATEMENT_TABS[0] as (typeof STATEMENT_TABS)[number]);
