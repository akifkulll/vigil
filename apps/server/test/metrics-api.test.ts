/**
 * `GET /v1/companies/{code}/metrics` (#221). The filings are written by hand so every metric is known:
 *
 * - 2026/2, first filing (thousand TL): cash 100, inventories 200, current assets 600, current liabilities 400, so
 *   current ratio 600 / 400 = 1.5, quick ratio (600 − 200) / 400 = 1, cash ratio 100 / 400 = 0.25. Revenue 1.000 and
 *   gross profit 250 for the half year: gross margin 0.25.
 * - 2026/2, a later filing of the same period: current liabilities 500, so current ratio 1.2.
 * - 2026/1: current assets 300 over 300, current ratio 1.
 * - A bank: its ratios are not applicable.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorResponse, Metric, MetricsResponse } from "@vigil/api-types";
import { metricRoutes } from "../src/api/metrics.ts";
import { type ApiHarness, apiHarness } from "./api-harness.ts";
import { BANK, type FixtureFiling } from "./fixtures/index.ts";

const BALANCE = ["Cari Dönem <br>30.06.2026", "Önceki Dönem <br>31.12.2025"];
const H1 = ["Cari Dönem <br>01.01.2026 - 30.06.2026", "Önceki Dönem <br>01.01.2025 - 30.06.2025"];

const FIRST: FixtureFiling = {
  ticker: "TSTMT",
  disclosureId: 9_000_050,
  year: 2026,
  quarter: 2,
  family: "general",
  unit: "1.000 TL",
  multiplier: 1_000n,
  consolidation: "Konsolide",
  published: "17.08.2026 19:05:18",
  tables: [
    {
      role: "210015",
      headers: BALANCE,
      rows: [
        { row: 4, label: "Nakit ve Nakit Benzerleri", values: { 4: 100 } },
        { row: 40, label: "Stoklar", values: { 4: 200 } },
        { row: 55, label: "TOPLAM DÖNEN VARLIKLAR", values: { 4: 600 } },
        { row: 191, label: "TOPLAM KISA VADELİ YÜKÜMLÜLÜKLER", values: { 4: 400 } },
      ],
    },
    {
      role: "310003",
      headers: H1,
      rows: [
        { row: 3, label: "Hasılat", values: { 4: 1_000 } },
        { row: 31, label: "BRÜT KAR (ZARAR)", values: { 4: 250 } },
      ],
    },
  ],
};

const LATER: FixtureFiling = {
  ...FIRST,
  disclosureId: 9_000_051,
  published: "20.08.2026 10:00:00",
  tables: [
    {
      role: "210015",
      headers: BALANCE,
      rows: [
        { row: 55, label: "TOPLAM DÖNEN VARLIKLAR", values: { 4: 600 } },
        { row: 191, label: "TOPLAM KISA VADELİ YÜKÜMLÜLÜKLER", values: { 4: 500 } },
      ],
    },
  ],
};

const Q1: FixtureFiling = {
  ...FIRST,
  disclosureId: 9_000_049,
  quarter: 1,
  published: "10.05.2026 10:00:00",
  tables: [
    {
      role: "210015",
      headers: ["Cari Dönem <br>31.03.2026", "Önceki Dönem <br>31.12.2025"],
      rows: [
        { row: 55, label: "TOPLAM DÖNEN VARLIKLAR", values: { 4: 300 } },
        { row: 191, label: "TOPLAM KISA VADELİ YÜKÜMLÜLÜKLER", values: { 4: 300 } },
      ],
    },
  ],
};

let api: ApiHarness;
beforeAll(async () => {
  api = await apiHarness({ filings: [Q1, FIRST, LATER, BANK], routes: (db) => [metricRoutes(db)] });
});
afterAll(() => api.close());

async function metrics(path: string): Promise<MetricsResponse> {
  const r = await api.get<MetricsResponse>(path);
  expect(r.status).toBe(200);
  return r.body;
}

const metric = (r: MetricsResponse, id: string, type = "point_in_time") =>
  r.metrics.find((m) => m.id === id && m.value.period?.type === type) as Metric;
const shownOf = (m: Metric | undefined) => (m?.value.status === "ok" ? m.value.value : m?.value.status);

describe("choosing the report", () => {
  test("by default: the latest filing of the latest period", async () => {
    const r = await metrics("/v1/companies/TSTMT/metrics");
    expect([r.company_code, r.document_id, r.year, r.quarter, r.period_end]).toEqual([
      "TSTMT",
      "9000051",
      2026,
      2,
      "2026-06-30",
    ]);
    expect(shownOf(metric(r, "current_ratio"))).toBe("1.2");
  });

  test("version=first: the first filing of the period", async () => {
    const r = await metrics("/v1/companies/TSTMT/metrics?version=first");
    expect(r.document_id).toBe("9000050");
    expect(shownOf(metric(r, "current_ratio"))).toBe("1.5");
  });

  test("period=2026-1 and version=report:{id}", async () => {
    const q1 = await metrics("/v1/companies/TSTMT/metrics?period=2026-1");
    expect([q1.document_id, q1.period_end, shownOf(metric(q1, "current_ratio"))]).toEqual([
      "9000049",
      "2026-03-31",
      "1",
    ]);
    const one = await metrics("/v1/companies/TSTMT/metrics?version=report:9000050&period=2026-2");
    expect(one.document_id).toBe("9000050");
  });
});

describe("values", () => {
  test("ratios of the first filing", async () => {
    const r = await metrics("/v1/companies/TSTMT/metrics?version=first");
    expect(["current_ratio", "quick_ratio", "cash_ratio"].map((id) => shownOf(metric(r, id)))).toEqual([
      "1.5",
      "1",
      "0.25",
    ]);
    const margin = metric(r, "gross_margin", "cumulative");
    expect([margin.label, shownOf(margin), margin.value.period?.start, margin.value.period?.end]).toEqual([
      "Brüt marj",
      "0.25",
      "2026-01-01",
      "2026-06-30",
    ]);
  });

  test("a computed metric has its calculation: inputs with sources, then the result", async () => {
    const r = await metrics("/v1/companies/TSTMT/metrics?version=first");
    const m = metric(r, "current_ratio");
    if (m.value.status !== "ok" || m.value.calculation === undefined) throw new Error("expected a calculation");
    const { formula, definition, steps } = m.value.calculation;
    expect([formula, definition.id, definition.url]).toEqual([
      "current_assets / current_liabilities",
      "current_ratio",
      "/methodology/current_ratio",
    ]);
    expect(steps.map((s) => s.id)).toEqual(["current_assets", "current_liabilities", "result"]);
    const first = steps[0];
    if (first === undefined || !("value" in first) || first.value.status !== "ok") throw new Error("expected a value");
    expect([first.label, first.value.value, first.value.unit]).toEqual(["Dönen varlıklar", "600000", "TRY"]);
    expect(first.value.source).toMatchObject({
      document_id: "9000050",
      row: "general_role_210015-row-55",
      column: "col-order-class-4",
      shown_value: "600",
      scale: "1.000 TL",
    });
    expect(steps[2]).toEqual({ id: "result", label: "Cari oran", formula, result: "1.5" });
  });

  test("not computable: the reason and what is needed", async () => {
    // The later filing has no cash row: the cash ratio cannot be computed.
    const r = await metrics("/v1/companies/TSTMT/metrics");
    const v = metric(r, "cash_ratio").value;
    if (v.status !== "not_computable") throw new Error(`expected not computable, got ${v.status}`);
    expect([v.value, v.reason.code, v.reason.needs]).toEqual([null, "missing_input", ["cash"]]);
    expect(v.reason.message.length).toBeGreaterThan(0);
  });

  test("a bank: the ratios are not applicable, with a reason", async () => {
    const r = await metrics("/v1/companies/TSTBN/metrics");
    const v = metric(r, "current_ratio").value;
    expect(v.status === "not_computable" && v.reason.code).toBe("not_applicable");
  });

  test("metrics are listed in a fixed order", async () => {
    const r = await metrics("/v1/companies/TSTMT/metrics?version=first");
    const ids = [...new Set(r.metrics.map((m) => m.id))];
    expect(ids.indexOf("gross_margin")).toBeLessThan(ids.indexOf("current_ratio"));
    expect(ids.indexOf("current_ratio")).toBeLessThan(ids.indexOf("quick_ratio"));
  });
});

describe("errors", () => {
  test.each([
    ["/v1/companies/NOPE/metrics", 404, "not_found"],
    ["/v1/companies/TSTMT/metrics?period=2025-4", 404, "not_found"],
    ["/v1/companies/TSTMT/metrics?version=report:9000001", 404, "not_found"],
    ["/v1/companies/TSTMT/metrics?version=report:9000050&period=2026-1", 400, "invalid_request"],
    ["/v1/companies/TSTMT/metrics?period=2026", 400, "invalid_request"],
    ["/v1/companies/TSTMT/metrics?version=newest", 400, "invalid_request"],
  ])("%s -> %i %s", async (path, status, code) => {
    const r = await api.get<ErrorResponse>(path);
    expect([r.status, r.body.error.code as string]).toEqual([status, code]);
  });
});
