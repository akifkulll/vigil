/**
 * The statement table (#237), rendered from the KATMR 2026/2 statements of the mock API (values from
 * tests/golden/2026_2). Expected text is written by hand.
 */
import { describe, expect, test } from "bun:test";
import type { Statement, StatementColumn } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { columnHeading, StatementTable } from "../src/components/StatementTable.tsx";
import { statements } from "../src/lib/mock-fixtures.ts";

const KATMR = statements["1651411"] ?? {};
const balance = { statement: "balance_sheet", ...KATMR.balance_sheet } as Statement;
const income = { statement: "income_statement", ...KATMR.income_statement } as Statement;

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** The text of each body row, cell by cell. */
const bodyRows = (html: string) =>
  [...(/<tbody>(.*)<\/tbody>/.exec(html)?.[1] ?? "").matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) =>
      text(/<button[^>]*>(.*?)<\/button>/.exec(c[1] ?? "")?.[1] ?? c[1] ?? ""),
    ),
  );

describe("KATMR 2026/2 balance sheet", () => {
  const html = renderToStaticMarkup(<StatementTable statement={balance} />);

  test("title, scale and the period of the column", () => {
    expect(text(/<caption>(.*?)<\/caption>/.exec(html)?.[1] ?? "")).toBe(
      "Finansal durum tablosu (bilanço) · Tutarlar TL",
    );
    expect(text(/<thead>(.*)<\/thead>/.exec(html)?.[1] ?? "")).toBe("Kalem Cari dönem · Dönem sonu 30.06.2026");
  });

  test("rows as filed, totals bold, every value a source button", () => {
    expect(bodyRows(html)).toEqual([
      ["TOPLAM VARLIKLAR", "14.795.418.421"],
      ["TOPLAM KAYNAKLAR", "14.795.418.421"],
    ]);
    expect(html.match(/class="statement-subtotal"/g)).toHaveLength(2);
    expect(html.match(/popovertarget=/gi)).toHaveLength(2);
    // The unit is named once, but read out with each value.
    expect(html).toContain(
      'aria-label="TOPLAM VARLIKLAR, Cari dönem · Dönem sonu 30.06.2026: 14.795.418.421 TL, kaynağı göster"',
    );
  });

  test("in thousand TL, without losing digits", () => {
    const thousand = renderToStaticMarkup(<StatementTable statement={balance} scale="thousand" />);
    expect(bodyRows(thousand)[0]).toEqual(["TOPLAM VARLIKLAR", "14.795.418,421"]);
    expect(thousand).toContain("Tutarlar bin TL");
  });
});

describe("income statement", () => {
  const html = renderToStaticMarkup(<StatementTable statement={income} />);

  test("cumulative and 3-month columns, current and prior, each labelled", () => {
    expect(text(/<thead>(.*)<\/thead>/.exec(html)?.[1] ?? "")).toBe(
      [
        "Kalem",
        "Cari dönem · Kümülatif 01.01.2026 – 30.06.2026",
        "Önceki dönem · Kümülatif 01.01.2025 – 30.06.2025",
        "Cari dönem · 3 aylık 01.04.2026 – 30.06.2026",
        "Önceki dönem · 3 aylık 01.04.2025 – 30.06.2025",
      ].join(" "),
    );
  });

  test("an empty cell shows a dash and still opens its explanation", () => {
    expect(bodyRows(html)).toEqual([
      ["Hasılat", "1.558.895.376", "1.434.008.001", "879.599.263", "694.991.758"],
      ["TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)", "518.267.459", "662.081.978", "189.492.068", "330.145.727"],
      ["Yatırım Faaliyetlerinden Giderler", "—", "-36.464.628", "—", "-36.464.628"],
    ]);
  });

  test("line items are indented, subtotals are not", () => {
    const indented = { ...income, rows: income.rows.map((r) => ({ ...r, level: r.subtotal ? 0 : 1 })) };
    const levels = [...renderToStaticMarkup(<StatementTable statement={indented} />).matchAll(/data-level="(\d)"/g)];
    expect(levels.map((m) => m[1])).toEqual(["1", "0", "1"]);
  });
});

describe("edge cases", () => {
  test("a statement without rows says so", () => {
    const html = renderToStaticMarkup(
      <StatementTable statement={{ statement: "equity_changes", columns: [], rows: [] }} />,
    );
    expect(text(html)).toBe("Özkaynak değişim tablosu: bu raporda değer yok.");
  });

  test("bank columns name their currency part", () => {
    const column: StatementColumn = {
      id: "col-order-class-4",
      comparative: false,
      period: { start: null, end: "2026-06-30", type: "point_in_time", label: "Cari Dönem (TP)", currency_part: "tp" },
    };
    expect(columnHeading(column)).toEqual({ period: "Cari dönem · Dönem sonu · TP", dates: "30.06.2026" });
  });
});
