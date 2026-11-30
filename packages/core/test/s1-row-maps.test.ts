/**
 * S1 reads its rows by canonical item (#408): a filing whose income-statement rows are renumbered gives the same
 * finding. The filing is the KATMR golden file; the expected values come from the unshifted run, by construction.
 */
import { describe, expect, test } from "bun:test";
import type { ParsedFiling } from "../src/parser.ts";
import { detectGrossMarginDeviation, type SignalObject } from "../src/signals.ts";
import { CONFIG, katmrFromGolden, MANUFACTURING } from "./helpers.ts";

/** The filing with every row of the income statement `role` moved down by `by`. */
function shifted(filing: ParsedFiling, role: string, by: number): ParsedFiling {
  return {
    ...filing,
    facts: filing.facts.map((f) =>
      f.role_code === role ? { ...f, row_id: f.row_id.replace(/-row-(\d+)$/, (_m, n) => `-row-${Number(n) + by}`) } : f,
    ),
  };
}

describe("S1 by canonical item", () => {
  const katmr = katmrFromGolden();
  const base = detectGrossMarginDeviation(katmr, CONFIG, MANUFACTURING) as SignalObject;

  test("KATMR 2026/2 has an S1 finding", () => {
    expect(base).not.toBeNull();
    expect(base.summary_metrics.delta_bps).toBe(-2596);
  });

  test("rows moved down by 2: the same numbers, read from the new rows", () => {
    const s = detectGrossMarginDeviation(shifted(katmr, "310003", 2), CONFIG, MANUFACTURING) as SignalObject;
    expect(s.summary_metrics).toEqual(base.summary_metrics);
    expect(s.severity_rank_score).toBe(base.severity_rank_score);
    expect(s.evidence_chain.map((e) => e.row_id)).toEqual([
      "general_role_310003-row-7",
      "general_role_310003-row-5",
      "general_role_310003-row-7",
      "general_role_310003-row-5",
    ]);
  });

  test("without the rows' labels in any map, there is no finding", () => {
    const unknown = {
      ...katmr,
      facts: katmr.facts.map((f) => (f.role_code === "310003" ? { ...f, label_tr: `${f.label_tr} (yeni)` } : f)),
    };
    expect(detectGrossMarginDeviation(unknown, CONFIG, MANUFACTURING)).toBeNull();
  });
});
