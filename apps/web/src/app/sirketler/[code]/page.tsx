import type { CompanyDetail, Statement } from "@vigil/api-types";
import type { Metadata } from "next";
import { CompanyHeader } from "../../../components/CompanyHeader.tsx";
import { StatementTable } from "../../../components/StatementTable.tsx";
import { ApiClientError, api } from "../../../lib/api.ts";
import { selectReport } from "../../../lib/company-page.ts";

export const metadata: Metadata = { title: "Şirket" };
export const dynamic = "force-dynamic";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function load<T>(fn: () => Promise<T>): Promise<{ data: T | null; error: string | null }> {
  try {
    return { data: await fn(), error: null };
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
    return { data: null, error: cause.message };
  }
}

/**
 * Company page (#82, #243): the company and its reports, the one chosen in the URL (`?rapor=`, the latest by
 * default) shown below. The statements of that report follow (#237; tabs and the 3-month view come with #244, #245).
 */
export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  /** Next.js always passes it; optional so the page can be rendered on its own (tests). */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { code } = await params;
  const rapor = first((await searchParams)?.rapor);
  const company = await load<CompanyDetail>(() => api.company(code));
  const { report, unknown } = company.data ? selectReport(company.data, rapor) : { report: null, unknown: null };
  const balance = report
    ? await load<Statement>(() => api.statement(report.document_id, "balance_sheet"))
    : { data: null, error: null };

  return (
    <div className="page-stack">
      {company.data ? (
        <CompanyHeader company={company.data} selected={report} />
      ) : (
        <h1>{code.toLocaleUpperCase("tr-TR")}</h1>
      )}
      {company.error && (
        <output className="notice notice-error" role="alert">
          {company.error}
        </output>
      )}
      {unknown && (
        <output className="notice notice-warning">
          {unknown} numaralı bildirim bu şirketin raporları arasında yok; en son rapor gösteriliyor.
        </output>
      )}
      {balance.error && (
        <output className="notice notice-error" role="alert">
          {balance.error}
        </output>
      )}
      {balance.data && <StatementTable statement={balance.data} />}
    </div>
  );
}
