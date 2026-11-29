/**
 * Row-mapping suggestions (#42). Rows are written by hand; the model is replaced by a function that answers as a
 * provider would. The held-out split is checked on the real maps.
 */
import { describe, expect, test } from "bun:test";
import { fact } from "../../../packages/core/test/helpers.ts";
import { LlmError } from "../src/llm.ts";
import {
  accuracy,
  fnv1a,
  heldOut,
  hideItems,
  labelSimilarity,
  type MapRow,
  parseCsv,
  parseLlmAnswer,
  REVIEW_COLUMNS,
  readItems,
  readMaps,
  review,
  reviewCsv,
  type Suggestion,
  suggestByLabel,
  suggestByLlm,
  toCsv,
  unknownRows,
} from "../src/row-suggest.ts";
import type { StoredLlmSettings } from "../src/settings.ts";

const row = (label: string, item: string | null, fields: Partial<MapRow> = {}): MapRow => ({
  template_family: "general",
  role_code: "210015",
  statement: "BALANCE_SHEET",
  part: "current_assets",
  row: 1,
  label_tr: label,
  canonical_item: item,
  ...fields,
});
const OLLAMA: StoredLlmSettings = { provider: "ollama", model: "m", base_url: null, api_key: null };

describe("csv", () => {
  test("quoted fields with commas, quotes and line breaks survive a round trip", () => {
    const rows = [
      ["a", "b, c", 'say "x"'],
      ["1", "line\nbreak", ""],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("unknownRows", () => {
  const maps = [
    row("Nakit ve Nakit Benzerleri", "cash_and_equivalents", { row: 4 }),
    row("Ticari Alacaklar", "trade_receivables_current", { row: 22 }),
    row("TOPLAM DÖNEN VARLIKLAR", "total_current_assets", { row: 55 }),
    row("Ticari Alacaklar", "trade_receivables_noncurrent", { part: "noncurrent_assets", row: 60 }),
  ];
  const f = (n: number, label: string) =>
    fact({
      template_family: "general",
      role_code: "210015",
      statement_type: "BALANCE_SHEET",
      row_id: `general_role_210015-row-${n}`,
      label_tr: label,
    });

  test("rows known by label are left out, even when their number moved; a new row takes the part before it", () => {
    // A later period: every row moved down by 2, and two rows are new.
    const filing = {
      facts: [
        f(6, "Nakit ve Nakit Benzerleri"),
        f(6, "Nakit ve Nakit Benzerleri"),
        f(24, "Ticari Alacaklar"),
        f(25, "Kripto Varlıklar"),
        f(57, "TOPLAM DÖNEN VARLIKLAR"),
        f(62, "Ticari Alacaklar"),
        f(63, "Uzun Vadeli Kripto Varlıklar"),
      ],
    };
    expect(unknownRows([filing], maps).map((r) => [r.row, r.label_tr, r.part, r.canonical_item])).toEqual([
      [25, "Kripto Varlıklar", "current_assets", null],
      // The second Ticari Alacaklar is the non-current one (closest row number), so the part after it is too.
      [63, "Uzun Vadeli Kripto Varlıklar", "noncurrent_assets", null],
    ]);
  });

  test("a new role: every row is unknown, with no part", () => {
    const rows = unknownRows(
      [{ facts: [{ ...f(3, "Hasılat"), role_code: "310099", row_id: "general_role_310099-row-3" }] }],
      maps,
    );
    expect(rows.map((r) => [r.role_code, r.part])).toEqual([["310099", ""]]);
  });
});

describe("labelSimilarity", () => {
  test("case, Turkish letters and punctuation do not matter", () => {
    expect(labelSimilarity("TOPLAM VARLIKLAR", "Toplam Varlıklar")).toBe(1);
    expect(labelSimilarity("MADDİ DURAN VARLIKLAR (Net)", "Maddi Duran Varlıklar")).toBe(1);
  });

  test("half the words in common", () => {
    expect(labelSimilarity("Ticari Alacaklar", "Ticari Borçlar")).toBe(0.5);
  });

  test("no words in common, or only filler words", () => {
    expect(labelSimilarity("Stoklar", "Şerefiye")).toBe(0);
    expect(labelSimilarity("ve ile", "ve")).toBe(0);
  });
});

describe("suggestByLabel", () => {
  const examples = [
    row("Ticari Alacaklar", "trade_receivables_current"),
    row("Ticari Alacaklar", "trade_receivables_noncurrent", { part: "noncurrent_assets" }),
    row("İlişkili Taraflardan Ticari Alacaklar", "-"),
    row("Hasılat", "revenue", { statement: "INCOME_STATEMENT", part: "profit_or_loss" }),
  ];

  test("the same label in the same part decides, with full confidence", () => {
    const [s] = suggestByLabel([row("TİCARİ ALACAKLAR", null, { part: "noncurrent_assets" })], examples);
    expect([s?.item, s?.confidence, s?.note]).toEqual(["trade_receivables_noncurrent", 1, null]);
  });

  test("rows of other statements are not used", () => {
    const [s] = suggestByLabel([row("Hasılat", null)], examples);
    expect(s?.item).not.toBe("revenue");
  });

  test("with no rows in the same part, the whole statement is used", () => {
    const [s] = suggestByLabel([row("Ticari Alacaklar", null, { part: "elsewhere" })], examples);
    expect(
      s?.neighbours
        .map((n) => n.item)
        .slice(0, 2)
        .sort(),
    ).toEqual(["trade_receivables_current", "trade_receivables_noncurrent"]);
    // Two items equally likely: the confidence is halved.
    expect(s?.confidence).toBe(0.5);
    expect(s?.note).toStartWith("close to");
  });

  test("no similar label: no item, no confidence", () => {
    const [s] = suggestByLabel([row("Şerefiye", null)], examples);
    expect([s?.item, s?.confidence, s?.note]).toEqual(["-", 0, "no similar label"]);
  });
});

const suggestion = (label: string, item: string, confidence: number, fields: Partial<MapRow> = {}): Suggestion => ({
  row: row(label, null, fields),
  item,
  confidence,
  source: "label",
  neighbours: [],
  note: null,
});

describe("review", () => {
  test("approve at 0.9 or more, map by hand below", () => {
    const r = review([suggestion("a", "x", 0.9), suggestion("b", "y", 0.89)]);
    expect(r.map(([, v]) => v)).toEqual(["approve", "map by hand"]);
  });

  test("an item suggested twice in one role is mapped by hand, both times", () => {
    const r = review([
      suggestion("a", "x", 1, { row: 1 }),
      suggestion("b", "x", 1, { row: 2 }),
      suggestion("c", "x", 1, { row: 3, role_code: "310003" }),
      suggestion("d", "-", 1, { row: 4 }),
      suggestion("e", "-", 1, { row: 5 }),
    ]);
    expect(r.map(([s, v]) => `${s.row.row} ${v}`)).toEqual([
      "1 map by hand",
      "2 map by hand",
      "3 approve",
      "4 approve",
      "5 approve",
    ]);
    expect(r[0]?.[0].note).toBe("x suggested for more than one row");
  });

  test("the review file: approvals first, an empty approved_item column for the person", () => {
    const [header, ...rows] = parseCsv(reviewCsv(review([suggestion("b, c", "y", 0.2), suggestion("a", "x", 1)])));
    expect(header).toEqual([...REVIEW_COLUMNS]);
    expect(rows.map((r) => [r[0], r[6], r[7], r[8], r.at(-1)])).toEqual([
      ["approve", "a", "x", "1.00", ""],
      ["map by hand", "b, c", "y", "0.20", ""],
    ]);
  });
});

describe("the model", () => {
  const items = new Map([
    ["revenue", "Revenue"],
    ["cost_of_sales", "Cost of sales"],
  ]);
  // The items come from another variant (310000); in 310003 the rows before are known, without an item.
  const examples = [
    row("Hasılat", "revenue", { statement: "INCOME_STATEMENT", part: "profit_or_loss", role_code: "310000", row: 3 }),
    row("Satışların Maliyeti", "cost_of_sales", { statement: "INCOME_STATEMENT", role_code: "310000", row: 4 }),
    row("Brüt Satışlar", "-", { statement: "INCOME_STATEMENT", role_code: "310003", row: 1 }),
    row("Diğer", "-", { statement: "INCOME_STATEMENT", role_code: "310003", row: 2 }),
    row("Stoklar", "inventories"),
  ];
  const is = (label: string, n: number) =>
    suggestion(label, "-", 0.1, { statement: "INCOME_STATEMENT", part: "profit_or_loss", role_code: "310003", row: n });

  test("the prompt lists the items of these statements and each row after the rows before it", async () => {
    const prompts: string[] = [];
    await suggestByLlm([is("Satış Gelirleri", 5)], examples, items, OLLAMA, {
      complete: async (_s, r) => {
        prompts.push(r.prompt);
        expect(r.json).toBe(true);
        return "{}";
      },
    });
    const [p] = prompts;
    expect(p).toContain('- revenue: Revenue (e.g. "Hasılat")');
    expect(p).toContain('- cost_of_sales: Cost of sales (e.g. "Satışların Maliyeti")');
    expect(p).not.toContain("inventories");
    expect(p).toContain('1. [general INCOME_STATEMENT, part profit_or_loss] "Satış Gelirleri"');
    expect(p).toContain('(after: "Brüt Satışlar", "Diğer")');
  });

  test("an item a row of the same role already has is not offered, and not accepted", async () => {
    const own = [
      ...examples,
      row("Hasılat", "revenue", { statement: "INCOME_STATEMENT", part: "profit_or_loss", role_code: "310003", row: 3 }),
    ];
    const prompts: string[] = [];
    const {
      suggestions: [s],
    } = await suggestByLlm([is("Satış Gelirleri", 5)], own, items, OLLAMA, {
      complete: async (_s, r) => {
        prompts.push(r.prompt);
        return '{"answers":[{"n":1,"item":"revenue","confidence":1}]}';
      },
    });
    expect(prompts[0]).not.toContain("- revenue:");
    expect(prompts[0]).toContain("- cost_of_sales:");
    expect([s?.item, s?.source]).toEqual(["-", "label"]);
  });

  test("a batch never mixes roles; answers come back in the order given", async () => {
    const seen: string[][] = [];
    const b = is("b", 6);
    const rows = [is("a", 5), { ...b, row: { ...b.row, role_code: "310000" } }, is("c", 7)];
    const { suggestions: out } = await suggestByLlm(rows, examples, items, OLLAMA, {
      complete: async (_s, r) => {
        seen.push([...r.prompt.matchAll(/^\d+\. \[[^\]]*\] "(\w)"/gm)].map((m) => m[1] as string));
        return "{}";
      },
    });
    expect(seen).toEqual([["a", "c"], ["b"]]);
    expect(out.map((s) => s.row.label_tr)).toEqual(["a", "b", "c"]);
  });

  test("answered rows take the model's item; unanswered or unknown items keep the label suggestion", async () => {
    const { suggestions: out } = await suggestByLlm([is("a", 5), is("b", 6), is("c", 7)], examples, items, OLLAMA, {
      complete: async () =>
        'Sure: {"answers": [{"n": 1, "item": "revenue", "confidence": 0.95}, {"n": 2, "item": "made_up", "confidence": 1}]}',
    });
    expect(out.map((s) => [s.item, s.confidence, s.source, s.note])).toEqual([
      ["revenue", 0.95, "llm", null],
      ["-", 0.1, "label", "no answer from the model"],
      ["-", 0.1, "label", "no answer from the model"],
    ]);
  });

  test("a provider failure keeps the answers so far; the other rows keep the label suggestion", async () => {
    let calls = 0;
    const rows = [1, 2, 3].map((n) => is(`r${n}`, n + 20));
    const r = await suggestByLlm(rows, examples, items, OLLAMA, {
      batch: 1,
      complete: async () => {
        calls++;
        if (calls === 2) throw new LlmError("gemini: HTTP 429: quota");
        return '{"answers":[{"n":1,"item":"revenue","confidence":0.9}]}';
      },
    });
    expect(calls).toBe(2);
    expect(r.stopped).toBe("gemini: HTTP 429: quota");
    expect(r.suggestions.map((s) => [s.item, s.source, s.note])).toEqual([
      ["revenue", "llm", null],
      ["-", "label", "the model stopped before this row"],
      ["-", "label", "the model stopped before this row"],
    ]);
  });

  test("an error that is not the provider's is not swallowed", async () => {
    const r = suggestByLlm([is("a", 30)], examples, items, OLLAMA, {
      complete: async () => {
        throw new TypeError("bug");
      },
    });
    await expect(r).rejects.toThrow("bug");
  });

  test("rows go to the model in batches", async () => {
    let calls = 0;
    const rows = [1, 2, 3, 4, 5].map((n) => is(`r${n}`, n + 10));
    const progress: string[] = [];
    await suggestByLlm(rows, examples, items, OLLAMA, {
      batch: 2,
      complete: async () => {
        calls++;
        return "{}";
      },
      progress: (d, t) => progress.push(`${d}/${t}`),
    });
    expect(calls).toBe(3);
    expect(progress).toEqual(["2/5", "4/5", "5/5"]);
  });

  test("parseLlmAnswer: JSON inside other text; out-of-range rows dropped; confidence kept in 0–1", () => {
    const allowed = new Set(["revenue"]);
    const a = parseLlmAnswer(
      'x {"answers":[{"n":1,"item":"revenue","confidence":7},{"n":2,"item":"-"},{"n":9,"item":"revenue"}]} y',
      2,
      allowed,
    );
    expect([...a]).toEqual([
      [1, { item: "revenue", confidence: 1 }],
      [2, { item: "-", confidence: 0.5 }],
    ]);
    expect(parseLlmAnswer("not json", 2, allowed).size).toBe(0);
  });
});

describe("accuracy on the hand-made maps", () => {
  const maps = readMaps();

  test("templates: learn from banks, finance and insurance; test on the general map", () => {
    const { train, test } = heldOut(maps, "templates");
    expect(new Set(train.map((r) => r.template_family))).toEqual(
      new Set(["banks", "par-banks", "finance", "insurance"]),
    );
    expect(test).toEqual(maps.general);
  });

  test("half: no label of the general rows tested is in a general row learned from; no holding rows", () => {
    const { train, test } = heldOut(maps, "half");
    const learned = new Set(train.filter((r) => r.template_family === "general").map((r) => r.label_tr));
    expect(test.filter((r) => learned.has(r.label_tr))).toEqual([]);
    expect(train.some((r) => r.template_family === "holding")).toBe(false);
    expect(test.length).toBeGreaterThan(maps.general.length / 4);
    expect(test.length).toBeLessThan((maps.general.length * 3) / 4);
  });

  test("fnv1a is the 32-bit FNV-1a hash", () => {
    // Published test vectors.
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
  });

  test("accuracy counts each pile against the hidden items", () => {
    const { rows, truth } = hideItems([row("a", "x"), row("b", "-"), row("c", "y", { role_code: "310003" })]);
    expect(rows.every((r) => r.canonical_item === null)).toBe(true);
    const [a, b, c] = rows as [MapRow, MapRow, MapRow];
    const s = (r: MapRow, item: string, confidence: number): Suggestion => ({
      row: r,
      item,
      confidence,
      source: "label",
      neighbours: [],
      note: null,
    });
    expect(accuracy(review([s(a, "x", 1), s(b, "-", 0.2), s(c, "x", 0.95)]), truth)).toEqual({
      rows: 3,
      correct: 2,
      mapped: { rows: 2, correct: 1 },
      approve: { rows: 2, correct: 1 },
      byHand: { rows: 1, correct: 1 },
    });
  });

  test("every item of the maps has a definition the model is shown", () => {
    const items = readItems();
    const used = new Set(
      Object.values(maps)
        .flat()
        .map((r) => r.canonical_item)
        .filter((i) => i !== "-"),
    );
    expect([...used].filter((i) => !items.has(i as string))).toEqual([]);
  });
});
