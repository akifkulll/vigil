"use client";

/**
 * Interactive company list with client-side Turkish-character search (#169).
 * Shows each company once (grouping multi-ticker codes on one row) with its template and latest report.
 */
import type { Company } from "@vigil/api-types";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { dedupeCompanies, filterCompanies, formatLatestReport, TEMPLATE_LABELS } from "../lib/companies.ts";
import { Badge, Table } from "./primitives.tsx";

export interface CompanyListProps {
  companies: readonly Company[];
  /** Initial filter value (useful for tests or deep links). */
  initialQuery?: string;
}

export function CompanyList({ companies, initialQuery = "" }: CompanyListProps) {
  const inputId = useId();
  const [query, setQuery] = useState(initialQuery);
  const unique = useMemo(() => dedupeCompanies(companies), [companies]);
  const visible = useMemo(() => filterCompanies(unique, query), [unique, query]);
  const trimmed = query.trim();

  if (unique.length === 0) {
    return <p>Şirket kaydı bulunamadı.</p>;
  }

  return (
    <div className="page-stack">
      <div className="search-bar">
        <label htmlFor={inputId} className="search-label">
          Şirket ara
        </label>
        <input
          id={inputId}
          type="search"
          className="search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Kod veya unvan (ör. KATMR, Katmerciler)"
        />
        <p className="muted search-count" aria-live="polite">
          {trimmed === "" ? `${unique.length} şirket` : `${visible.length} / ${unique.length} şirket`}
        </p>
      </div>

      {visible.length === 0 ? (
        <p>"{trimmed}" ile eşleşen şirket bulunamadı.</p>
      ) : (
        <Table caption="Şirket listesi">
          <thead>
            <tr>
              <th scope="col">Kod</th>
              <th scope="col">Unvan</th>
              <th scope="col">Şablon</th>
              <th scope="col">Son rapor</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((company) => {
              const altCodes = company.codes.filter((c) => c !== company.code);
              return (
                <tr key={company.code}>
                  <td className="company-code-cell">
                    <Link href={`/sirketler/${encodeURIComponent(company.code)}`}>{company.code}</Link>
                    {altCodes.length > 0 && <span className="company-alt-codes muted">{altCodes.join(", ")}</span>}
                  </td>
                  <td>{company.title ?? "Unvan bilgisi yok"}</td>
                  <td>
                    <Badge>{TEMPLATE_LABELS[company.template]}</Badge>
                  </td>
                  <td className="company-report-cell">{formatLatestReport(company.latest_report)}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}
