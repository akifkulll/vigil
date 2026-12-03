/**
 * `GET /v1/companies/{code}/facts/{row}/versions` (#222, decision 0002): every version of one line item for one
 * period, "first reported" to "latest", with the report each version comes from. The numbering is the
 * `fact_versions` view's (report period, then publication time, then document id; `docs/SCHEMA.md`), so the API and
 * the `version=first|latest` selection of the other endpoints agree.
 *
 * One line item can have several periods ending on the same day (a Q2 report's cumulative and 3-month columns) and,
 * for a company that files both, a consolidated and a standalone report. When the query does not say which, the
 * answer is `invalid_request` listing the choices, never a guess.
 */
import type { Consolidation, CurrencyPart, FactVersion, FactVersionsResponse, Period } from "@vigil/api-types";
import { type Database, rows } from "../db.ts";
import { ApiError, type Routes } from "./app.ts";
import { findCompanyCode } from "./companies.ts";
import { factPeriod, factValue, loadReportMeta, type ReportMeta, type StoredFact } from "./reports.ts";
import { invalidRequest, parseCompanyCode, parseOptionalEnumParam, parseOptionalIsoDateParam } from "./validation.ts";

/** A statement row as the API names it: `general_role_310003-row-5`. */
const ROW_RE = /^[a-z]+_role_\d+-row-\d+$/;
const CURRENCY_PARTS: readonly CurrencyPart[] = ["total", "tp", "yp"];
const CONSOLIDATIONS: readonly Consolidation[] = ["consolidated", "solo"];

interface VersionRow {
  disclosure_id: string;
  version_no: number;
  fact: StoredFact;
}

interface Candidate {
  consolidation: Consolidation;
  period_start: string | null;
  period_end: string;
}

const keyOf = (c: Candidate) => `${c.consolidation}|${c.period_start ?? ""}|${c.period_end}`;

async function versionRows(db: Database, company: string, row: string, currency: CurrencyPart): Promise<VersionRow[]> {
  const found = await rows(
    db,
    `SELECT v.disclosure_id::VARCHAR AS disclosure_id, v.version_no,
            f.row_id, f.column_class, f.role_code, f.label_tr, f.period_type, f.period_label, f.is_comparative,
            strftime(f.period_start, '%Y-%m-%d') AS period_start,
            strftime(f.period_end, '%Y-%m-%d') AS period_end,
            f.raw_value::VARCHAR AS raw_value, f.scale_unit, f.normalized_value_tl::VARCHAR AS normalized_value_tl
     FROM fact_versions v
     JOIN facts f ON f.disclosure_id = v.disclosure_id AND f.row_id = v.row_id AND f.column_class = v.column_class
     WHERE v.company_code = $1 AND v.row_id = $2 AND v.currency_part = $3
     ORDER BY v.period_end, v.period_start NULLS FIRST, v.version_no, f.column_class`,
    [company, row, currency.toUpperCase()],
  );
  return found.map((r) => ({
    disclosure_id: String(r.disclosure_id),
    version_no: Number(r.version_no),
    fact: {
      row_id: String(r.row_id),
      column_class: String(r.column_class),
      role_code: String(r.role_code),
      label_tr: String(r.label_tr),
      period_type: String(r.period_type),
      period_label: String(r.period_label),
      is_comparative: Boolean(r.is_comparative),
      period_start: r.period_start === null ? null : String(r.period_start),
      period_end: r.period_end === null ? null : String(r.period_end),
      raw_value: BigInt(String(r.raw_value)),
      scale_unit: String(r.scale_unit),
      normalized_value_tl: BigInt(String(r.normalized_value_tl)),
    },
  }));
}

export function factVersionRoutes(db: Database): Routes {
  return (v1) => {
    v1.get("/companies/:code/facts/:row/versions", async (c) => {
      const company = await findCompanyCode(db, parseCompanyCode(c.req.param("code")));
      const row = c.req.param("row");
      if (!ROW_RE.test(row)) invalidRequest("row", `Geçersiz satır: ${row}. Örnek: general_role_310003-row-5.`);
      const periodEnd = parseOptionalIsoDateParam(c.req.query("period_end"), "period_end");
      const periodStart = parseOptionalIsoDateParam(c.req.query("period_start"), "period_start");
      const currency = parseOptionalEnumParam(c.req.query("currency_part"), "currency_part", CURRENCY_PARTS) ?? "total";
      const consolidation = parseOptionalEnumParam(c.req.query("consolidation"), "consolidation", CONSOLIDATIONS);

      const found = await versionRows(db, company, row, currency);
      if (found.length === 0) {
        throw new ApiError("not_found", `${company} şirketinin raporlarında ${row} satırı yok.`, {
          code: company,
          row,
        });
      }

      const metas = new Map<string, ReportMeta>();
      const metaOf = async (id: string) => {
        let meta = metas.get(id);
        if (meta === undefined) {
          meta = await loadReportMeta(db, id);
          metas.set(id, meta);
        }
        return meta;
      };
      const candidates: (VersionRow & Candidate)[] = [];
      for (const r of found) {
        const meta = await metaOf(r.disclosure_id);
        candidates.push({
          ...r,
          consolidation: meta.consolidation,
          period_start: r.fact.period_start,
          period_end: r.fact.period_end as string,
        });
      }

      // Without period_end, the latest period the line item has.
      const end =
        periodEnd ??
        candidates
          .map((x) => x.period_end)
          .sort()
          .at(-1);
      const matching = candidates.filter(
        (x) =>
          x.period_end === end &&
          (periodStart === undefined || x.period_start === periodStart) &&
          (consolidation === undefined || x.consolidation === consolidation),
      );
      if (matching.length === 0) {
        throw new ApiError("not_found", `${row} satırının bu dönem için değeri yok.`, {
          code: company,
          row,
          period_end: end,
          ...(periodStart ? { period_start: periodStart } : {}),
        });
      }

      const choices = [...new Map(matching.map((x) => [keyOf(x), x])).values()].map(
        ({ consolidation: k, period_start, period_end }): Candidate => ({ consolidation: k, period_start, period_end }),
      );
      if (choices.length > 1) {
        const parameter = new Set(choices.map((x) => x.consolidation)).size > 1 ? "consolidation" : "period_start";
        invalidRequest(parameter, `Bu satırın ${end} tarihinde biten birden fazla dönemi var; ${parameter} seçin.`, {
          choices,
        });
      }

      // One row per version: a report carrying the item in two columns is still one version.
      const versions: FactVersion[] = [];
      for (const x of matching) {
        if (versions.some((v) => v.version_no === x.version_no)) continue;
        const meta = await metaOf(x.disclosure_id);
        versions.push({
          version_no: x.version_no,
          value: factValue(meta, x.fact),
          report: {
            document_id: meta.document_id,
            year: meta.year,
            quarter: meta.quarter,
            published_at: meta.published_at,
          },
        });
      }
      const first = matching[0] as VersionRow & Candidate;
      const response: FactVersionsResponse = {
        company_code: company,
        row,
        period: factPeriod(first.fact) as Period,
        versions,
      };
      return c.json(response);
    });
  };
}
