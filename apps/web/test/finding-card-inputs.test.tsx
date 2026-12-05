/**
 * Finding card inputs with sources (#248): an inputs table with the source popover (#234) on each value, and a link
 * to the KAP disclosure. Done when every input has a working source link: each input of the mock S1 finding (KATMR's
 * golden filing) is checked to link to its own disclosure on kap.org.tr.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Calculation } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import FindingPage from "../src/app/bulgular/[id]/page.tsx";
import { FindingInputs } from "../src/components/FindingInputs.tsx";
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

const card = async () =>
  renderToStaticMarkup(await FindingPage({ params: Promise.resolve({ id: "2026-2-KATMR-gross_margin_change" }) }));
const row = (html: string, id: string) => new RegExp(`<tr data-input="${id}">(.*?)</tr>`, "s").exec(html)?.[1] ?? "";
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const INPUTS = findingDetail.calculation.steps.flatMap((s) => ("value" in s ? [s] : []));

describe("the inputs table on the card", () => {
  test("one row per input, in the calculation's order", async () => {
    const html = await card();
    expect([...html.matchAll(/<tr data-input="(\w+)">/g)].map((m) => m[1])).toEqual(INPUTS.map((s) => s.id));
    expect(INPUTS).toHaveLength(4);
  });

  test.each(INPUTS.map((s) => [s.id]))("%s: its value opens its source, and it has a working KAP link", async (id) => {
    const html = row(await card(), id);
    const input = INPUTS.find((s) => s.id === id);
    const source = input && "source" in input.value ? input.value.source : undefined;
    expect(source).toBeDefined();
    expect(html).toContain('class="sourced-value"');
    expect(html).toContain('popover="auto"');
    expect(html).toContain(`href="${source?.url}"`);
    expect(source?.url).toMatch(/^https:\/\/www\.kap\.org\.tr\/tr\/Bildirim\/\d+$/);
    expect(source?.url.endsWith(`/${source?.document_id}`)).toBe(true);
    expect(text(html)).toContain(`${source?.row_label} · ${source?.period_label}`);
  });

  test("the disclosure itself is linked once", async () => {
    const html = await card();
    const links = [...html.matchAll(/>KAP bildirimi (\d+)</g)].map((m) => m[1]);
    expect(links).toEqual([findingDetail.document_id]);
  });
});

describe("the component on its own", () => {
  const calc = (steps: Calculation["steps"]): Calculation => ({
    formula: "a",
    definition: { id: "x", version: "1", url: "" },
    steps,
  });

  test("an input without a source cell says so instead of a dead link", () => {
    const html = renderToStaticMarkup(
      <FindingInputs calculation={calc([{ id: "a", label: "A", value: { status: "ok", value: "5", unit: "TRY" } }])} />,
    );
    expect(text(html)).toContain("Kaynak hücre yok");
    expect(html).not.toContain("<a ");
  });

  test("a calculation with formulas only has no inputs to list", () => {
    const html = renderToStaticMarkup(
      <FindingInputs calculation={calc([{ id: "r", label: "R", formula: "1 + 1", result: "2" }])} />,
    );
    expect(text(html)).toContain("okunan girdisi yok");
    expect(html).not.toContain("<table");
  });
});
