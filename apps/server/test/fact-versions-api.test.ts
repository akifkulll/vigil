/**
 * `GET /v1/companies/{code}/facts/{row}/versions` (#222, decision 0002): "first reported vs corrected" for one line
 * item. The fixtures are a 2026/2 report and its correction (same company and quarter, published three days later,
 * revenue changed), and a 2026/3 report that carries the same balance-sheet date as a comparative.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorResponse, FactVersionsResponse } from "@vigil/api-types";
import { factVersionRoutes } from "../src/api/fact-versions.ts";
import { type ApiHarness, apiHarness } from "./api-harness.ts";
import { type FixtureFiling, GENERAL } from "./fixtures/index.ts";

const INCOME_Q2 = [
  "Cari Dönem <br>01.01.2026 - 30.06.2026",
  "Önceki Dönem <br>01.01.2025 - 30.06.2025",
  "Cari Dönem 3 Aylık <br>01.04.2026 - 30.06.2026",
  "Önceki Dönem 3 Aylık <br>01.04.2025 - 30.06.2025",
];
const REVENUE = "general_role_310003-row-3";
const CASH = "general_role_210015-row-4";

const income = (cumulative: number, threeMonth: number) => ({
  role: "310003",
  headers: INCOME_Q2,
  rows: [{ row: 3, label: "Hasılat", values: { 4: cumulative, 5: 800_000, 6: threeMonth, 7: 420_000 } }],
});
const cash = (headers: string[], current: number, prior: number) => ({
  role: "210015",
  headers,
  rows: [{ row: 4, label: "Nakit ve Nakit Benzerleri", values: { 4: current, 5: prior } }],
});

const ORIGINAL: FixtureFiling = {
  ...GENERAL,
  ticker: "TSTVR",
  disclosureId: 9_200_001,
  published: "17.08.2026 19:05:18",
  tables: [
    income(1_000_000, 550_000),
    cash(["Cari Dönem <br>30.06.2026", "Önceki Dönem <br>31.12.2025"], 120_000, 100_000),
  ],
};
/** The correction: same quarter, published later, cumulative revenue changed; the 3-month figure is unchanged. */
const CORRECTED: FixtureFiling = {
  ...ORIGINAL,
  disclosureId: 9_200_002,
  published: "20.08.2026 10:00:00",
  tables: [
    income(1_050_000, 550_000),
    cash(["Cari Dönem <br>30.06.2026", "Önceki Dönem <br>31.12.2025"], 120_000, 100_000),
  ],
};
/** Q3 carries the 31.12.2025 cash as its comparative, restated. */
const NEXT: FixtureFiling = {
  ...ORIGINAL,
  disclosureId: 9_200_003,
  quarter: 3,
  published: "10.11.2026 18:00:00",
  tables: [cash(["Cari Dönem <br>30.09.2026", "Önceki Dönem <br>31.12.2025"], 130_000, 104_000)],
};

let api: ApiHarness;
beforeAll(async () => {
  api = await apiHarness({ filings: [ORIGINAL, CORRECTED, NEXT], routes: (db) => [factVersionRoutes(db)] });
});
afterAll(() => api.close());

const versions = (row: string, query: string) =>
  api.get<FactVersionsResponse>(`/v1/companies/TSTVR/facts/${row}/versions?${query}`);

describe("a corrected value shows both versions", () => {
  test("cumulative revenue: first reported 1,000,000, corrected 1,050,000, in publication order", async () => {
    const r = await versions(REVENUE, "period_end=2026-06-30&period_start=2026-01-01");
    expect(r.status).toBe(200);
    expect(r.body.company_code).toBe("TSTVR");
    expect(r.body.row).toBe(REVENUE);
    expect(r.body.period).toMatchObject({ start: "2026-01-01", end: "2026-06-30", type: "cumulative" });
    expect(r.body.versions.map((v) => [v.version_no, v.value.value, v.report.document_id])).toEqual([
      [1, "1000000", "9200001"],
      [2, "1050000", "9200002"],
    ]);
    expect(r.body.versions.map((v) => v.report.published_at)).toEqual(["2026-08-17T16:05:18Z", "2026-08-20T07:00:00Z"]);
  });

  test("each version leads back to its own filing", async () => {
    const r = await versions(REVENUE, "period_end=2026-06-30&period_start=2026-01-01");
    for (const v of r.body.versions) {
      expect(v.value.status).toBe("ok");
      if (v.value.status !== "ok") continue;
      expect(v.value.source?.document_id).toBe(v.report.document_id);
      expect(v.value.source?.row).toBe(REVENUE);
      expect(v.value.source?.column).toBe("col-order-class-4");
    }
  });

  test("an unchanged figure is still one version per report, with the same value", async () => {
    const r = await versions(REVENUE, "period_end=2026-06-30&period_start=2026-04-01");
    expect(r.body.period.type).toBe("three_month");
    expect(r.body.versions.map((v) => v.value.value)).toEqual(["550000", "550000"]);
  });

  test("a comparative restated in a later quarter is a later version of the same date", async () => {
    const r = await versions(CASH, "period_end=2025-12-31");
    expect(r.body.period.type).toBe("point_in_time");
    expect(r.body.versions.map((v) => [v.value.value, v.report.quarter])).toEqual([
      ["100000", 2],
      ["100000", 2],
      ["104000", 3],
    ]);
  });
});

describe("choosing the period", () => {
  test("without period_end, the latest period the item has", async () => {
    const r = await versions(CASH, "");
    expect(r.body.period.end).toBe("2026-09-30");
    expect(r.body.versions).toHaveLength(1);
  });

  test("two periods ending the same day and no period_start: the choices, not a guess", async () => {
    const e = await api.getError(`/v1/companies/TSTVR/facts/${REVENUE}/versions?period_end=2026-06-30`, 400);
    expect(e.code).toBe("invalid_request");
    expect(e.details.parameter).toBe("period_start");
    expect(e.details.choices).toEqual([
      { consolidation: "consolidated", period_start: "2026-01-01", period_end: "2026-06-30" },
      { consolidation: "consolidated", period_start: "2026-04-01", period_end: "2026-06-30" },
    ]);
  });

  test("any ticker of the company finds it, as on the other company endpoints", async () => {
    expect((await api.get(`/v1/companies/tstvr/facts/${CASH}/versions?period_end=2025-12-31`)).status).toBe(200);
  });
});

describe("errors", () => {
  test.each([
    ["an unknown company", `/v1/companies/NOPE/facts/${CASH}/versions`, 404],
    ["a row the company never filed", "/v1/companies/TSTVR/facts/general_role_310003-row-99/versions", 404],
    ["a period with no value", `/v1/companies/TSTVR/facts/${CASH}/versions?period_end=2020-12-31`, 404],
    ["a malformed row", "/v1/companies/TSTVR/facts/row-3/versions", 400],
    ["a malformed date", `/v1/companies/TSTVR/facts/${CASH}/versions?period_end=31.12.2025`, 400],
    ["an unknown currency part", `/v1/companies/TSTVR/facts/${CASH}/versions?currency_part=usd`, 400],
  ])("%s", async (_, path, status) => {
    const r = await api.get<ErrorResponse>(path);
    expect(r.status).toBe(status);
    expect(r.body.error.code).toBe(status === 404 ? "not_found" : "invalid_request");
  });

  test("no request ended in an internal error", () => {
    expect(api.internalErrors).toEqual([]);
  });
});
