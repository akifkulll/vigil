/**
 * Finding card calculation steps (#247): ordered steps with formulas and results, the rule code and the threshold
 * version, neutral wording. Done when an analyst can redo the KATMR S1 result from the card: the test below does
 * exactly that, reading only what the card shows. The page runs against the development mock API, whose S1 finding
 * is the worked example of docs/API.md on KATMR's golden filing.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import FindingPage from "../src/app/bulgular/[id]/page.tsx";
import { ruleCode } from "../src/lib/methodology.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";
import { findingDetail } from "../src/lib/mock-fixtures.ts";
import { mockApiPath } from "../src/lib/mock-mode.ts";

let fetchSpy: ReturnType<typeof spyOn>;
beforeEach(() => {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(String(input));
    return handleMockRequest(new Request(`http://127.0.0.1${mockApiPath}${url.pathname}${url.search}`, init));
  }) as typeof fetch);
});
afterEach(() => fetchSpy.mockRestore());

const ID = "2026-2-KATMR-gross_margin_change";
const card = async (id = ID) => renderToStaticMarkup(await FindingPage({ params: Promise.resolve({ id }) }));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
/** The list item of one step, by its id. */
const step = (html: string, id: string) => new RegExp(`<li data-step="${id}">(.*?)</li>`, "s").exec(html)?.[1] ?? "";
/** The amount an input step shows, as the analyst reads it: `189.492.068 TL` → 189492068. */
const amount = (html: string, id: string) => {
  const shown = /<button[^>]*class="sourced-value"[^>]*>([^<]+)<\/button>/.exec(step(html, id))?.[1] ?? "";
  expect(shown).toMatch(/^-?[\d.]+ TL$/);
  return Number(shown.replace(/ TL$/, "").replaceAll(".", ""));
};
const result = (html: string, id: string) => /class="calculation-result">([^<]+)</.exec(step(html, id))?.[1] ?? "";

describe("the steps", () => {
  test("every step of the calculation, in the API's order", async () => {
    const html = await card();
    const order = [...html.matchAll(/<li data-step="(\w+)">/g)].map((m) => m[1]);
    expect(order).toEqual(findingDetail.calculation.steps.map((s) => s.id));
  });

  test("inputs show their value; formulas show the formula and the result", async () => {
    const html = await card();
    expect(text(step(html, "revenue_q"))).toContain("revenue_q Hasılat, 3 aylık, 2026 =");
    expect(text(step(html, "margin_q"))).toBe("margin_q Brüt marj, 2026 Ç2 = gross_profit_q / revenue_q = 0.215430");
    expect(text(html)).toContain(`Formül: ${findingDetail.calculation.formula}`);
  });

  test("the last step is the finding's size, also shown formatted", async () => {
    const html = await card();
    expect(text(step(html, "change_bps"))).toMatch(/= -2596 \(-25,96 yüzde puan\)$/);
    expect(text(html)).toContain("Değişim -25,96 yüzde puan");
  });
});

describe("an analyst can redo the KATMR S1 result from the card", () => {
  test("from the four amounts shown, the two margins and the change come out as the card says", async () => {
    const html = await card();
    const margin = amount(html, "gross_profit_q") / amount(html, "revenue_q");
    const prior = amount(html, "gross_profit_q_prior") / amount(html, "revenue_q_prior");
    expect(margin.toFixed(6)).toBe(result(html, "margin_q"));
    expect(prior.toFixed(6)).toBe(result(html, "margin_q_prior"));
    expect(String(Math.round((margin - prior) * 10_000))).toBe(result(html, "change_bps"));
  });
});

describe("rule and thresholds", () => {
  test("the rule code and id", async () => {
    expect(ruleCode("gross_margin_change")).toBe("S1");
    expect(ruleCode("something_new")).toBe("something_new");
    expect(text(await card())).toContain("Kural S1 · gross_margin_change");
  });

  test("the thresholds with their version", async () => {
    const out = text(await card());
    expect(out).toContain(`Eşik sürümü ${findingDetail.config_version}`);
    expect(out).toContain("min_revenue_try = 100.000.000");
    expect(out).toContain("min_abs_change_bps = 1.000");
  });
});

describe("wording", () => {
  test("a change, never a warning, a signal or advice", async () => {
    const out = text(await card()).toLocaleLowerCase("tr-TR");
    expect(out).toContain("değişim");
    for (const word of ["uyarı", "sinyal", "tavsiye", "alarm", "risk", "öneri", "satın al", "sat "]) {
      expect(out).not.toContain(word);
    }
  });
});

describe("errors", () => {
  test("an unknown finding is an error on the card, and the methodology link stays", async () => {
    const html = await card("2026-2-NONE-x");
    expect(html).toContain('role="alert"');
    expect(html).toContain('href="/metodoloji');
    expect(html).not.toContain("data-step");
  });
});
