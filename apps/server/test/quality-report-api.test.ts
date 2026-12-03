/**
 * `GET /v1/quality` (#225), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: counts per
 * status per quarter and the non-passing files with their reasons, and "the numbers match `bun run quality`". The
 * comparison is made file by file against `fileQuality` from `@vigil/core`, the function `bun run quality` runs on
 * each raw file, so a drift in either is caught. The filings are synthetic (fixtures, #194): one per status.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Quality, QualityQuarter, QualityResponse } from "@vigil/api-types";
import { fileQuality } from "@vigil/core";
import { qualityRoutes } from "../src/api/quality.ts";
import { type ApiHarness, apiHarness } from "./api-harness.ts";
import { BANK, type FixtureFiling, fileName, GENERAL, kapHtml } from "./fixtures/index.ts";

const BALANCE = ["Cari Dönem <br>30.06.2026", "Önceki Dönem <br>31.12.2025"];
const BALANCE_Q1 = ["Cari Dönem <br>31.03.2026", "Önceki Dönem <br>31.12.2025"];
const H1 = ["Cari Dönem <br>01.01.2026 - 30.06.2026", "Önceki Dönem <br>01.01.2025 - 30.06.2025"];

/**
 * A balance sheet whose subtotals add up (rows from `packages/core/src/formulas.ts`): equity is the period's profit
 * only (294 → 244 → 296), liabilities are the rest of the right side (242), and 297 = 242 + 296.
 */
function balanceSheet(assets: number, liabilitiesAndEquity: number, headers = BALANCE) {
  const profit = { 4: 50_000, 5: 40_000 };
  return {
    role: "210015",
    headers,
    rows: [
      { row: 129, label: "TOPLAM VARLIKLAR", values: { 4: assets, 5: 900_000 } },
      {
        row: 242,
        label: "TOPLAM YÜKÜMLÜLÜKLER",
        values: { 4: liabilitiesAndEquity - profit[4], 5: 900_000 - profit[5] },
      },
      { row: 244, label: "Ana Ortaklığa Ait Özkaynaklar", values: profit },
      { row: 294, label: "Net Dönem Karı veya Zararı", values: profit },
      { row: 296, label: "TOPLAM ÖZKAYNAKLAR", values: profit },
      { row: 297, label: "TOPLAM KAYNAKLAR", values: { 4: liabilitiesAndEquity, 5: 900_000 } },
    ],
  };
}
const incomeStatement = (parentProfit: number) => ({
  role: "310003",
  headers: H1,
  rows: [{ row: 62, label: "Ana Ortaklık Payları", values: { 4: parentProfit, 5: 30_000 } }],
});

const base = { ...GENERAL, tables: [] };
/** Every blocking check passes. */
const PASSES: FixtureFiling = {
  ...base,
  ticker: "QPASS",
  disclosureId: 9_100_001,
  tables: [balanceSheet(1_000_000, 1_000_000), incomeStatement(50_000)],
};
/** Assets 1,000,000 against 1,250,000: the right side is larger, so the difference is negative. */
const FAILS: FixtureFiling = {
  ...base,
  ticker: "QFAIL",
  disclosureId: 9_100_002,
  tables: [balanceSheet(1_000_000, 1_250_000), incomeStatement(50_000)],
};
/** The known filing error of decision 0006: profit in the balance sheet, 0 as the parent's share. */
const KNOWN: FixtureFiling = {
  ...base,
  ticker: "AKTVK",
  disclosureId: 1_647_085,
  tables: [balanceSheet(1_000_000, 1_000_000), incomeStatement(0)],
};
/** A bank: the blocking checks are defined for the general template's rows only. */
const NOT_CHECKED: FixtureFiling = BANK;
/** Another quarter, to see the grouping and the filter. */
const EARLIER: FixtureFiling = {
  ...base,
  ticker: "QEARL",
  disclosureId: 9_100_005,
  quarter: 1,
  tables: [balanceSheet(500_000, 500_000, BALANCE_Q1)],
};
const FILINGS = [PASSES, FAILS, KNOWN, NOT_CHECKED, EARLIER];

const cli = (f: FixtureFiling) => fileQuality(fileName(f), kapHtml(f));

let api: ApiHarness;
let all: QualityResponse;
beforeAll(async () => {
  api = await apiHarness({ filings: FILINGS, routes: (db) => [qualityRoutes(db)] });
  all = (await api.get<QualityResponse>("/v1/quality")).body;
});
afterAll(() => api.close());

const quarterOf = (q: string) => all.quarters.find((x) => x.quarter === q);
const fileOf = (f: FixtureFiling) => quarterOf(`${f.year}-${f.quarter}`)?.files.find((x) => x.file === fileName(f));

describe("the fixtures cover the statuses (checked with the CLI's own function)", () => {
  test.each([
    [PASSES, "pass"],
    [FAILS, "fail"],
    [KNOWN, "known_error"],
    [NOT_CHECKED, "not_checked"],
  ] as const)("%#: %p", (f, status) => {
    expect(cli(f).status).toBe(status);
  });
});

describe("the numbers match bun run quality", () => {
  test("counts per status, per quarter", () => {
    for (const q of ["2026-1", "2026-2"]) {
      const files = FILINGS.filter((f) => `${f.year}-${f.quarter}` === q);
      const expected: Partial<Record<Quality, number>> = {};
      for (const f of files) expected[cli(f).status] = (expected[cli(f).status] ?? 0) + 1;
      expect(quarterOf(q)?.counts).toEqual(expected);
    }
  });

  test("the status of each non-passing file is the CLI's", () => {
    for (const f of FILINGS) {
      const status = cli(f).status;
      if (status === "pass") expect(fileOf(f)).toBeUndefined();
      else expect(fileOf(f)?.status).toBe(status);
    }
  });

  test("a failure's reason is the CLI's first failure, sign included", () => {
    expect(cli(FAILS).first_failure).toContain("(difference -250000)");
    expect(fileOf(FAILS)?.reason).toBe(cli(FAILS).first_failure);
  });

  test("a known error's reason is the one recorded for the filing (decision 0006)", () => {
    expect(fileOf(KNOWN)?.reason).toBe(cli(KNOWN).error);
    expect(fileOf(KNOWN)?.reason).toContain("AKTVK 2026/2");
  });

  test("a file that was not checked is listed, without a made-up reason", () => {
    expect(fileOf(NOT_CHECKED)).toEqual({ file: fileName(NOT_CHECKED), status: "not_checked", reason: null });
  });
});

describe("quarters", () => {
  test("one entry per quarter with loaded reports, each file in its own quarter", () => {
    expect(all.quarters.map((q) => q.quarter).sort()).toEqual(["2026-1", "2026-2"]);
    expect(quarterOf("2026-1")?.counts).toEqual({ pass: 1 });
    const total = all.quarters.reduce((n, q) => n + Object.values(q.counts).reduce((a, b) => a + (b ?? 0), 0), 0);
    expect(total).toBe(FILINGS.length);
  });

  test("?quarter= gives that quarter only, the same as in the full answer", async () => {
    const one = (await api.get<QualityResponse>("/v1/quality?quarter=2026-2")).body;
    expect(quarterOf("2026-2")).toBeDefined();
    expect(one.quarters).toEqual([quarterOf("2026-2") as QualityQuarter]);
  });

  test("a quarter with nothing loaded is an empty list, not an error", async () => {
    expect((await api.get<QualityResponse>("/v1/quality?quarter=2020-1")).body).toEqual({ quarters: [] });
  });

  test.each(["2026-5", "2026", "26-2", "2026-02x"])("?quarter=%s is refused", async (q) => {
    expect((await api.getError(`/v1/quality?quarter=${q}`, 400)).code).toBe("invalid_request");
  });

  test("no request ended in an internal error", () => {
    expect(api.internalErrors).toEqual([]);
  });
});
