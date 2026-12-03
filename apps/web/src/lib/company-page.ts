/**
 * The company page's report selection (#243): which report is shown, how each report is named, and which reports
 * were corrected by a later filing. The chosen report is in the URL (`?rapor=<document id>`), so a link keeps it and
 * the page works without JavaScript.
 */
import type { CompanyDetail, CompanyReport, Consolidation } from "@vigil/api-types";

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
