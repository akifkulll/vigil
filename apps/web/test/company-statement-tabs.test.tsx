/**
 * Company page statement tabs (#244): balance sheet, income statement and cash flow in tabs of the statement table
 * (#237); the open tab in the URL (`?tablo=`); a loading state while the page loads and an error state per tab.
 * The page is rendered against a stubbed `fetch`.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { CompanyDetail, Statement, StatementName } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import CompanyLoading from "../src/app/sirketler/[code]/loading.tsx";
import CompanyPage from "../src/app/sirketler/[code]/page.tsx";
import { STATEMENT_TITLES } from "../src/components/StatementTable.tsx";
import { STATEMENT_TABS, statementTab } from "../src/lib/company-page.ts";

const COMPANY: CompanyDetail = {
  code: "KATMR",
  codes: ["KATMR"],
  title: "KATMERCİLER",
  template: "general",
  sector: null,
  member_id: null,
  latest_report: { document_id: "300", year: 2026, quarter: 2, quality: "pass" },
  reports: [
    {
      document_id: "300",
      year: 2026,
      quarter: 2,
      quality: "pass",
      consolidation: "consolidated",
      published_at: null,
      corrects: null,
    },
  ],
};

/** Statements whose request fails, by name; the API answers with its error shape. */
let failing: Set<string>;
let fetchSpy: ReturnType<typeof spyOn>;
beforeEach(() => {
  failing = new Set();
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
    const { pathname } = new URL(String(input));
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (pathname.endsWith("/companies/KATMR")) return json(COMPANY);
    if (pathname.includes("/companies/"))
      return json({ error: { code: "not_found", message: "Şirket bulunamadı.", details: {} } }, 404);
    const name = (pathname.split("/").at(-1) ?? "") as StatementName;
    if (failing.has(name)) return json({ error: { code: "internal", message: "Tablo okunamadı.", details: {} } }, 500);
    return json({ document_id: "300", statement: name, columns: [], rows: [] } satisfies Partial<Statement>);
  }) as typeof fetch);
});
afterEach(() => fetchSpy.mockRestore());

const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await CompanyPage({ params: Promise.resolve({ code: "KATMR" }), searchParams: Promise.resolve(query) }),
  );
const tabs = (html: string) =>
  [...html.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*>(.*?)<\/button>/g)].map(
    ([, selected, label]) => ({ label, selected: selected === "true" }),
  );
/** The panels in tab order, with whether each is hidden. */
const panels = (html: string) =>
  [...html.matchAll(/<div[^>]*role="tabpanel"([^>]*)>(.*?)<\/div>(?=<div[^>]*role="tabpanel"|<\/div>)/gs)].map(
    ([, attrs, body]) => ({ hidden: (attrs ?? "").includes("hidden"), body: body ?? "" }),
  );

describe("the tab in the URL", () => {
  test("bilanco, gelir, nakit; anything else is the balance sheet", () => {
    expect(STATEMENT_TABS.map((t) => [t.id, t.statement])).toEqual([
      ["bilanco", "balance_sheet"],
      ["gelir", "income_statement"],
      ["nakit", "cash_flow"],
    ]);
    expect(statementTab("nakit").statement).toBe("cash_flow");
    expect(statementTab(undefined).id).toBe("bilanco");
    expect(statementTab("x").id).toBe("bilanco");
  });
});

describe("the tabs", () => {
  test("three tabs, the balance sheet open by default", async () => {
    expect(tabs(await render())).toEqual([
      { label: "Bilanço", selected: true },
      { label: "Gelir tablosu", selected: false },
      { label: "Nakit akışı", selected: false },
    ]);
  });

  test("?tablo= opens that tab, as after a reload", async () => {
    const html = await render({ tablo: "gelir" });
    expect(tabs(html).find((t) => t.selected)?.label).toBe("Gelir tablosu");
    expect(panels(html).map((p) => p.hidden)).toEqual([true, false, true]);
  });

  test("each tab shows its own statement", async () => {
    const html = await render();
    const shown = panels(html);
    expect(shown).toHaveLength(3);
    STATEMENT_TABS.forEach((t, i) => {
      expect(shown[i]?.body).toContain(STATEMENT_TITLES[t.statement]);
    });
  });

  test("a statement that fails is an error in its own tab; the others still show", async () => {
    failing.add("income_statement");
    const shown = panels(await render());
    expect(shown[1]?.body).toContain('role="alert"');
    expect(shown[1]?.body).toContain("Gelir tablosu yüklenemedi: Tablo okunamadı.");
    expect(shown[0]?.body).toContain(STATEMENT_TITLES.balance_sheet);
    expect(shown[2]?.body).toContain(STATEMENT_TITLES.cash_flow);
  });

  test("no tabs without a report", async () => {
    const html = renderToStaticMarkup(
      await CompanyPage({ params: Promise.resolve({ code: "NONE" }), searchParams: Promise.resolve({}) }),
    );
    expect(html).not.toContain('role="tablist"');
  });
});

describe("loading", () => {
  test("a polite status while the page loads", () => {
    const html = renderToStaticMarkup(<CompanyLoading />);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("yükleniyor");
  });
});
