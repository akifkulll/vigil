/**
 * Finding canonical items in a filing through the row maps (#407). Expected rows are the ones the code reads by number
 * today (signals.ts, metrics.ts), written by hand; the filings are the KATMR golden file, hand-built facts, and the
 * 2026/2 raw files when they are present.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseKapXls } from "../src/parser.ts";
import { canonicalFact, loadRowMaps, ROW_MAPS_DIR, RowMapError, resolveRows } from "../src/row-map.ts";
import { fact, katmrFromGolden, RAW_DIR } from "./helpers.ts";

const maps = loadRowMaps();
const rowsOf = (r: ReturnType<typeof resolveRows>, item: string) => (r.items.get(item) ?? []).map((x) => x.row_id);

describe("KATMR 2026/2 (golden)", () => {
  const katmr = katmrFromGolden();
  const r = resolveRows(katmr, maps);

  test.each([
    ["revenue", "general_role_310003-row-3"],
    ["cost_of_sales", "general_role_310003-row-4"],
    ["gross_profit_commercial", "general_role_310003-row-5"],
    ["gross_profit", "general_role_310003-row-31"],
    ["net_profit", "general_role_310003-row-59"],
    ["operating_cash_flow", "general_role_520003-row-2"],
    ["total_assets", "general_role_210015-row-129"],
  ])("%s is %s", (item, rowId) => {
    expect(rowsOf(r, item)).toEqual([rowId]);
  });

  test("every row of the golden file is known", () => {
    expect(r.unknown).toEqual([]);
  });

  test("canonicalFact gives the value in a column", () => {
    expect(canonicalFact(katmr, r, "revenue", "col-order-class-6")?.normalized_value_tl).toBe(879_599_263n);
    expect(canonicalFact(katmr, r, "revenue", "col-order-class-99")).toBeUndefined();
    expect(canonicalFact(katmr, r, "no_such_item", "col-order-class-6")).toBeUndefined();
    expect(canonicalFact(katmr, r, "revenue", "col-order-class-6", ["310000"])).toBeUndefined();
    expect(canonicalFact(katmr, r, "revenue", "col-order-class-6", ["310000", "310003"])?.row_id).toBe(
      "general_role_310003-row-3",
    );
  });
});

/** A fact of the general template's role `role`, row `n`. */
const f = (role: string, n: number, label: string, value = 1n) =>
  fact({
    template_family: "general",
    role_code: role,
    row_id: `general_role_${role}-row-${n}`,
    label_tr: label,
    column_class: "col-order-class-4",
    normalized_value_tl: value,
  });

describe("matching by label", () => {
  test("rows renumbered by a later period resolve to the same items", () => {
    // Every income-statement row moved down by 2.
    const filing = {
      facts: [
        f("310003", 5, "Hasılat", 100n),
        f("310003", 6, "Satışların Maliyeti", -60n),
        f("310003", 7, "TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)", 40n),
        f("310003", 61, "DÖNEM KARI (ZARARI)", 9n),
      ],
    };
    const r = resolveRows(filing, maps);
    expect(rowsOf(r, "revenue")).toEqual(["general_role_310003-row-5"]);
    expect(rowsOf(r, "gross_profit_commercial")).toEqual(["general_role_310003-row-7"]);
    expect(rowsOf(r, "net_profit")).toEqual(["general_role_310003-row-61"]);
    expect(r.unknown).toEqual([]);
  });

  test("a repeated label takes the row in the right part, even when the other one has no value", () => {
    // Only the non-current Ticari Alacaklar has a value; current is row 22, non-current is further down.
    const nonCurrent = maps.byRole
      .get("general|210015")
      ?.find((e) => e.canonical_item === "trade_receivables_noncurrent");
    expect(nonCurrent?.label_tr).toBe("Ticari Alacaklar");
    const n = nonCurrent?.row as number;
    const r = resolveRows(
      { facts: [f("210015", 4, "Nakit ve Nakit Benzerleri"), f("210015", n, "Ticari Alacaklar")] },
      maps,
    );
    expect(rowsOf(r, "trade_receivables_noncurrent")).toEqual([`general_role_210015-row-${n}`]);
    expect(r.items.has("trade_receivables_current")).toBe(false);

    // With both, each goes to its own part.
    const both = resolveRows(
      { facts: [f("210015", 22, "Ticari Alacaklar"), f("210015", n, "Ticari Alacaklar")] },
      maps,
    );
    expect([rowsOf(both, "trade_receivables_current"), rowsOf(both, "trade_receivables_noncurrent")]).toEqual([
      ["general_role_210015-row-22"],
      [`general_role_210015-row-${n}`],
    ]);
  });

  test("a label no map has, and a role no map has, are reported as unknown", () => {
    const r = resolveRows(
      { facts: [f("310003", 3, "Hasılat"), f("310003", 4, "Kripto Varlık Satışları"), f("399999", 1, "Hasılat")] },
      maps,
    );
    expect(rowsOf(r, "revenue")).toEqual(["general_role_310003-row-3"]);
    expect(r.unknown.map((u) => [u.role_code, u.row, u.label_tr])).toEqual([
      ["310003", 4, "Kripto Varlık Satışları"],
      ["399999", 1, "Hasılat"],
    ]);
  });

  test("a row without a canonical meaning resolves to no item and is not unknown", () => {
    const r = resolveRows({ facts: [f("210015", 23, "İlişkili Taraflardan Ticari Alacaklar")] }, maps);
    expect([r.items.size, r.unknown.length]).toEqual([0, 0]);
  });
});

describe("loadRowMaps", () => {
  test("the maps in the repository load", () => {
    expect(maps.entries.length).toBeGreaterThan(2900);
    expect(maps.items.size).toBeGreaterThan(150);
    expect(maps.byRole.get("general|310003")?.[0]?.row).toBe(3);
  });

  test("a broken map is refused with every problem listed", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigil-row-maps-"));
    try {
      for (const name of readdirSync(ROW_MAPS_DIR)) {
        if (name.endsWith(".csv")) writeFileSync(join(dir, name), readFileSync(new URL(name, ROW_MAPS_DIR)));
      }
      const general = readFileSync(join(dir, "general.csv"), "utf8").split("\n");
      general.push("general,310003,INCOME_STATEMENT,profit_or_loss,999,Yeni,made_up_item,1");
      general.push("banks,310003,INCOME_STATEMENT,profit_or_loss,998,Yeni,-,1");
      writeFileSync(join(dir, "general.csv"), general.join("\n"));
      let err: unknown;
      try {
        loadRowMaps(dir);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(RowMapError);
      expect((err as Error).message).toContain("made_up_item is not in canonical_items.csv");
      expect((err as Error).message).toContain("family banks does not belong in this file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const RAW_2026_2 = join(RAW_DIR, "2026_2");
describe.skipIf(!existsSync(RAW_2026_2))("every 2026/2 filing", () => {
  test("has no unknown row, and every item resolves to the row number of the map", () => {
    const problems: string[] = [];
    let files = 0;
    for (const name of readdirSync(RAW_2026_2).filter((n) => n.endsWith(".xls"))) {
      files++;
      const filing = parseKapXls(readFileSync(join(RAW_2026_2, name)), name);
      const r = resolveRows(filing, maps);
      for (const u of r.unknown) problems.push(`${name}: unknown ${u.row_id} "${u.label_tr}"`);
      for (const [item, rows] of r.items)
        for (const x of rows) {
          const e = maps.byRole.get(`${x.template_family}|${x.role_code}`)?.find((m) => m.canonical_item === item);
          if (e?.row !== x.row) problems.push(`${name}: ${item} at row ${x.row}, map row ${e?.row}`);
        }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(files).toBeGreaterThan(0);
  }, 300_000);
});
