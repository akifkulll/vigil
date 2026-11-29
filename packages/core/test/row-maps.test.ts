/**
 * The row-meaning maps in packages/core/maps (#30–#34). Their shape is checked, their labels are checked against the
 * hand-checked golden files, and the rows the code reads by number are checked to carry the meaning the code assumes
 * (signals.ts, metrics.ts).
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { goldenFiles, REPO, readCsv } from "./helpers.ts";

const MAPS = join(REPO, "packages", "core", "maps");
const FILES: Record<string, string[]> = {
  general: ["general"],
  banks: ["banks", "par-banks"],
  holding: ["holding"],
  insurance: ["insurance"],
  finance: ["finance"],
};
const COLUMNS = [
  "template_family",
  "role_code",
  "statement",
  "part",
  "row_2026_2",
  "label_tr",
  "canonical_item",
  "files_2026_2",
];
const maps = Object.fromEntries(Object.keys(FILES).map((f) => [f, readCsv(join(MAPS, `${f}.csv`))]));
const items = new Set(readCsv(join(MAPS, "canonical_items.csv")).map((r) => r.canonical_item));
const all = Object.values(maps).flat();

/** The map row for a template family, role and 2026/2 row number. */
function entry(family: string, role: string, row: number) {
  return all.find((r) => r.template_family === family && r.role_code === role && Number(r.row_2026_2) === row);
}

describe("shape", () => {
  test.each(Object.entries(FILES))("%s.csv: columns, families and no blank cells", (name, families) => {
    const rows = maps[name] ?? [];
    expect(rows.length).toBeGreaterThan(100);
    for (const r of rows) {
      expect(Object.keys(r)).toEqual(COLUMNS);
      expect(families).toContain(r.template_family as string);
      for (const c of COLUMNS) expect(`${c}=${r[c]}`).not.toBe(`${c}=`);
    }
  });

  test("every canonical item is defined, and every defined item is used", () => {
    const used = new Set(all.map((r) => r.canonical_item).filter((i) => i !== "-"));
    expect([...used].filter((i) => !items.has(i))).toEqual([]);
    expect([...items].filter((i) => !used.has(i as string))).toEqual([]);
  });

  test("one row per number, and one row per part and label, in each role", () => {
    const seen = new Set<string>();
    const dup: string[] = [];
    for (const r of all) {
      for (const k of [
        `${r.template_family}|${r.role_code}|#${r.row_2026_2}`,
        `${r.template_family}|${r.role_code}|${r.part}|${r.label_tr}`,
      ]) {
        if (r.canonical_item !== "-" || k.includes("|#")) {
          if (seen.has(k)) dup.push(k);
          seen.add(k);
        }
      }
    }
    expect(dup).toEqual([]);
  });

  test("no canonical item twice in one role", () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const r of all) {
      if (r.canonical_item === "-") continue;
      const k = `${r.template_family}|${r.role_code}|${r.canonical_item}`;
      if (seen.has(k)) dup.push(`${k}: rows ${seen.get(k)} and ${r.row_2026_2}`);
      seen.set(k, r.row_2026_2 as string);
    }
    expect(dup).toEqual([]);
  });

  test("off-balance-sheet statements map nothing", () => {
    expect(all.filter((r) => r.statement === "OFF_BALANCE_SHEET" && r.canonical_item !== "-")).toEqual([]);
  });
});

describe("labels agree with the golden files (2026/2)", () => {
  const golden = goldenFiles().filter(([quarter]) => quarter === "2026_2");
  test.each(golden.map(([, name, rows]) => [name, rows] as const))("%s", (_name, rows) => {
    const wrong: string[] = [];
    let checked = 0;
    for (const g of rows) {
      const [table, row] = (g.row_id as string).split("-row-");
      const family = g.template as string;
      const role = (table as string).slice(`${family}_role_`.length);
      const m = entry(family, role, Number(row));
      if (m === undefined) {
        wrong.push(`${g.row_id}: not in the map`);
        continue;
      }
      checked++;
      if (m.label_tr !== g.row_label) wrong.push(`${g.row_id}: map "${m.label_tr}", golden "${g.row_label}"`);
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("the rows the code reads by number", () => {
  // signals.ts and metrics.ts read these rows of the general template; the expected items are what those rows are
  // used as there, written by hand.
  test.each([
    ["310003", 3, "revenue"],
    ["310003", 4, "cost_of_sales"],
    ["310003", 5, "gross_profit_commercial"],
    ["310003", 6, "finance_sector_revenue"],
    ["310003", 17, "finance_sector_cost"],
    ["310003", 31, "gross_profit"],
    ["310003", 52, "net_monetary_position_gain"],
    ["310003", 59, "net_profit"],
    ["310000", 3, "revenue"],
    ["310000", 59, "net_profit"],
    ["520003", 2, "operating_cash_flow"],
    ["210015", 129, "total_assets"],
  ] as const)("general %s row %d is %s", (role, row, item) => {
    expect(entry("general", role, row)?.canonical_item).toBe(item);
  });

  test("the balance sheet totals: assets equal liabilities plus equity in name", () => {
    for (const [family, assets, total] of [
      ["general", "total_assets", "total_liabilities_and_equity"],
      ["holding", "total_assets", "total_liabilities_and_equity"],
      ["banks", "total_assets", "total_liabilities_and_equity"],
      ["par-banks", "total_assets", "total_liabilities_and_equity"],
      ["finance", "total_assets", "total_liabilities_and_equity"],
      ["insurance", "total_assets", "total_liabilities_and_equity"],
    ]) {
      const bs = all.filter((r) => r.template_family === family && r.statement === "BALANCE_SHEET");
      const roles = new Set(bs.map((r) => r.role_code));
      for (const role of roles) {
        const of = (i: string) => bs.filter((r) => r.role_code === role && r.canonical_item === i).length;
        expect(`${family} ${role}: ${of(assets as string)} ${of(total as string)}`).toBe(`${family} ${role}: 1 1`);
      }
    }
  });
});
