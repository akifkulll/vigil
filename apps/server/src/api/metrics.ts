/**
 * `GET /v1/companies/{code}/metrics?period=&version=` (#221): a report's metrics (#184, `metrics` and `metric_inputs`)
 * as Values. A computed metric carries its calculation: each input with the cell it was read from, then the formula.
 * A metric that cannot be computed carries its reason and what data would be needed (#65).
 *
 * The report is chosen by `period` (`YYYY-Q`, the latest by default) and `version` (docs/API.md "Version selection"):
 * `latest` is the most recent report of that period, `first` the earliest, `report:{id}` one report of the company.
 * Reports are ordered as in docs/SCHEMA.md: report period, then publication time, then document id.
 */
import type {
  Calculation,
  CalculationStep,
  Metric,
  MetricsResponse,
  Period,
  ReasonCode,
  Unit,
  Value,
} from "@vigil/api-types";
import { INPUT_NAMES_TR } from "@vigil/core";
import { type Database, rows } from "../db.ts";
import { ApiError, type Routes } from "./app.ts";
import { findCompanyCode } from "./companies.ts";
import { factValue, loadFacts, loadReportMeta, type ReportMeta, type StoredFact } from "./reports.ts";
import { invalidRequest, parseCompanyCode, parseOptionalQuarterParam, parseVersionSelector } from "./validation.ts";

/** Turkish names of the metrics, in the order the API lists them. */
export const METRIC_LABELS: Readonly<Record<string, string>> = {
  gross_margin: "Brüt marj",
  gross_margin_change: "Brüt marj değişimi",
  ebitda_a: "FAVÖK (tanım A)",
  ebitda_b: "FAVÖK (tanım B)",
  ebitda_b_minus_a: "FAVÖK farkı (B − A)",
  ebitda_a_ttm: "Son 12 ay FAVÖK (tanım A)",
  fcf: "Serbest nakit akışı",
  cfo_to_ebitda: "İşletme nakit akışı / FAVÖK",
  capex_to_d_and_a: "Yatırım harcaması / amortisman",
  accrual_ratio: "Tahakkuk oranı",
  current_ratio: "Cari oran",
  quick_ratio: "Likidite oranı",
  cash_ratio: "Nakit oranı",
  net_debt: "Net borç",
  net_debt_to_equity: "Net borç / özkaynak",
  net_debt_to_ebitda: "Net borç / FAVÖK",
  liabilities_to_assets: "Yükümlülük / varlık",
};

const ORDER = Object.keys(METRIC_LABELS);
const PERIOD_ORDER = ["cumulative", "three_month", "ttm", "point_in_time"];

/** `2026-06-30` -> `30.06.2026`. */
const trDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

function metricPeriod(type: string, start: string | null, end: string): Period {
  const range = start === null ? trDate(end) : `${trDate(start)} - ${trDate(end)}`;
  const label =
    type === "point_in_time"
      ? trDate(end)
      : type === "three_month"
        ? `3 Aylık ${range}`
        : type === "ttm"
          ? `Son 12 Ay ${range}`
          : range;
  return { start, end, type: type as Period["type"], label, currency_part: "total" };
}

interface ChosenReport {
  disclosure_id: bigint;
  year: number;
  quarter: number;
}

/** The company's reports, newest first (docs/SCHEMA.md order). */
async function companyReports(db: Database, company: string): Promise<ChosenReport[]> {
  const found = await rows(
    db,
    `SELECT disclosure_id, year, quarter FROM reports WHERE company_code = $1
     ORDER BY year DESC, quarter DESC, published_at DESC NULLS LAST, disclosure_id DESC`,
    [company],
  );
  return found.map((r) => ({
    disclosure_id: BigInt(String(r.disclosure_id)),
    year: Number(r.year),
    quarter: Number(r.quarter),
  }));
}

/** Source facts of one report, by `row|column`, with the report's metadata; read once per report. */
class Sources {
  private readonly cache = new Map<string, Promise<{ meta: ReportMeta; facts: Map<string, StoredFact> }>>();
  constructor(private readonly db: Database) {}

  async value(disclosureId: string, row: string, column: string): Promise<Value | undefined> {
    let entry = this.cache.get(disclosureId);
    if (entry === undefined) {
      entry = (async () => {
        const meta = await loadReportMeta(this.db, disclosureId);
        const facts = new Map<string, StoredFact>();
        for (const f of await loadFacts(this.db, BigInt(disclosureId))) facts.set(`${f.row_id}|${f.column_class}`, f);
        return { meta, facts };
      })();
      this.cache.set(disclosureId, entry);
    }
    const { meta, facts } = await entry;
    const f = facts.get(`${row}|${column}`);
    return f === undefined ? undefined : factValue(meta, f);
  }
}

async function inputStep(sources: Sources, i: Record<string, unknown>): Promise<CalculationStep> {
  const id = String(i.input_code);
  const label = INPUT_NAMES_TR[id] ?? id;
  const unit = String(i.unit) as Unit;
  const status = String(i.status);
  if (status === "ok") {
    const read =
      i.source_disclosure_id === null
        ? undefined
        : await sources.value(String(i.source_disclosure_id), String(i.source_row_id), String(i.source_column_class));
    // The stored value is the one the metric used (a CPI-adjusted TTM input differs from the cell); the cell is its
    // source.
    const value: Value =
      read?.status === "ok"
        ? { ...read, value: String(i.value), unit }
        : { status: "ok", value: String(i.value), unit };
    return { id, label, value };
  }
  if (status === "not_reported") return { id, label, value: { status: "not_reported", value: null, unit } };
  return {
    id,
    label,
    value: {
      status: "not_computable",
      value: null,
      unit,
      reason: { code: "missing_input", message: `${label} hesaplanamadı.`, needs: [id] },
    },
  };
}

export function metricRoutes(db: Database): Routes {
  return (v1) => {
    v1.get("/companies/:code/metrics", async (c) => {
      const company = await findCompanyCode(db, parseCompanyCode(c.req.param("code")));
      const period = parseOptionalQuarterParam(c.req.query("period"), "period");
      const version = parseVersionSelector(c.req.query("version"));

      const reports = await companyReports(db, company);
      let chosen: ChosenReport | undefined;
      if (version.startsWith("report:")) {
        const documentId = version.slice("report:".length);
        chosen = reports.find((r) => r.disclosure_id === BigInt(documentId));
        if (chosen === undefined) {
          throw new ApiError("not_found", `${company} şirketinin ${documentId} numaralı raporu yok.`, {
            code: company,
            document_id: documentId,
          });
        }
        if (period !== undefined && (chosen.year !== period.year || chosen.quarter !== period.quarter)) {
          invalidRequest("period", `${documentId} numaralı rapor ${period.value} dönemine ait değil.`);
        }
      } else {
        const target = period ?? reports[0];
        const inPeriod = reports.filter((r) => r.year === target?.year && r.quarter === target?.quarter);
        chosen = version === "first" ? inPeriod.at(-1) : inPeriod[0];
        if (chosen === undefined) {
          throw new ApiError("not_found", `${company} için ${period?.value ?? ""} döneminde rapor yok.`.trim(), {
            code: company,
            ...(period ? { period: period.value } : {}),
          });
        }
      }

      const id = chosen.disclosure_id;
      const metricRows = await rows(
        db,
        `SELECT metric_code, period_type, strftime(period_start, '%Y-%m-%d') AS period_start,
                strftime(period_end, '%Y-%m-%d') AS period_end, status, value, unit, reason_code, reason_message,
                needs, formula, definition_version
         FROM metrics WHERE disclosure_id = $1`,
        [id],
      );
      const inputRows = await rows(
        db,
        `SELECT metric_code, period_type, strftime(period_end, '%Y-%m-%d') AS period_end, input_code, status, value,
                unit, source_disclosure_id::VARCHAR AS source_disclosure_id, source_row_id, source_column_class
         FROM metric_inputs WHERE disclosure_id = $1 ORDER BY position`,
        [id],
      );

      const sources = new Sources(db);
      const rank = (code: string) => (ORDER.includes(code) ? ORDER.indexOf(code) : ORDER.length);
      metricRows.sort(
        (a, b) =>
          rank(String(a.metric_code)) - rank(String(b.metric_code)) ||
          String(a.metric_code).localeCompare(String(b.metric_code)) ||
          PERIOD_ORDER.indexOf(String(a.period_type)) - PERIOD_ORDER.indexOf(String(b.period_type)) ||
          String(b.period_end).localeCompare(String(a.period_end)),
      );

      const metrics: Metric[] = [];
      for (const m of metricRows) {
        const code = String(m.metric_code);
        const unit = String(m.unit) as Unit;
        const status = String(m.status);
        const period = metricPeriod(String(m.period_type), m.period_start as string | null, String(m.period_end));
        const inputs = inputRows.filter(
          (i) => i.metric_code === code && i.period_type === m.period_type && i.period_end === m.period_end,
        );
        const formula = m.formula === null ? "" : String(m.formula);
        let calculation: Calculation | undefined;
        if (formula !== "" || inputs.length > 0) {
          const steps: CalculationStep[] = [];
          for (const i of inputs) steps.push(await inputStep(sources, i));
          if (status === "ok")
            steps.push({ id: "result", label: METRIC_LABELS[code] ?? code, formula, result: String(m.value) });
          calculation = {
            formula,
            definition: { id: code, version: String(m.definition_version), url: `/methodology/${code}` },
            steps,
          };
        }

        let value: Value;
        if (status === "ok") {
          value = { status: "ok", value: String(m.value), unit, period, ...(calculation ? { calculation } : {}) };
        } else if (status === "not_computable") {
          value = {
            status: "not_computable",
            value: null,
            unit,
            period,
            reason: {
              code: String(m.reason_code) as ReasonCode,
              message: String(m.reason_message ?? ""),
              needs: Array.isArray(m.needs) ? m.needs.map(String) : [],
            },
            ...(calculation ? { calculation } : {}),
          };
        } else {
          value = { status: "not_reported", value: null, unit, period };
        }
        metrics.push({ id: code, label: METRIC_LABELS[code] ?? code, value });
      }

      const periodEnd =
        metricRows
          .map((m) => String(m.period_end))
          .sort()
          .at(-1) ?? null;
      const body: MetricsResponse = {
        company_code: company,
        document_id: String(id),
        year: chosen.year,
        quarter: chosen.quarter,
        period_end: periodEnd,
        metrics,
      };
      return c.json(body);
    });
  };
}
