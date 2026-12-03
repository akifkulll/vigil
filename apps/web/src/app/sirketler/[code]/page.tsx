import type { CompanyDetail, MetricsResponse, Statement } from "@vigil/api-types";
import type { Metadata } from "next";
import { CompanyHeader } from "../../../components/CompanyHeader.tsx";
import { MetricsPanel } from "../../../components/MetricsPanel.tsx";
import { StatementTable } from "../../../components/StatementTable.tsx";
import { Tabs } from "../../../components/Tabs.tsx";
import { ViewToggle } from "../../../components/ViewToggle.tsx";
import { ApiClientError, api } from "../../../lib/api.ts";
import {
  companyPageHref,
  STATEMENT_TABS,
  selectReport,
  statementTab,
  statementView,
} from "../../../lib/company-page.ts";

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
 * default) shown below, its statements in tabs (#244): balance sheet, income statement, cash flow, each in the table of
 * #237. The open tab is in the URL (`?tablo=`); each statement's error is shown in its own tab. Income and cash flow
 * have a 3-month / cumulative toggle (#245, `?gosterim=`) that asks the API for the other view. The report's metrics
 * follow (#246), with their calculation steps and the reason of any that cannot be computed.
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
  const query = (await searchParams) ?? {};
  const rapor = first(query.rapor);
  const tab = statementTab(first(query.tablo));
  const view = statementView(first(query.gosterim));
  const company = await load<CompanyDetail>(() => api.company(code));
  const { report, unknown } = company.data ? selectReport(company.data, rapor) : { report: null, unknown: null };
  const [statements, metrics] = report
    ? await Promise.all([
        Promise.all(
          STATEMENT_TABS.map((t) =>
            load<Statement>(() =>
              api.statement(report.document_id, t.statement, t.hasViews ? { view: view.view } : {}),
            ),
          ),
        ),
        load<MetricsResponse>(() => api.metrics(code, { version: `report:${report.document_id}` })),
      ])
    : [[], null];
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
      {report && (
        <Tabs
          label="Finansal tablolar"
          initial={tab.id}
          urlParam="tablo"
          tabs={STATEMENT_TABS.map((t, i) => {
            const { data, error } = statements[i] ?? { data: null, error: null };
            return {
              id: t.id,
              label: t.label,
              content: (
                <>
                  {t.hasViews && (
                    <ViewToggle
                      selected={view.view}
                      href={(gosterim) =>
                        companyPageHref(code, { rapor: rapor && !unknown ? rapor : undefined, tablo: t.id, gosterim })
                      }
                    />
                  )}
                  {error ? (
                    <output className="notice notice-error" role="alert">
                      {t.label} yüklenemedi: {error}
                    </output>
                  ) : data && t.statement === "cash_flow" && view.view === "three_month" && data.rows.length === 0 ? (
                    <p className="statement-empty">
                      Nakit akış tablosu KAP'a yalnızca kümülatif bildirilir; 3 aylık değerler bildirimde yok ve Vigil
                      bunları tahmin etmez.
                    </p>
                  ) : data ? (
                    <StatementTable statement={data} />
                  ) : null}
                </>
              ),
            };
          })}
        />
      )}
      {metrics && (
        <section className="page-stack" aria-label="Ölçütler">
          <h2>Ölçütler</h2>
          {metrics.error && (
            <output className="notice notice-error" role="alert">
              Ölçütler yüklenemedi: {metrics.error}
            </output>
          )}
          {metrics.data && <MetricsPanel metrics={metrics.data} />}
        </section>
      )}
    </div>
  );
}
