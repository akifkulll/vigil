import type { CompanyDetail, CompanyReport } from "@vigil/api-types";
import Link from "next/link";
import { TEMPLATE_LABELS } from "../lib/companies.ts";
import { companyReportHref, correctedBy, reportLabel } from "../lib/company-page.ts";
import { formatPublishedAt } from "../lib/format.ts";
import { needsAttention, QUALITY_LABELS } from "../lib/quality.ts";
import { Badge } from "./primitives.tsx";

/**
 * The top of the company page (#243): who the company is (name, every ticker, sector, template) and the report
 * selector. Each report shows its quality status; a correction says which filing it corrects, and a corrected
 * filing says it was replaced, so an old number is never read as the current one. Selecting is a plain link
 * (`?rapor=`), so it works without JavaScript and survives a reload.
 */
export function CompanyHeader({ company, selected }: { company: CompanyDetail; selected: CompanyReport | null }) {
  const replacedBy = correctedBy(company.reports);
  return (
    <header className="page-stack company-header">
      <div>
        <h1>{company.title ?? company.code}</h1>
        <dl className="company-facts">
          <div>
            <dt>Kod</dt>
            <dd>{company.codes.join(", ")}</dd>
          </div>
          <div>
            <dt>Sektör</dt>
            <dd>{company.sector ?? "Bilinmiyor"}</dd>
          </div>
          <div>
            <dt>Şablon</dt>
            <dd>
              <Badge>{TEMPLATE_LABELS[company.template]}</Badge>
            </dd>
          </div>
        </dl>
      </div>

      {company.reports.length === 0 ? (
        <p className="muted">Bu şirketin yüklenmiş raporu yok.</p>
      ) : (
        <nav aria-label="Raporlar">
          <ul className="report-selector">
            {company.reports.map((r) => {
              const current = r.document_id === selected?.document_id;
              const replacement = replacedBy.get(r.document_id);
              return (
                <li key={r.document_id}>
                  <Link
                    href={companyReportHref(company.code, r.document_id)}
                    aria-current={current ? "page" : undefined}
                    className={current ? "report-option report-option-current" : "report-option"}
                  >
                    <span className="report-option-period">{reportLabel(r)}</span>
                    <span className={needsAttention(r.quality) ? "badge badge-attention" : "badge"}>
                      Kalite: {QUALITY_LABELS[r.quality]}
                    </span>
                    {r.corrects && <span className="badge">Düzeltme · {r.corrects} yerine</span>}
                    {replacement && <span className="badge badge-attention">Düzeltildi · yerine {replacement}</span>}
                    <span className="muted">
                      Bildirim {r.document_id}
                      {r.published_at ? ` · ${formatPublishedAt(r.published_at)}` : ""}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </header>
  );
}
