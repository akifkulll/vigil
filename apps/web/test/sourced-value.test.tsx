/**
 * A value with its source (#234). The values are the KATMR 2026/2 gross profit cell (docs/API.md "Source"), a
 * computed ratio, an empty cell and a value that cannot be computed; the expected text is written by hand.
 */
import { describe, expect, test } from "bun:test";
import type { Source, Value } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { SourcedValue } from "../src/components/SourcedValue.tsx";
import { formatValue, statementOfTable } from "../src/lib/values.ts";

const SOURCE: Source = {
  system: "KAP",
  document_id: "1651411",
  company_code: "KATMR",
  report: { year: 2026, quarter: 2, consolidation: "consolidated" },
  table: "general_role_310003",
  row: "general_role_310003-row-5",
  row_label: "TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)",
  column: "col-order-class-6",
  period_label: "Cari Dönem 3 Aylık 01.04.2026 - 30.06.2026",
  shown_value: "189.492.068",
  scale: "TL",
  published_at: "2026-08-17T16:05:18Z",
  url: "https://www.kap.org.tr/tr/Bildirim/1651411",
};

const READ: Value = {
  status: "ok",
  value: "189492068",
  unit: "TRY",
  period: {
    start: "2026-04-01",
    end: "2026-06-30",
    type: "three_month",
    label: SOURCE.period_label,
    currency_part: "total",
  },
  source: SOURCE,
};

const render = (value: Value) => renderToStaticMarkup(<SourcedValue value={value} label="Brüt kâr, 2026 Ç2" />);
/** The text of the HTML, tags removed. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("a value read from a filing", () => {
  const html = render(READ);

  test("the button shows the amount and opens the popover", () => {
    const button = /<button[^>]*>([^<]*)<\/button>/.exec(html);
    expect(button?.[1]).toBe("189.492.068 TL");
    const target = /popovertarget="([^"]+)"/i.exec(html)?.[1];
    expect(target).toBeDefined();
    expect(html).toContain(`id="${target}" popover="auto" role="dialog"`);
    expect(html).toContain('aria-label="Brüt kâr, 2026 Ç2: 189.492.068 TL, kaynağı göster"');
  });

  test("the popover: disclosure, statement, row, column, period and a link to KAP", () => {
    const shown = text(html);
    for (const part of [
      "Bildirim 1651411 · KATMR · 2026 2. çeyrek · konsolide",
      "Tablo Kâr veya zarar tablosu",
      "Satır TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR) general_role_310003-row-5",
      "Sütun Cari Dönem 3 Aylık 01.04.2026 - 30.06.2026 col-order-class-6",
      "Dönem 3 aylık · 01.04.2026 – 30.06.2026",
      "Dosyadaki değer 189.492.068 (TL)",
      // 16:05 UTC is 19:05 in Istanbul.
      "Yayın 17.08.2026 19:05",
    ])
      expect(shown).toContain(part);
    expect(html).toContain('href="https://www.kap.org.tr/tr/Bildirim/1651411"');
    expect(shown).toContain("KAP'ta aç");
  });
});

describe("other values", () => {
  test("computed: the formula instead of a source", () => {
    const html = render({
      status: "ok",
      value: "0.215430",
      unit: "ratio",
      calculation: {
        formula: "gross_profit / revenue",
        definition: { id: "gross_margin", version: "2026-11-01", url: "/methodology/gross_margin" },
        steps: [],
      },
    });
    expect(text(html)).toContain("%21,543 Hesaplanan değer: gross_profit / revenue");
  });

  test("an empty cell", () => {
    const html = render({ status: "not_reported", value: null, unit: "TRY" });
    expect(text(html)).toBe("— Şirket bu hücreyi boş bırakmış.");
    expect(html).toContain('data-status="not_reported"');
  });

  test("not computable: the reason and the data needed", () => {
    const html = render({
      status: "not_computable",
      value: null,
      unit: "ratio",
      reason: { code: "missing_input", message: "Satışların maliyeti raporda yok.", needs: ["cost_of_sales"] },
    });
    expect(text(html)).toBe("Hesaplanamaz Satışların maliyeti raporda yok. Gereken veri: cost_of_sales");
  });
});

describe("helpers", () => {
  test.each([
    ["general_role_210015", "Finansal durum tablosu (bilanço)"],
    ["banks_role_210510", "Nazım hesaplar"],
    ["general_role_310003", "Kâr veya zarar tablosu"],
    ["general_role_420003", "Diğer kapsamlı gelir tablosu"],
    ["general_role_520003", "Nakit akış tablosu"],
    ["holding_role_610003", "Özkaynak değişim tablosu"],
    ["other", "other"],
  ])("%s is %s", (table, name) => {
    expect(statementOfTable(table)).toBe(name);
  });

  test("units", () => {
    expect(formatValue({ status: "ok", value: "-2596", unit: "bps" })).toBe("-25,96 yüzde puan");
    expect(formatValue({ status: "ok", value: "-2596.05457859836", unit: "bps" })).toBe("-25,96 yüzde puan");
    expect(formatValue({ status: "ok", value: "abc", unit: "bps" })).toBe("abc");
    expect(formatValue({ status: "ok", value: "", unit: "bps" })).toBe("");
    expect(formatValue({ status: "ok", value: "45", unit: "days" })).toBe("45 gün");
    expect(formatValue({ status: "ok", value: "12", unit: "count" })).toBe("12");
  });
});
