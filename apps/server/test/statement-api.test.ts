/**
 * `GET /v1/reports/{document_id}/statements/{statement}` (#220). The filing below is written by hand, so every row,
 * column and value is known: thousand TL, values × 1.000 give TL.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ErrorResponse, Statement, Value } from "@vigil/api-types";
import { statementRoutes } from "../src/api/statements.ts";
import { type ApiHarness, apiHarness } from "./api-harness.ts";
import type { FixtureFiling } from "./fixtures/index.ts";

const INCOME = [
  "Cari Dönem <br>01.01.2026 - 30.06.2026",
  "Önceki Dönem <br>01.01.2025 - 30.06.2025",
  "Cari Dönem 3 Aylık <br>01.04.2026 - 30.06.2026",
  "Önceki Dönem 3 Aylık <br>01.04.2025 - 30.06.2025",
];

const FILING: FixtureFiling = {
  ticker: "TSTST",
  disclosureId: 9_000_040,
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
      headers: ["Cari Dönem <br>30.06.2026", "Önceki Dönem <br>31.12.2025"],
      rows: [
        { row: 4, label: "Nakit ve Nakit Benzerleri", values: { 4: 120, 5: 100 } },
        { row: 55, label: "TOPLAM DÖNEN VARLIKLAR", values: { 4: 400, 5: 300 } },
        { row: 129, label: "TOPLAM VARLIKLAR", values: { 4: 1_000, 5: 900 } },
      ],
    },
    {
      role: "310003",
      headers: INCOME,
      rows: [
        // Row 5 comes first in the file on purpose: rows are ordered by number, not by file order.
        { row: 5, label: "TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)", values: { 4: 300, 5: 200, 6: 160, 7: 90 } },
        { row: 3, label: "Hasılat", values: { 4: 1_000, 5: 800, 6: 520, 7: 400 } },
        // No 3-month value this year.
        { row: 4, label: "Satışların Maliyeti", values: { 4: -700, 5: -600, 7: -310 } },
      ],
    },
    {
      role: "520003",
      headers: ["Cari Dönem <br>01.01.2026 - 30.06.2026", "Önceki Dönem <br>01.01.2025 - 30.06.2025"],
      rows: [{ row: 2, label: "İşletme Faaliyetlerinden Nakit Akışları", values: { 4: 50, 5: -20 } }],
    },
  ],
};

let api: ApiHarness;
beforeAll(async () => {
  api = await apiHarness({ filings: [FILING], routes: (db) => [statementRoutes(db)] });
});
afterAll(() => api.close());

async function statement(name: string, query = ""): Promise<Statement> {
  const r = await api.get<Statement>(`/v1/reports/9000040/statements/${name}${query}`);
  expect(r.status).toBe(200);
  return r.body;
}

const value = (s: Statement, row: number, column: number): Value | undefined =>
  s.rows.find((r) => r.row.endsWith(`-row-${row}`))?.values[`col-order-class-${column}`];
const shown = (v: Value | undefined) => (v?.status === "ok" ? v.value : v?.status);

describe("income statement", () => {
  test("cumulative by default: the cumulative columns, rows in row order", async () => {
    const s = await statement("income_statement");
    expect([s.document_id, s.statement]).toEqual(["9000040", "income_statement"]);
    expect(s.columns.map((c) => [c.id, c.period.type, c.period.start, c.period.end, c.comparative])).toEqual([
      ["col-order-class-4", "cumulative", "2026-01-01", "2026-06-30", false],
      ["col-order-class-5", "cumulative", "2025-01-01", "2025-06-30", true],
    ]);
    expect(s.rows.map((r) => [r.row, r.label, r.level, r.subtotal])).toEqual([
      ["general_role_310003-row-3", "Hasılat", 1, false],
      ["general_role_310003-row-4", "Satışların Maliyeti", 1, false],
      ["general_role_310003-row-5", "TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)", 0, true],
    ]);
    expect([shown(value(s, 3, 4)), shown(value(s, 4, 4)), shown(value(s, 5, 5))]).toEqual([
      "1000000",
      "-700000",
      "200000",
    ]);
  });

  test("three_month: the 3-month columns as filed; an empty cell is not_reported", async () => {
    const s = await statement("income_statement", "?view=three_month");
    expect(s.columns.map((c) => [c.id, c.period.type, c.period.start])).toEqual([
      ["col-order-class-6", "three_month", "2026-04-01"],
      ["col-order-class-7", "three_month", "2025-04-01"],
    ]);
    expect([shown(value(s, 3, 6)), shown(value(s, 5, 6)), shown(value(s, 4, 7))]).toEqual([
      "520000",
      "160000",
      "-310000",
    ]);
    expect(value(s, 4, 6)).toEqual({
      status: "not_reported",
      value: null,
      unit: "TRY",
      period: s.columns[0]?.period,
    } as Value);
  });

  test("every value read from the filing has its source cell", async () => {
    const s = await statement("income_statement");
    const v = value(s, 3, 4);
    expect(v?.status === "ok" && v.source).toMatchObject({
      system: "KAP",
      document_id: "9000040",
      company_code: "TSTST",
      table: "general_role_310003",
      row: "general_role_310003-row-3",
      row_label: "Hasılat",
      column: "col-order-class-4",
      shown_value: "1.000",
      scale: "1.000 TL",
      url: "https://www.kap.org.tr/tr/Bildirim/9000040",
    });
    for (const r of s.rows)
      for (const x of Object.values(r.values)) if (x.status === "ok") expect(x.source?.row).toBe(r.row);
  });
});

describe("other statements", () => {
  test("balance sheet: points in time, totals in capitals are subtotals", async () => {
    const s = await statement("balance_sheet");
    expect(s.columns.map((c) => [c.period.type, c.period.end, c.comparative])).toEqual([
      ["point_in_time", "2026-06-30", false],
      ["point_in_time", "2025-12-31", true],
    ]);
    expect(s.rows.map((r) => [r.label, r.subtotal])).toEqual([
      ["Nakit ve Nakit Benzerleri", false],
      ["TOPLAM DÖNEN VARLIKLAR", true],
      ["TOPLAM VARLIKLAR", true],
    ]);
    expect(shown(value(s, 129, 5))).toBe("900000");
  });

  test("cash flow reads the indirect method role; it has no 3-month columns", async () => {
    const s = await statement("cash_flow");
    expect(s.rows.map((r) => r.row)).toEqual(["general_role_520003-row-2"]);
    expect(shown(value(s, 2, 5))).toBe("-20000");
    expect((await statement("cash_flow", "?view=three_month")).rows).toEqual([]);
  });

  test("a statement the filing does not have is empty", async () => {
    const s = await statement("comprehensive_income");
    expect([s.columns, s.rows]).toEqual([[], []]);
    expect((await statement("equity_changes")).rows).toEqual([]);
  });
});

describe("errors", () => {
  test.each([
    ["/v1/reports/9000040/statements/notes", 400, "invalid_request"],
    ["/v1/reports/9000040/statements/income_statement?view=monthly", 400, "invalid_request"],
    ["/v1/reports/9000040/statements/balance_sheet?view=three_month", 400, "invalid_request"],
    ["/v1/reports/abc/statements/balance_sheet", 400, "invalid_request"],
    ["/v1/reports/9999999/statements/balance_sheet", 404, "not_found"],
  ])("%s -> %i %s", async (path, status, code) => {
    const r = await api.get<ErrorResponse>(path);
    expect([r.status, r.body.error.code as string]).toEqual([status, code]);
  });
});
