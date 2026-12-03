import type { Finding, ListResponse, Meta } from "@vigil/api-types";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyFindings } from "../../components/EmptyFindings.tsx";
import { Popover } from "../../components/Popover.tsx";
import { Table } from "../../components/primitives.tsx";
import { ApiClientError, api } from "../../lib/api.ts";
import {
  findingListHref,
  hasFilters,
  parseFindingListQuery,
  RULE_OPTIONS,
  SORT_OPTIONS,
  TEMPLATE_OPTIONS,
  toFindingFilters,
} from "../../lib/finding-filters.ts";
import { mockApiEnabled } from "../../lib/mock-mode.ts";
import { formatValue } from "../../lib/values.ts";

export const metadata: Metadata = { title: "Bulgular" };
export const dynamic = "force-dynamic";

const quarterLabel = (q: string) => q.replace(/^(\d{4})-([1-4])$/, "$1 · $2. çeyrek");

/**
 * The finding list (#81, #241): filters (rule, template, quarter) and sort (size, date) are a plain GET form, so they
 * live in the URL, survive a reload and can be shared, and the page works without JavaScript.
 */
export default async function FindingsPage({
  searchParams,
}: {
  /** Next.js always passes it; optional so the page can be rendered on its own (tests). */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseFindingListQuery((await searchParams) ?? {});
  let data: ListResponse<Finding> | null = null;
  let meta: Meta | null = null;
  let error: string | null = null;
  try {
    [data, meta] = await Promise.all([api.findings(toFindingFilters(query)), api.meta()]);
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
    error = cause.message;
  }
  const quarters = [...(meta?.quarters.map((q) => q.quarter) ?? [])].sort().reverse();
  if (query.quarter && !quarters.includes(query.quarter)) quarters.unshift(query.quarter);

  return (
    <div className="page-stack">
      <div className="page-heading">
        <h1>Bulgular</h1>
        {mockApiEnabled && (
          <Popover label="Veri kaynağı">
            <p>Bu görünüm, geliştirme için seçilmiş KAP bildirimlerinden örnek veriler gösterir.</p>
          </Popover>
        )}
      </div>

      <form method="get" action="/bulgular" className="filter-form" aria-label="Bulguları süz ve sırala">
        {/* Each label wraps its select, so no element id is needed (a server component has no useId). */}
        <label className="form-field">
          <span className="form-field-label">Kural</span>
          <select name="rule" className="text-input" defaultValue={query.rule ?? ""}>
            <option value="">Tümü</option>
            {RULE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span className="form-field-label">Şablon</span>
          <select name="template" className="text-input" defaultValue={query.template ?? ""}>
            <option value="">Tümü</option>
            {TEMPLATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span className="form-field-label">Dönem</span>
          <select name="quarter" className="text-input" defaultValue={query.quarter ?? ""}>
            <option value="">Tümü</option>
            {quarters.map((q) => (
              <option key={q} value={q}>
                {quarterLabel(q)}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span className="form-field-label">Sıralama</span>
          <select name="sort" className="text-input" defaultValue={query.sort}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="button-row">
          <button type="submit" className="button button-primary">
            Uygula
          </button>
          {hasFilters(query) && (
            <Link href={findingListHref({ sort: query.sort })} className="button">
              Filtreleri temizle
            </Link>
          )}
        </div>
      </form>

      {error && (
        <output className="notice notice-error" role="alert">
          {error}
        </output>
      )}
      {data && <p className="muted">{data.total} bulgu</p>}
      {data?.items.length === 0 && <EmptyFindings query={query} />}
      {data && data.items.length > 0 && (
        <Table caption="Finansal bulgular">
          <thead>
            <tr>
              <th scope="col">Bulgu</th>
              <th scope="col">Şirket</th>
              <th scope="col">Dönem</th>
              <th scope="col" className="statement-amount">
                Büyüklük
              </th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>
                  <Link href={`/bulgular/${encodeURIComponent(item.id)}`}>{item.title}</Link>
                  <p className="muted">{item.headline}</p>
                </td>
                <td>
                  <Link href={`/sirketler/${encodeURIComponent(item.company_code)}`}>{item.company_code}</Link>
                </td>
                <td>{quarterLabel(`${item.year}-${item.quarter}`)}</td>
                <td className="statement-amount">{formatValue(item.size)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {data && (query.cursor || data.next_cursor) && (
        <nav className="button-row" aria-label="Sayfalar">
          {query.cursor && (
            <Link href={findingListHref({ ...query, cursor: undefined })} className="button">
              İlk sayfa
            </Link>
          )}
          {data.next_cursor && (
            <Link href={findingListHref({ ...query, cursor: data.next_cursor })} className="button">
              Sonraki sayfa
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
