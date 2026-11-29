/**
 * A filing with a non-calendar fiscal year (#24): MAVI's year runs 1 February – 31 January, so its 2026/2 report covers
 * 01.02.2026 – 31.07.2026. Expected dates are read by hand from the column headers in the golden file
 * tests/golden/2026_2/MAVI_1664197.csv (`period_label`), not from the parser.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseKapXls } from "../src/index.ts";
import { rawFile } from "./helpers.ts";

const NAME = "MAVI_1664197_2026_2.xls";
const path = rawFile("2026_2", NAME);

describe.skipIf(path === null)("MAVI 2026/2: fiscal year from 1 February", () => {
  const periodsOf = (rowId: string) => {
    const f = parseKapXls(readFileSync(path as string), NAME);
    return Object.fromEntries(
      f.facts
        .filter((x) => x.row_id === rowId)
        .map((x) => [x.column_class, [x.period_type, x.period_start, x.period_end]]),
    );
  };

  test("income statement: cumulative from 1 February, 3-month from 1 May", () => {
    expect(periodsOf("general_role_310003-row-3")).toEqual({
      "col-order-class-4": ["YTD_CUMULATIVE", "2026-02-01", "2026-07-31"],
      "col-order-class-5": ["YTD_CUMULATIVE", "2025-02-01", "2025-07-31"],
      "col-order-class-6": ["Q_STANDALONE", "2026-05-01", "2026-07-31"],
      "col-order-class-7": ["Q_STANDALONE", "2025-05-01", "2025-07-31"],
    });
  });

  test("balance sheet: 31 July, against the fiscal year end of 31 January", () => {
    const p = periodsOf("general_role_210015-row-129");
    expect(p["col-order-class-4"]?.slice(1)).toEqual([null, "2026-07-31"]);
    expect(p["col-order-class-5"]?.slice(1)).toEqual([null, "2026-01-31"]);
  });

  test("cash flow: cumulative from 1 February", () => {
    expect(periodsOf("general_role_520003-row-2")).toEqual({
      "col-order-class-4": ["YTD_CUMULATIVE", "2026-02-01", "2026-07-31"],
      "col-order-class-5": ["YTD_CUMULATIVE", "2025-02-01", "2025-07-31"],
    });
  });
});
