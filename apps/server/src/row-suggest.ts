/**
 * Suggestions for the row-meaning maps (#42). Mapping rows across five templates and their variants is slow by hand,
 * so this proposes a canonical item for each row a map does not know yet, with a confidence:
 *
 * 1. by label: the most similar label among the rows already mapped (same statement, same part when there are such
 *    rows), mapped or `-`;
 * 2. optionally, for the rows the label step is unsure of, by the model the user chose in the settings (#253): it gets
 *    the row, the rows around it, and the items with their definitions, and answers one item per row.
 *
 * The result is a review file. Nothing here writes a map: every mapping is approved by a person
 * (packages/core/maps/README.md).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ParsedFiling } from "@vigil/core";
import { complete, LlmError, type LlmRequest } from "./llm.ts";
import type { StoredLlmSettings } from "./settings.ts";

export const MAPS_DIR = join(import.meta.dir, "..", "..", "..", "packages", "core", "maps");
export const MAP_FILES = ["general", "banks", "holding", "insurance", "finance"] as const;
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

export interface MapRow {
  template_family: string;
  role_code: string;
  statement: string;
  part: string;
  row: number;
  label_tr: string;
  /** `-` when the row has no canonical meaning; `null` when it is not mapped yet. */
  canonical_item: string | null;
}

/** Parse CSV text with quoted fields, as the maps are written. */
export function parseCsv(text: string): string[][] {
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

const quote = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const toCsv = (rows: readonly (readonly (string | number)[])[]) =>
  `${rows.map((r) => r.map(quote).join(",")).join("\n")}\n`;

export function readMap(path: string): MapRow[] {
  const [header, ...body] = parseCsv(readFileSync(path, "utf8"));
  if (header?.join(",") !== COLUMNS.join(",")) throw new Error(`${path}: unexpected columns ${header?.join(",")}`);
  return body.map((r) => ({
    template_family: r[0] as string,
    role_code: r[1] as string,
    statement: r[2] as string,
    part: r[3] as string,
    row: Number(r[4]),
    label_tr: r[5] as string,
    canonical_item: r[6] as string,
  }));
}

export function readMaps(dir = MAPS_DIR): Record<(typeof MAP_FILES)[number], MapRow[]> {
  return Object.fromEntries(MAP_FILES.map((f) => [f, readMap(join(dir, `${f}.csv`))])) as Record<
    (typeof MAP_FILES)[number],
    MapRow[]
  >;
}

/** Item definitions, from canonical_items.csv. */
export function readItems(dir = MAPS_DIR): Map<string, string> {
  const [, ...body] = parseCsv(readFileSync(join(dir, "canonical_items.csv"), "utf8"));
  return new Map(body.map((r) => [r[0] as string, r[1] as string]));
}

/**
 * The rows of these filings that no map knows (by family, role code and label), each with the part of the nearest
 * known row before it. A label that is in a map more than once (`Ticari Alacaklar`, current and non-current) is
 * taken as the entry with the closest row number.
 */
export function unknownRows(filings: readonly Pick<ParsedFiling, "facts">[], maps: readonly MapRow[]): MapRow[] {
  const known = new Map<string, MapRow[]>();
  for (const r of maps) {
    const k = `${r.template_family}|${r.role_code}|${r.label_tr}`;
    known.set(k, [...(known.get(k) ?? []), r]);
  }
  const seen = new Map<string, MapRow>();
  for (const f of filings)
    for (const x of f.facts) {
      const row = Number(x.row_id.split("-row-")[1]);
      const k = `${x.template_family}|${x.role_code}|${row}`;
      if (!seen.has(k))
        seen.set(k, {
          template_family: x.template_family,
          role_code: x.role_code,
          statement: x.statement_type,
          part: "",
          row,
          label_tr: x.label_tr,
          canonical_item: null,
        });
    }
  const rows = [...seen.values()].sort(
    (a, b) =>
      a.template_family.localeCompare(b.template_family) || a.role_code.localeCompare(b.role_code) || a.row - b.row,
  );
  const out: MapRow[] = [];
  const lastPart = new Map<string, string>();
  for (const r of rows) {
    const role = `${r.template_family}|${r.role_code}`;
    const matches = known.get(`${role}|${r.label_tr}`);
    if (matches !== undefined) {
      const nearest = matches.reduce((a, b) => (Math.abs(b.row - r.row) < Math.abs(a.row - r.row) ? b : a));
      lastPart.set(role, nearest.part);
      continue;
    }
    out.push({ ...r, part: lastPart.get(role) ?? "" });
  }
  return out;
}

// ---- by label

const STOP = new Set(["ve", "ile", "veya", "olarak", "ilişkin", "ilgili", "olan", "için", "net", "the"]);

/** Lower-cased (Turkish rules) word set of a label, without punctuation and filler words. */
export function labelTokens(label: string): Set<string> {
  return new Set(
    label
      .toLocaleLowerCase("tr")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ")
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** Dice similarity of two labels' word sets: 1 for the same words, 0 for none in common. */
export function labelSimilarity(a: string, b: string): number {
  const x = labelTokens(a);
  const y = labelTokens(b);
  if (x.size === 0 || y.size === 0) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return (2 * common) / (x.size + y.size);
}

const statementKind = (s: string) => (s.startsWith("CASH_FLOW") ? "CASH_FLOW" : s);

export interface Neighbour {
  item: string;
  label: string;
  score: number;
}

export interface Suggestion {
  row: MapRow;
  item: string;
  /** 0–1. */
  confidence: number;
  source: "label" | "llm";
  /** The most similar mapped labels, best first, one per item. */
  neighbours: Neighbour[];
  /** Why the suggestion needs a closer look, if it does. */
  note: string | null;
}

/**
 * The most similar mapped label decides. Confidence is its similarity, halved when another item comes within 0.05
 * of it (two readings are about as likely).
 */
export function suggestByLabel(rows: readonly MapRow[], examples: readonly MapRow[]): Suggestion[] {
  const byKind = new Map<string, MapRow[]>();
  for (const e of examples) {
    if (e.canonical_item === null) continue;
    const k = statementKind(e.statement);
    byKind.set(k, [...(byKind.get(k) ?? []), e]);
  }
  return rows.map((row) => {
    const kind = byKind.get(statementKind(row.statement)) ?? [];
    const samePart = kind.filter((e) => e.part === row.part);
    const pool = samePart.length > 0 ? samePart : kind;
    const best = new Map<string, Neighbour>();
    for (const e of pool) {
      const score = labelSimilarity(row.label_tr, e.label_tr);
      const item = e.canonical_item as string;
      const prev = best.get(item);
      if (prev === undefined || score > prev.score) best.set(item, { item, label: e.label_tr, score });
    }
    const neighbours = [...best.values()].sort((a, b) => b.score - a.score || a.item.localeCompare(b.item)).slice(0, 5);
    const [first, second] = neighbours;
    if (first === undefined || first.score === 0)
      return { row, item: "-", confidence: 0, source: "label", neighbours, note: "no similar label" };
    const close = second !== undefined && second.score >= first.score - 0.05;
    return {
      row,
      item: first.item,
      confidence: close ? first.score / 2 : first.score,
      source: "label",
      neighbours,
      note: close ? `close to ${second.item}` : null,
    };
  });
}

// ---- by model

export interface LlmSuggestOptions {
  /** Rows the model sees at once. */
  batch?: number;
  /** Replaceable in tests. */
  complete?: (s: StoredLlmSettings, r: LlmRequest) => Promise<string>;
  /** Called after each batch. */
  progress?: (done: number, total: number) => void;
}

export interface LlmSuggestResult {
  suggestions: Suggestion[];
  /** Why the model stopped answering before the last row (quota, network), or null. */
  stopped: string | null;
}

const SYSTEM =
  "You map rows of Turkish financial statements (KAP, TFRS) to canonical items. For each row, answer the one item " +
  'that means the same line, or "-". Most rows (about four in five) are "-": sub-lines, related-party and ' +
  "non-related-party splits, and detail lines. Answer an item only when the row is that line itself, not a part of " +
  "it. Each item belongs to one row of a statement; the items listed are the ones no row has yet. Use only the " +
  "items listed. Answer JSON only.";

/** The prompt for one batch: the items for these statements, then each row with the rows just before it. */
export function llmPrompt(
  batch: readonly Suggestion[],
  context: ReadonlyMap<string, readonly MapRow[]>,
  items: ReadonlyMap<string, string>,
  allowed: ReadonlySet<string>,
  labels: ReadonlyMap<string, readonly string[]> = new Map(),
): string {
  const example = (i: string) => {
    const l = labels.get(i) ?? [];
    return l.length > 0 ? ` (e.g. ${l.map((x) => `"${x}"`).join(", ")})` : "";
  };
  const lines = [
    "Items:",
    ...[...allowed].sort().map((i) => `- ${i}: ${items.get(i) ?? ""}${example(i)}`),
    '- "-": no canonical item (sub-lines, related-party splits, details)',
    "",
    "Rows:",
  ];
  batch.forEach((s, i) => {
    const before = (context.get(`${s.row.template_family}|${s.row.role_code}`) ?? [])
      .filter((r) => r.row < s.row.row)
      .slice(-3)
      .map((r) => r.label_tr);
    lines.push(
      `${i + 1}. [${s.row.template_family} ${s.row.statement}, part ${s.row.part}] "${s.row.label_tr}"` +
        (before.length > 0 ? ` (after: ${before.map((l) => `"${l}"`).join(", ")})` : "") +
        (s.neighbours.length > 0 ? ` similar: ${s.neighbours.map((n) => `${n.item}`).join(", ")}` : ""),
    );
  });
  lines.push("", 'Answer: {"answers": [{"n": 1, "item": "...", "confidence": 0.0-1.0}, ...]} with one entry per row.');
  return lines.join("\n");
}

/** The model's answers, by row number in the batch; entries naming an item outside `allowed` are dropped. */
export function parseLlmAnswer(
  text: string,
  size: number,
  allowed: ReadonlySet<string>,
): Map<number, { item: string; confidence: number }> {
  const out = new Map<number, { item: string; confidence: number }>();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return out;
  let body: unknown;
  try {
    body = JSON.parse(text.slice(start, end + 1));
  } catch {
    return out;
  }
  const answers = (body as { answers?: unknown }).answers;
  if (!Array.isArray(answers)) return out;
  for (const a of answers) {
    const n = Number(a?.n);
    const item = typeof a?.item === "string" ? a.item.trim() : "";
    const c = Number(a?.confidence);
    if (!Number.isInteger(n) || n < 1 || n > size || !(item === "-" || allowed.has(item))) continue;
    out.set(n, { item, confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0.5 });
  }
  return out;
}

/**
 * Ask the model about the given suggestions. A row the model answers takes its item; a row it does not answer (or
 * answers with an unknown item) keeps the label suggestion. When the provider fails (a spent quota, the network), the
 * rows not asked yet keep their label suggestions too, and `stopped` says why: the answers so far are not lost.
 */
export async function suggestByLlm(
  suggestions: readonly Suggestion[],
  examples: readonly MapRow[],
  items: ReadonlyMap<string, string>,
  settings: StoredLlmSettings,
  options: LlmSuggestOptions = {},
): Promise<LlmSuggestResult> {
  const size = options.batch ?? 15;
  const call = options.complete ?? ((s, r) => complete(s, r));
  const context = new Map<string, MapRow[]>();
  for (const s of suggestions) {
    const k = `${s.row.template_family}|${s.row.role_code}`;
    context.set(k, [...(context.get(k) ?? []), s.row]);
  }
  for (const e of examples) {
    const k = `${e.template_family}|${e.role_code}`;
    if (context.has(k)) context.get(k)?.push(e);
  }
  for (const rows of context.values()) rows.sort((a, b) => a.row - b.row);
  // Items no longer free in a role: an item belongs to one row of a statement.
  const taken = new Map<string, Set<string>>();
  // Up to two labels each item has, as examples for the model.
  const labels = new Map<string, string[]>();
  for (const e of examples) {
    if (e.canonical_item === null || e.canonical_item === "-") continue;
    const k = `${e.template_family}|${e.role_code}`;
    taken.set(k, (taken.get(k) ?? new Set()).add(e.canonical_item));
    const l = labels.get(e.canonical_item) ?? [];
    if (l.length < 2 && !l.includes(e.label_tr)) labels.set(e.canonical_item, [...l, e.label_tr]);
  }
  // One batch never mixes roles, so the items offered can leave out those the role has.
  const batches: Suggestion[][] = [];
  const byRole = new Map<string, Suggestion[]>();
  for (const s of suggestions) {
    const k = `${s.row.template_family}|${s.row.role_code}`;
    byRole.set(k, [...(byRole.get(k) ?? []), s]);
  }
  for (const rows of byRole.values()) for (let i = 0; i < rows.length; i += size) batches.push(rows.slice(i, i + size));
  const answered = new Map<Suggestion, Suggestion>();
  let done = 0;
  let stopped: string | null = null;
  for (const batch of batches) {
    const first = batch[0] as Suggestion;
    const used = taken.get(`${first.row.template_family}|${first.row.role_code}`) ?? new Set<string>();
    const kinds = new Set(batch.map((s) => statementKind(s.row.statement)));
    const allowed = new Set(
      examples
        .filter((e) => kinds.has(statementKind(e.statement)) && e.canonical_item !== null && e.canonical_item !== "-")
        .map((e) => e.canonical_item as string)
        .filter((i) => !used.has(i)),
    );
    let text: string;
    try {
      text = await call(settings, {
        system: SYSTEM,
        prompt: llmPrompt(batch, context, items, allowed, labels),
        maxTokens: 60 * batch.length + 100,
        json: true,
      });
    } catch (e) {
      if (!(e instanceof LlmError)) throw e;
      stopped = e.message;
      break;
    }
    const answers = parseLlmAnswer(text, batch.length, allowed);
    batch.forEach((s, j) => {
      const a = answers.get(j + 1);
      answered.set(
        s,
        a === undefined
          ? { ...s, note: s.note ?? "no answer from the model" }
          : { ...s, item: a.item, confidence: a.confidence, source: "llm", note: null },
      );
    });
    done += batch.length;
    options.progress?.(done, suggestions.length);
  }
  const note = stopped === null ? null : "the model stopped before this row";
  return {
    suggestions: suggestions.map((s) => answered.get(s) ?? { ...s, note: s.note ?? note }),
    stopped,
  };
}

// ---- review file

export const APPROVE_AT = 0.9;

export type Review = "approve" | "map by hand";

/**
 * Sort suggestions into the two piles of the review file. A suggestion goes to "approve" at confidence 0.9 or more,
 * unless another row of the same role is suggested the same item (an item appears once per statement).
 */
export function review(suggestions: readonly Suggestion[], threshold = APPROVE_AT): [Suggestion, Review][] {
  const count = new Map<string, number>();
  for (const s of suggestions)
    if (s.item !== "-") {
      const k = `${s.row.template_family}|${s.row.role_code}|${s.item}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  return suggestions.map((s) => {
    const twice = s.item !== "-" && (count.get(`${s.row.template_family}|${s.row.role_code}|${s.item}`) ?? 0) > 1;
    const note = twice ? `${s.item} suggested for more than one row` : s.note;
    return [{ ...s, note }, !twice && s.confidence >= threshold ? "approve" : "map by hand"];
  });
}

export const REVIEW_COLUMNS = [
  "review",
  "template_family",
  "role_code",
  "statement",
  "part",
  "row",
  "label_tr",
  "suggested_item",
  "confidence",
  "source",
  "note",
  "similar",
  "approved_item",
] as const;

/** The review file: one row per suggestion, `approved_item` left empty for the person who approves. */
export function reviewCsv(reviewed: readonly [Suggestion, Review][]): string {
  const sorted = [...reviewed].sort(
    (a, b) =>
      (a[1] === b[1] ? 0 : a[1] === "approve" ? -1 : 1) ||
      a[0].row.template_family.localeCompare(b[0].row.template_family) ||
      a[0].row.role_code.localeCompare(b[0].row.role_code) ||
      a[0].row.row - b[0].row.row,
  );
  return toCsv([
    [...REVIEW_COLUMNS],
    ...sorted.map(([s, r]) => [
      r,
      s.row.template_family,
      s.row.role_code,
      s.row.statement,
      s.row.part,
      s.row.row,
      s.row.label_tr,
      s.item,
      s.confidence.toFixed(2),
      s.source,
      s.note ?? "",
      s.neighbours.map((n) => `${n.item} ${n.score.toFixed(2)}`).join("; "),
      "",
    ]),
  ]);
}

// ---- accuracy

export type Split = "templates" | "half";

/**
 * Held-out parts of the hand-made maps. `templates`: learn from the bank, finance and insurance maps, test on the
 * whole general map. `half`: also learn from half of the general map, split by label, so a label in the test half is
 * in no general row learned from (the same label is in several variants and parts). The holding map is left out of
 * both: its balance sheet and cash flow are the general template's, so it would give the answers away.
 */
export function heldOut(maps: ReturnType<typeof readMaps>, split: Split): { train: MapRow[]; test: MapRow[] } {
  const others = [...maps.banks, ...maps.finance, ...maps.insurance];
  if (split === "templates") return { train: others, test: maps.general };
  const tested = (r: MapRow) => fnv1a(r.label_tr) % 2 === 1;
  return { train: [...others, ...maps.general.filter((r) => !tested(r))], test: maps.general.filter(tested) };
}

/** 32-bit FNV-1a of a string's UTF-16 code units: a fixed split that does not depend on row order. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

export interface Accuracy {
  rows: number;
  correct: number;
  /** Rows the hand-made map gives an item (not `-`), and how many of those were right. */
  mapped: { rows: number; correct: number };
  approve: { rows: number; correct: number };
  byHand: { rows: number; correct: number };
}

/** Compare reviewed suggestions with the hand-made map (the suggestion rows carry the true item). */
export function accuracy(reviewed: readonly [Suggestion, Review][], truth: ReadonlyMap<MapRow, string>): Accuracy {
  const a: Accuracy = {
    rows: 0,
    correct: 0,
    mapped: { rows: 0, correct: 0 },
    approve: { rows: 0, correct: 0 },
    byHand: { rows: 0, correct: 0 },
  };
  for (const [s, r] of reviewed) {
    const want = truth.get(s.row);
    if (want === undefined) continue;
    const ok = s.item === want ? 1 : 0;
    a.rows++;
    a.correct += ok;
    if (want !== "-") {
      a.mapped.rows++;
      a.mapped.correct += ok;
    }
    const pile = r === "approve" ? a.approve : a.byHand;
    pile.rows++;
    pile.correct += ok;
  }
  return a;
}

/** The test rows with their items hidden, and the true items by row. */
export function hideItems(test: readonly MapRow[]): { rows: MapRow[]; truth: Map<MapRow, string> } {
  const truth = new Map<MapRow, string>();
  const rows = test.map((r) => {
    const hidden = { ...r, canonical_item: null };
    truth.set(hidden, r.canonical_item as string);
    return hidden;
  });
  return { rows, truth };
}
