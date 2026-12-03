/**
 * Company page 3-month / cumulative toggle (#245): a clearly labelled toggle on income and cash flow; the 3-month
 * values are asked from the API (`view=three_month`), never computed in the browser; values and labels change
 * together. The page runs against the development mock API, whose KATMR statements are the golden filing's.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import CompanyPage from "../src/app/sirketler/[code]/page.tsx";
import { companyPageHref, STATEMENT_VIEWS, statementView } from "../src/lib/company-page.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";
import { mockApiPath } from "../src/lib/mock-mode.ts";

let requested: URL[];
let fetchSpy: ReturnType<typeof spyOn>;
beforeEach(() => {
  requested = [];
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(String(input));
    requested.push(url);
    return handleMockRequest(new Request(`http://127.0.0.1${mockApiPath}${url.pathname}${url.search}`, init));
  }) as typeof fetch);
});
afterEach(() => fetchSpy.mockRestore());

const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await CompanyPage({ params: Promise.resolve({ code: "KATMR" }), searchParams: Promise.resolve(query) }),
  );
/** The body of the tab panel at `index` (0 balance sheet, 1 income statement, 2 cash flow). */
const panel = (html: string, index: number) =>
  html
    .split(/<div[^>]*role="tabpanel"/)
    .slice(1)
    [index]?.split(/<div[^>]*role="tabpanel"/)[0] ?? "";
const views = (path: string) =>
  requested.filter((u) => u.pathname.endsWith(path)).map((u) => u.searchParams.get("view") ?? "(none)");
const periodTypes = (html: string) => [...html.matchAll(/data-period-type="(\w+)"/g)].map((m) => m[1]);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("the view in the URL", () => {
  test("kumulatif (default) and 3ay", () => {
    expect(STATEMENT_VIEWS.map((v) => [v.id, v.view])).toEqual([
      ["kumulatif", "cumulative"],
      ["3ay", "three_month"],
    ]);
    expect(statementView(undefined).view).toBe("cumulative");
    expect(statementView("3ay").view).toBe("three_month");
    expect(statementView("monthly").view).toBe("cumulative");
  });

  test("page links keep only what is given", () => {
    expect(companyPageHref("KATMR", { tablo: "gelir", gosterim: "3ay" })).toBe(
      "/sirketler/KATMR?tablo=gelir&gosterim=3ay",
    );
    expect(companyPageHref("KATMR", {})).toBe("/sirketler/KATMR");
  });
});

describe("the toggle", () => {
  test("on income and cash flow only; the balance sheet is a point in time", async () => {
    const html = await render();
    expect(panel(html, 0)).not.toContain('aria-label="Dönem gösterimi"');
    expect(panel(html, 1)).toContain('aria-label="Dönem gösterimi"');
    expect(panel(html, 2)).toContain('aria-label="Dönem gösterimi"');
  });

  test("clearly labelled: both options, the selected one marked and said in full", async () => {
    const income = panel(await render(), 1);
    expect(text(income)).toContain("Kümülatif 3 aylık Gösterilen: Kümülatif (yıl başından itibaren)");
    expect(income).toMatch(/aria-current="true"[^>]*>Kümülatif</);
  });

  test("each option links to its view on the same tab, keeping the chosen report", async () => {
    const income = panel(await render({ rapor: "1651411" }), 1);
    expect(income).toContain('href="/sirketler/KATMR?rapor=1651411&amp;tablo=gelir&amp;gosterim=3ay"');
    expect(income).toContain('href="/sirketler/KATMR?rapor=1651411&amp;tablo=gelir&amp;gosterim=kumulatif"');
  });
});

describe("values and labels change together", () => {
  test("cumulative: the API is asked for the cumulative view and the columns say Kümülatif", async () => {
    const income = panel(await render(), 1);
    expect(views("/statements/income_statement")).toEqual(["cumulative"]);
    expect(periodTypes(income)).toEqual(["cumulative", "cumulative"]);
    expect(income).toContain("01.01.2026 – 30.06.2026");
  });

  test("3-month: the API is asked for the 3-month view and the columns say 3 aylık, with the quarter's dates", async () => {
    const income = panel(await render({ gosterim: "3ay", tablo: "gelir" }), 1);
    expect(views("/statements/income_statement")).toEqual(["three_month"]);
    expect(periodTypes(income)).toEqual(["three_month", "three_month"]);
    expect(income).toContain("01.04.2026 – 30.06.2026");
    expect(income).not.toContain("01.01.2026 – 30.06.2026");
    expect(income).toMatch(/aria-current="true"[^>]*>3 aylık</);
    expect(text(income)).toContain("Gösterilen: 3 aylık (tek çeyrek)");
  });

  test("the values themselves differ between the two views", async () => {
    const amounts = (html: string) =>
      [...html.matchAll(/class="[^"]*statement-amount[^"]*"[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
    const cumulative = amounts(panel(await render(), 1));
    const quarter = amounts(panel(await render({ gosterim: "3ay" }), 1));
    expect(cumulative.length).toBeGreaterThan(0);
    expect(quarter).not.toEqual(cumulative);
  });

  test("the balance sheet is always asked without a view", async () => {
    await render({ gosterim: "3ay" });
    expect(views("/statements/balance_sheet")).toEqual(["(none)"]);
  });

  test("cash flow is filed cumulative only: its 3-month view says so instead of an empty table", async () => {
    const cash = panel(await render({ gosterim: "3ay", tablo: "nakit" }), 2);
    expect(views("/statements/cash_flow")).toEqual(["three_month"]);
    expect(text(cash)).toContain("yalnızca kümülatif bildirilir");
    expect(cash).not.toContain("<table");
  });
});
