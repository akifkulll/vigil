/**
 * The finding list's filters and sort (#241): rule, template and quarter filters, sort by size and date, all in the
 * URL so a link can be shared and a reload keeps them. The page is rendered without an API (the test has none), so
 * what it shows is what it read from the URL.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import FindingsPage from "../src/app/bulgular/page.tsx";
import {
  DEFAULT_SORT,
  findingListHref,
  hasFilters,
  parseFindingListQuery,
  RULE_OPTIONS,
  SORT_OPTIONS,
  TEMPLATE_OPTIONS,
  toFindingFilters,
} from "../src/lib/finding-filters.ts";

describe("reading the URL", () => {
  test("every filter and the sort", () => {
    expect(
      parseFindingListQuery({
        rule: "gross_margin_change",
        template: "general",
        quarter: "2026-2",
        sort: "-date",
        cursor: "abc",
      }),
    ).toEqual({ rule: "gross_margin_change", template: "general", quarter: "2026-2", sort: "-date", cursor: "abc" });
  });

  test("nothing given: no filter, sorted by size, largest first", () => {
    expect(parseFindingListQuery({})).toEqual({
      rule: undefined,
      template: undefined,
      quarter: undefined,
      sort: "-size",
      cursor: undefined,
    });
    expect(DEFAULT_SORT).toBe("-size");
  });

  test("values the API would refuse are dropped, so a hand-edited link still opens the list", () => {
    const q = parseFindingListQuery({ rule: "buy_signal", template: "bank", quarter: "2026-7", sort: "price" });
    expect([q.rule, q.template, q.quarter, q.sort]).toEqual([undefined, undefined, undefined, "-size"]);
  });

  test("an empty form field is no filter; a repeated parameter takes the first", () => {
    expect(parseFindingListQuery({ rule: "", template: " ", quarter: ["2026-2", "2026-1"] })).toMatchObject({
      rule: undefined,
      template: undefined,
      quarter: "2026-2",
    });
  });
});

describe("writing the URL", () => {
  test("the same query gives the same link, defaults left out", () => {
    expect(findingListHref({ sort: "-size" })).toBe("/bulgular");
    expect(findingListHref({ quarter: "2026-2", rule: "gross_margin_change", sort: "-date" })).toBe(
      "/bulgular?rule=gross_margin_change&quarter=2026-2&sort=-date",
    );
  });

  test("a link read back gives the query it was made from", () => {
    const q = parseFindingListQuery({
      rule: "restated_comparatives",
      template: "holding",
      quarter: "2025-4",
      sort: "date",
    });
    const back = parseFindingListQuery(Object.fromEntries(new URL(findingListHref(q), "http://x").searchParams));
    expect(back).toEqual(q);
  });

  test("the API gets the filters, the sort and the page", () => {
    const q = parseFindingListQuery({ rule: "gross_margin_change", quarter: "2026-2", cursor: "c2" });
    expect(toFindingFilters(q)).toEqual({
      rule: "gross_margin_change",
      quarter: "2026-2",
      sort: "-size",
      cursor: "c2",
    });
    expect(hasFilters(q)).toBe(true);
    expect(hasFilters(parseFindingListQuery({ sort: "date" }))).toBe(false);
  });
});

describe("the choices", () => {
  test("the three rules, every template, size and date both ways", () => {
    expect(RULE_OPTIONS.map((o) => o.value)).toEqual([
      "gross_margin_change",
      "profit_cash_divergence",
      "restated_comparatives",
    ]);
    expect(TEMPLATE_OPTIONS.map((o) => o.value)).toEqual([
      "general",
      "banks",
      "par-banks",
      "finance",
      "holding",
      "insurance",
    ]);
    expect(SORT_OPTIONS.map((o) => o.value)).toEqual(["-size", "size", "-date", "date"]);
  });

  test("Turkish labels, no 'sinyal' (docs/legal.md)", () => {
    for (const o of [...RULE_OPTIONS, ...TEMPLATE_OPTIONS, ...SORT_OPTIONS]) {
      expect(o.label.toLocaleLowerCase("tr-TR")).not.toContain("sinyal");
    }
  });
});

describe("the page keeps the filters of its URL", () => {
  const render = async (params: Record<string, string>) =>
    renderToStaticMarkup(await FindingsPage({ searchParams: Promise.resolve(params) }));
  const selected = (html: string, id: string) =>
    new RegExp(`<select id="${id}"[^>]*>(.*?)</select>`, "s")
      .exec(html)?.[1]
      ?.match(/<option value="([^"]*)" selected="">/)?.[1];

  test("each select shows the value from the URL, as after a reload", async () => {
    const html = await render({
      rule: "profit_cash_divergence",
      template: "general",
      quarter: "2026-2",
      sort: "-date",
    });
    expect(selected(html, "finding-rule")).toBe("profit_cash_divergence");
    expect(selected(html, "finding-template")).toBe("general");
    expect(selected(html, "finding-quarter")).toBe("2026-2");
    expect(selected(html, "finding-sort")).toBe("-date");
  });

  test("a plain GET form to /bulgular, so filtering works without JavaScript; clearing keeps the sort", async () => {
    const html = await render({ rule: "gross_margin_change", sort: "date" });
    const form = /<form[^>]*>/.exec(html)?.[0] ?? "";
    expect(form).toContain('method="get"');
    expect(form).toContain('action="/bulgular"');
    expect(html).toContain('href="/bulgular?sort=date"');
    expect(html).toContain("Filtreleri temizle");
    expect(await render({})).not.toContain("Filtreleri temizle");
  });

  test("an API that cannot be reached says so, and the filters stay usable", async () => {
    const html = await render({ quarter: "2026-2" });
    expect(html).toContain('role="alert"');
    expect(selected(html, "finding-quarter")).toBe("2026-2");
  });
});
