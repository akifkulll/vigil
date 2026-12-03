/**
 * Company page header and report selector (#243): name, codes, sector and template; a report selector with each
 * report's quality status; corrections marked both ways; switching reports (a `?rapor=` link) updates the page.
 * The page is rendered against a stubbed `fetch`, so what it shows comes from the API answers below.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { CompanyDetail, CompanyReport, Statement } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import CompanyPage from "../src/app/sirketler/[code]/page.tsx";
import { CompanyHeader } from "../src/components/CompanyHeader.tsx";
import { companyReportHref, correctedBy, reportLabel, selectReport } from "../src/lib/company-page.ts";

const report = (document_id: string, quarter: number, extra: Partial<CompanyReport> = {}): CompanyReport => ({
  document_id,
  year: 2026,
  quarter,
  quality: "pass",
  consolidation: "consolidated",
  published_at: "2026-08-17T16:05:18Z",
  corrects: null,
  ...extra,
});

/** Newest first, as the API lists them: Q2 was refiled (300 corrects 200), Q1 failed its checks. */
const REPORTS = [
  report("300", 2, { corrects: "200" }),
  report("200", 2),
  report("100", 1, { quality: "fail", published_at: null }),
];
const COMPANY: CompanyDetail = {
  code: "KATMR",
  codes: ["KATMR", "KTMR"],
  title: "KATMERCİLER ARAÇ ÜSTÜ EKİPMAN SANAYİ VE TİCARET A.Ş.",
  template: "general",
  sector: "Otomotiv",
  member_id: null,
  latest_report: { document_id: "300", year: 2026, quarter: 2, quality: "pass" },
  reports: REPORTS,
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
/** The list item of one report. */
const option = (html: string, documentId: string) =>
  new RegExp(`<li><a [^>]*rapor=${documentId}"[^>]*>.*?</a></li>`, "s").exec(html)?.[0] ?? "";

describe("choosing the report", () => {
  test("the latest one by default", () => {
    expect(selectReport(COMPANY)).toEqual({ report: REPORTS[0] as CompanyReport, unknown: null });
  });

  test("the one in the URL", () => {
    expect(selectReport(COMPANY, "100").report?.document_id).toBe("100");
  });

  test("an unknown id falls back to the latest one and is reported", () => {
    expect(selectReport(COMPANY, "999")).toEqual({ report: REPORTS[0] as CompanyReport, unknown: "999" });
  });

  test("a company without reports has none to show", () => {
    expect(selectReport({ reports: [], latest_report: null }, "1")).toEqual({ report: null, unknown: "1" });
  });

  test("corrections are known in both directions", () => {
    expect([...correctedBy(REPORTS)]).toEqual([["200", "300"]]);
  });

  test("labels and links", () => {
    expect(reportLabel(report("1", 3, { consolidation: "solo" }))).toBe("2026 · 3. çeyrek · Konsolide olmayan");
    expect(companyReportHref("ADB-ADBNK", "12 3")).toBe("/sirketler/ADB-ADBNK?rapor=12%203");
  });
});

describe("the header", () => {
  const html = renderToStaticMarkup(<CompanyHeader company={COMPANY} selected={REPORTS[2] ?? null} />);

  test("name, every code, sector and template", () => {
    const out = text(html);
    expect(html).toContain(`<h1>${COMPANY.title}</h1>`);
    expect(out).toContain("Kod KATMR, KTMR");
    expect(out).toContain("Sektör Otomotiv");
    expect(out).toContain("Şablon Genel");
  });

  test("an unknown sector is said, not left blank", () => {
    expect(
      text(renderToStaticMarkup(<CompanyHeader company={{ ...COMPANY, sector: null }} selected={null} />)),
    ).toContain("Sektör Bilinmiyor");
  });

  test("one link per report, the selected one marked as current", () => {
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(option(html, "100")).toContain('aria-current="page"');
    expect(option(html, "300")).not.toContain("aria-current");
  });

  test("each report shows its quality; a failed one stands out", () => {
    expect(text(option(html, "300"))).toContain("Kalite: Geçti");
    expect(option(html, "100")).toContain('class="badge badge-attention">Kalite: Geçemedi');
  });

  test("a correction names what it corrects, and the corrected filing names its replacement", () => {
    expect(text(option(html, "300"))).toContain("Düzeltme · 200 yerine");
    expect(text(option(html, "200"))).toContain("Düzeltildi · yerine 300");
    expect(text(option(html, "100"))).not.toContain("Düzelt");
  });

  test("publication time in Istanbul time, left out when unknown", () => {
    expect(text(option(html, "300"))).toContain("Bildirim 300 · 17.08.2026 19:05");
    expect(text(option(html, "100"))).toContain("Bildirim 100 ");
    expect(text(option(html, "100"))).not.toContain("·  ");
  });

  test("a company with no reports says so", () => {
    const empty = renderToStaticMarkup(
      <CompanyHeader company={{ ...COMPANY, reports: [], latest_report: null }} selected={null} />,
    );
    expect(text(empty)).toContain("yüklenmiş raporu yok");
    expect(empty).not.toContain("<nav");
  });
});

describe("the page", () => {
  const statement = (documentId: string): Statement => ({
    document_id: documentId,
    statement: "balance_sheet",
    columns: [],
    rows: [],
  });
  let requested: string[];
  let fetchSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    requested = [];
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
      const url = new URL(String(input));
      requested.push(url.pathname);
      if (url.pathname.endsWith("/metrics")) {
        const error = { error: { code: "not_found", message: "Ölçüt yok.", details: {} } };
        return new Response(JSON.stringify(error), { status: 404, headers: { "Content-Type": "application/json" } });
      }
      const body = url.pathname.endsWith("/companies/KATMR")
        ? COMPANY
        : statement(/\/reports\/(\w+)\//.exec(url.pathname)?.[1] ?? "");
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    }) as typeof fetch);
  });
  afterEach(() => fetchSpy.mockRestore());

  const render = async (rapor?: string) =>
    renderToStaticMarkup(
      await CompanyPage({
        params: Promise.resolve({ code: "KATMR" }),
        searchParams: Promise.resolve(rapor ? { rapor } : {}),
      }),
    );

  test("shows the latest report without a choice", async () => {
    const html = await render();
    expect(option(html, "300")).toContain('aria-current="page"');
    expect(requested).toContain("/v1/reports/300/statements/balance_sheet");
  });

  test("switching reports updates the page: the selection and the statement loaded", async () => {
    const html = await render("100");
    expect(option(html, "100")).toContain('aria-current="page"');
    expect(option(html, "300")).not.toContain("aria-current");
    expect(requested).toContain("/v1/reports/100/statements/balance_sheet");
    expect(requested).not.toContain("/v1/reports/300/statements/balance_sheet");
  });

  test("an unknown report in the URL is said, and the latest is shown", async () => {
    const html = await render("999");
    expect(text(html)).toContain("999 numaralı bildirim bu şirketin raporları arasında yok");
    expect(option(html, "300")).toContain('aria-current="page"');
  });
});
