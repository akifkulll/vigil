/**
 * Company page metrics panel (#246): metrics with their values and their calculation steps on click; a metric that
 * cannot be computed shows its reason and the missing data (#84), not a zero or a blank. The page runs against the
 * development mock API (KATMR has a computed gross margin, AKBNK's is not applicable to banks).
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Metric, MetricsResponse, Value } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import CompanyPage from "../src/app/sirketler/[code]/page.tsx";
import { MetricsPanel, metricMethodologyHref } from "../src/components/MetricsPanel.tsx";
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

const page = async (code: string) =>
  renderToStaticMarkup(await CompanyPage({ params: Promise.resolve({ code }), searchParams: Promise.resolve({}) }));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const section = (html: string) => /<section[^>]*aria-label="Ölçütler"[^>]*>(.*?)<\/section>/s.exec(html)?.[1] ?? "";

const PERIOD = {
  start: "2026-04-01",
  end: "2026-06-30",
  type: "three_month",
  label: "",
  currency_part: "total",
} as const;
const metric = (id: string, label: string, value: Value): Metric => ({ id, label, value });
const response = (metrics: Metric[]): MetricsResponse => ({
  company_code: "X",
  document_id: "1",
  year: 2026,
  quarter: 2,
  period_end: "2026-06-30",
  metrics,
});

describe("on the company page", () => {
  test("the metrics of the selected report are asked for", async () => {
    await page("KATMR");
    const asked = requested.find((u) => u.pathname.endsWith("/companies/KATMR/metrics"));
    expect(asked?.searchParams.get("version")).toBe("report:1651411");
  });

  test("a computed metric: label, period, value, and its steps in a details element", async () => {
    const html = section(await page("KATMR"));
    expect(html).toContain("<h2>Ölçütler</h2>");
    expect(html).toMatch(/<details><summary[^>]*>.*Brüt kâr marjı.*3 aylık.*%21,543.*<\/summary>/s);
    expect(text(html)).toContain("Formül: gross_profit_q / revenue_q");
    expect(text(html)).toContain("Brüt kâr, 3 aylık, 2026");
    expect(text(html)).toContain("Hasılat, 3 aylık, 2026");
    expect(text(html)).toContain("gross_profit_q / revenue_q = 0.215430 (%21,543)");
  });

  test("each input step opens its KAP cell", async () => {
    const html = section(await page("KATMR"));
    expect(html.match(/class="sourced-value"/g)?.length).toBe(2);
    expect(html).toContain("https://www.kap.org.tr/tr/Bildirim/1651411");
  });

  test("the definition links to the methodology page", async () => {
    expect(section(await page("KATMR"))).toContain('href="/metodoloji#gross_margin"');
  });

  test("a metric that cannot be computed shows its reason, openly, and no number", async () => {
    const html = section(await page("AKBNK"));
    expect(text(html)).toContain("Hesaplanamaz");
    expect(text(html)).toContain("Brüt kâr marjı banka şablonuna uygulanmaz.");
    expect(html).not.toContain("<details>");
    expect(text(html)).not.toMatch(/%\d/);
  });
});

describe("the panel", () => {
  test("a not-computable metric lists the missing data and the inputs it had", () => {
    const html = renderToStaticMarkup(
      <MetricsPanel
        metrics={response([
          metric("current_ratio", "Cari oran", {
            status: "not_computable",
            value: null,
            unit: "ratio",
            period: { ...PERIOD, start: null, type: "point_in_time" },
            reason: { code: "missing_input", message: "", needs: ["Kısa vadeli yükümlülükler"] },
            calculation: {
              formula: "current_assets / current_liabilities",
              definition: { id: "current_ratio", version: "1", url: "" },
              steps: [
                {
                  id: "current_assets",
                  label: "Dönen varlıklar",
                  value: { status: "ok", value: "1000", unit: "TRY" },
                },
              ],
            },
          }),
        ])}
      />,
    );
    const out = text(html);
    expect(out).toContain("Hesaplanamaz");
    expect(out).toContain("Gerekli kalem raporda bulunamadı.");
    expect(out).toContain("Gereken veri: Kısa vadeli yükümlülükler");
    expect(out).toContain("Elde olan girdiler");
    expect(out).toContain("Dönen varlıklar");
    expect(html).toContain('data-reason-code="missing_input"');
  });

  test("a value without a calculation says it has no steps", () => {
    const html = renderToStaticMarkup(
      <MetricsPanel metrics={response([metric("x", "Bir ölçüt", { status: "ok", value: "12", unit: "days" })])} />,
    );
    expect(text(html)).toContain("12 gün");
    expect(text(html)).toContain("Bu değer için hesaplama adımı yok.");
  });

  test("the same metric for several periods is listed once per period", () => {
    const ok = (type: "three_month" | "cumulative"): Value => ({
      status: "ok",
      value: "0.2",
      unit: "ratio",
      period: { ...PERIOD, type },
    });
    const html = renderToStaticMarkup(
      <MetricsPanel
        metrics={response([
          metric("gross_margin", "Brüt marj", ok("three_month")),
          metric("gross_margin", "Brüt marj", ok("cumulative")),
        ])}
      />,
    );
    expect(html.match(/data-metric="gross_margin"/g)).toHaveLength(2);
    expect(html).toContain('data-period-type="three_month"');
    expect(html).toContain('data-period-type="cumulative"');
  });

  test("no metrics for the report is said", () => {
    expect(text(renderToStaticMarkup(<MetricsPanel metrics={response([])} />))).toContain(
      "Bu rapor için hesaplanmış ölçüt yok.",
    );
  });

  test("a definition without its own methodology row links to the metric table", () => {
    expect(metricMethodologyHref("gross_margin")).toBe("/metodoloji#gross_margin");
    expect(metricMethodologyHref("unknown")).toBe("/metodoloji#olcutler");
  });
});
