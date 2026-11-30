/**
 * The row-meaning maps (`packages/core/maps`, #30–#34) and finding each canonical item's row in a parsed filing
 * (#407).
 *
 * A row is matched by its label within its role code, never by its number. Row numbers shift between periods (ALBRK
 * `par-banks_role_210013`: row 91 in 2026/1, 94 in 2026/2) and differ between variants, but the order of the rows in
 * a role stays. So the filing's rows are walked in order against the map's rows of the same role. Some labels repeat
 * in a role (`Ticari Alacaklar`, current and non-current), and a filing lists only the rows that have a value. So
 * among the map rows with the same label still ahead, the one taken is the closest to the row number expected from
 * the shift seen so far.
 */
import { readFileSync } from "node:fs";
import type { ParsedFiling, ParsedFinancialFact } from "./parser.ts";

export class RowMapError extends Error {
  override name = "RowMapError";
}

export const ROW_MAPS_DIR = new URL("../maps/", import.meta.url);

/** Map file -> the template families it covers. */
export const ROW_MAP_FILES: Readonly<Record<string, readonly string[]>> = {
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
] as const;

export interface RowMapEntry {
  template_family: string;
  role_code: string;
  statement: string;
  part: string;
  /** The row number in 2026/2; a hint for matching, not a key. */
  row: number;
  label_tr: string;
  /** `null` when the row has no canonical meaning (`-` in the file). */
  canonical_item: string | null;
}

export interface RowMaps {
  entries: readonly RowMapEntry[];
  /** Canonical item -> definition. */
  items: ReadonlyMap<string, string>;
  /** `family|role` -> its entries, by row number. */
  byRole: ReadonlyMap<string, readonly RowMapEntry[]>;
}

/** CSV with quoted fields, as the maps are written. */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      out.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    out.push(row);
  }
  return out.filter((r) => r.length > 1 || r[0] !== "");
}

const roleKey = (family: string, role: string) => `${family}|${role}`;

/** Read and check the five maps and the item list. Throws a RowMapError listing every problem found. */
export function loadRowMaps(dir: string | URL = ROW_MAPS_DIR): RowMaps {
  const base = typeof dir === "string" ? dir.replace(/[\\/]?$/, "/") : dir.href;
  const read = (name: string) => {
    const at = typeof dir === "string" ? `${base}${name}` : new URL(name, base);
    try {
      return parseCsv(readFileSync(at, "utf8"));
    } catch (e) {
      throw new RowMapError(`row maps: cannot read ${name}: ${(e as Error).message}`);
    }
  };
  const errors: string[] = [];
  const [itemHeader, ...itemRows] = read("canonical_items.csv");
  if (itemHeader?.join(",") !== "canonical_item,definition") errors.push("canonical_items.csv: unexpected columns");
  const items = new Map(itemRows.map((r) => [r[0] as string, r[1] as string]));

  const entries: RowMapEntry[] = [];
  for (const [file, families] of Object.entries(ROW_MAP_FILES)) {
    const [header, ...body] = read(`${file}.csv`);
    if (header?.join(",") !== COLUMNS.join(",")) {
      errors.push(`${file}.csv: unexpected columns`);
      continue;
    }
    body.forEach((r, i) => {
      const where = `${file}.csv line ${i + 2}`;
      const row = Number(r[4]);
      const item = r[6] as string;
      if (!families.includes(r[0] as string)) errors.push(`${where}: family ${r[0]} does not belong in this file`);
      if (!Number.isInteger(row) || row < 1) errors.push(`${where}: row ${r[4]} is not a row number`);
      if (item !== "-" && !items.has(item)) errors.push(`${where}: ${item} is not in canonical_items.csv`);
      entries.push({
        template_family: r[0] as string,
        role_code: r[1] as string,
        statement: r[2] as string,
        part: r[3] as string,
        row,
        label_tr: r[5] as string,
        canonical_item: item === "-" ? null : item,
      });
    });
  }

  const byRole = new Map<string, RowMapEntry[]>();
  for (const e of entries) {
    const k = roleKey(e.template_family, e.role_code);
    byRole.set(k, [...(byRole.get(k) ?? []), e]);
  }
  for (const [k, rows] of byRole) {
    rows.sort((a, b) => a.row - b.row);
    const numbers = new Set<number>();
    const itemsSeen = new Set<string>();
    for (const e of rows) {
      if (numbers.has(e.row)) errors.push(`${k}: row ${e.row} twice`);
      numbers.add(e.row);
      if (e.canonical_item !== null) {
        if (itemsSeen.has(e.canonical_item)) errors.push(`${k}: ${e.canonical_item} on more than one row`);
        itemsSeen.add(e.canonical_item);
      }
    }
  }
  if (errors.length > 0) throw new RowMapError(`row maps:\n- ${errors.join("\n- ")}`);
  return { entries, items, byRole };
}

let cached: RowMaps | null = null;

/** The repository's maps, read once. */
export function defaultRowMaps(): RowMaps {
  cached ??= loadRowMaps();
  return cached;
}

export interface ResolvedRow {
  item: string;
  /** The filing's row id, e.g. `general_role_310003-row-3`. */
  row_id: string;
  template_family: string;
  role_code: string;
  row: number;
  label_tr: string;
  part: string;
}

export interface UnknownRow {
  row_id: string;
  template_family: string;
  role_code: string;
  row: number;
  label_tr: string;
}

export interface RowResolution {
  /** Canonical item -> its row in each role that has it (`310003` and `420000` can both have `net_profit`). */
  items: ReadonlyMap<string, readonly ResolvedRow[]>;
  /** Rows of the filing that no map knows: candidates for `bun run suggest-maps` (#42). */
  unknown: readonly UnknownRow[];
}

const rowNumber = (rowId: string) => Number(rowId.slice(rowId.lastIndexOf("-row-") + 5));

/** Find the canonical item of every row of the filing. */
export function resolveRows(filing: Pick<ParsedFiling, "facts">, maps: RowMaps): RowResolution {
  // The filing's distinct rows, per role, in order.
  const roles = new Map<string, Map<number, { row_id: string; label: string; family: string; role: string }>>();
  for (const f of filing.facts) {
    const k = roleKey(f.template_family, f.role_code);
    const rows = roles.get(k) ?? new Map();
    const n = rowNumber(f.row_id);
    if (!rows.has(n))
      rows.set(n, { row_id: f.row_id, label: f.label_tr, family: f.template_family, role: f.role_code });
    roles.set(k, rows);
  }
  const items = new Map<string, ResolvedRow[]>();
  const unknown: UnknownRow[] = [];
  for (const [k, rows] of roles) {
    const map = maps.byRole.get(k) ?? [];
    let next = 0;
    let shift = 0;
    for (const [n, r] of [...rows].sort((a, b) => a[0] - b[0])) {
      let best = -1;
      for (let j = next; j < map.length; j++) {
        const e = map[j] as RowMapEntry;
        if (e.label_tr !== r.label) continue;
        if (best < 0 || Math.abs(e.row + shift - n) < Math.abs((map[best] as RowMapEntry).row + shift - n)) best = j;
      }
      if (best < 0) {
        unknown.push({ row_id: r.row_id, template_family: r.family, role_code: r.role, row: n, label_tr: r.label });
        continue;
      }
      const e = map[best] as RowMapEntry;
      next = best + 1;
      shift = n - e.row;
      if (e.canonical_item === null) continue;
      const resolved: ResolvedRow = {
        item: e.canonical_item,
        row_id: r.row_id,
        template_family: r.family,
        role_code: r.role,
        row: n,
        label_tr: r.label,
        part: e.part,
      };
      items.set(e.canonical_item, [...(items.get(e.canonical_item) ?? []), resolved]);
    }
  }
  return { items, unknown };
}

/**
 * The fact of a canonical item in a column, from the first of `roles` (in the order given) whose row the filing has.
 * Undefined when no such role has the item, or its row has no value in that column.
 */
export function canonicalFact(
  filing: Pick<ParsedFiling, "facts">,
  resolution: RowResolution,
  item: string,
  column: string,
  roles?: readonly string[],
): ParsedFinancialFact | undefined {
  const rows = resolution.items.get(item) ?? [];
  const ordered =
    roles === undefined
      ? rows
      : roles.flatMap((role) =>
          rows.filter((r) => r.role_code === role || `${r.template_family}_role_${r.role_code}` === role),
        );
  for (const r of ordered) {
    const fact = filing.facts.find((f) => f.row_id === r.row_id && f.column_class === column);
    if (fact !== undefined) return fact;
  }
  return undefined;
}
