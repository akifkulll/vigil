/**
 * The company list page (#169), tested apart from its author (CONTRIBUTING rule 5). Written from the issue:
 * - filterable on the page by ticker and name, with Turkish characters;
 * - a company with several tickers (`ADB-ADBNK`) shown once;
 * - template and latest report shown;
 * - works with the mock data and with the real API (paged with `next_cursor`).
 * The Turkish folding must match the server's (`GET /v1/companies?q=`, #217): the expected keys are written by hand.
 */
import { describe, expect, test } from "bun:test";
import type { Company, ListResponse } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyList } from "../src/components/CompanyList.tsx";
import { createClient, type Fetch } from "../src/lib/api.ts";
import { filterCompanies, loadAllCompanies, turkishSearchKey } from "../src/lib/companies.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";

function company(code: string, title: string | null, more: Partial<Company> = {}): Company {
  return {
    code,
    codes: [code],
    title,
    template: "general",
    sector: null,
    member_id: null,
    latest_report: { document_id: "1", year: 2026, quarter: 2, quality: "pass" },
    ...more,
  };
}

const ISBANK = company("ISCTR", "TÜRKİYE İŞ BANKASI A.Ş.", { codes: ["ISCTR", "ISATR", "ISBTR"], template: "banks" });
const ADB = company("ADB", "ADB ŞİRKETİ", { codes: ["ADB", "ADBNK"] });
const KATMR = company("KATMR", "KATMERCİLER ARAÇ ÜSTÜ EKİPMAN SANAYİ VE TİCARET A.Ş.");
const IGDAS = company("IGDAS", "İGDAŞ GAZ");
const ALL = [ISBANK, ADB, KATMR, IGDAS];
const codesFor = (q: string) => filterCompanies(ALL, q).map((c) => c.code);

describe("Turkish folding, as the server does it", () => {
  test.each([
    ["TÜRKİYE İŞ BANKASI A.Ş.", "turkiye is bankasi a s"],
    ["İGDAŞ", "igdas"],
    ["IŞIK", "isik"],
    ["Çağrı Öğütücü", "cagri ogutucu"],
    ["  KATMR-ADB  ", "katmr adb"],
  ])("%s -> %s", (raw, key) => {
    expect(turkishSearchKey(raw)).toBe(key);
  });
});

describe("filtering on the page", () => {
  test.each([
    ["işbank", ["ISCTR"]],
    ["ISBANK", ["ISCTR"]],
    ["İş Bank", ["ISCTR"]],
    ["katmerci", ["KATMR"]],
    ["KATMERCİLER", ["KATMR"]],
    ["igdaş", ["IGDAS"]],
    ["IGDAS", ["IGDAS"]],
  ])("by name: %s", (q, codes) => {
    expect(codesFor(q)).toEqual(codes);
  });

  test("by any ticker of a company, and by the ticker group", () => {
    expect(codesFor("isatr")).toEqual(["ISCTR"]);
    expect(codesFor("ADBNK")).toEqual(["ADB"]);
    expect(codesFor("ADB-ADBNK")).toEqual(["ADB"]);
  });

  test("an empty or blank query keeps every company; no match gives none", () => {
    expect(codesFor("")).toHaveLength(ALL.length);
    expect(codesFor("   ")).toHaveLength(ALL.length);
    expect(codesFor("zzzz")).toEqual([]);
  });
});

/** A fake API that serves `pages` one after another, following `cursor`. */
function pagedClient(pages: Company[][]) {
  const seen: string[] = [];
  const fetch: Fetch = async (input) => {
    const url = new URL(String(input));
    seen.push(url.search);
    const i = Number(url.searchParams.get("cursor") ?? "0");
    const body: ListResponse<Company> = {
      items: pages[i] ?? [],
      next_cursor: i + 1 < pages.length ? String(i + 1) : null,
      total: pages.flat().length,
    } as ListResponse<Company>;
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  return { client: createClient({ baseUrl: "http://127.0.0.1:8787/", fetch }), seen };
}

describe("loading every company", () => {
  test("follows next_cursor to the last page", async () => {
    const { client, seen } = pagedClient([[ISBANK, ADB], [KATMR], [IGDAS]]);
    expect((await loadAllCompanies(client)).map((c) => c.code)).toEqual(["ISCTR", "ADB", "KATMR", "IGDAS"]);
    expect(seen).toHaveLength(3);
    expect(seen.slice(1).every((s) => s.includes("cursor="))).toBe(true);
  });

  test("a company met twice is listed once, with all its tickers", async () => {
    const again = { ...ADB, codes: ["ADB", "ADBNK", "ADBXX"] };
    const { client } = pagedClient([[ADB], [again]]);
    const loaded = await loadAllCompanies(client);
    expect(loaded.map((c) => c.code)).toEqual(["ADB"]);
    expect([...(loaded[0]?.codes ?? [])].sort()).toEqual(["ADB", "ADBNK", "ADBXX"]);
  });

  test("works with the mock API", async () => {
    const client = createClient({
      baseUrl: "http://127.0.0.1/api/mock",
      fetch: async (input, init) => handleMockRequest(new Request(String(input), init)),
    });
    const codes = (await loadAllCompanies(client)).map((c) => c.code);
    expect(codes).toContain("KATMR");
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("the list", () => {
  const html = renderToStaticMarkup(<CompanyList companies={[...ALL, ADB]} />);
  const rows = [...(/<tbody>(.*)<\/tbody>/.exec(html)?.[1] ?? "").matchAll(/<tr[^>]*>(.*?)<\/tr>/g)];
  const cells = (row: string) =>
    [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) =>
      (c[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );

  test("each company once, with a link to its page", () => {
    expect(rows).toHaveLength(ALL.length);
    expect(html).toContain('href="/sirketler/KATMR"');
  });

  test("shows the other tickers, the template and the latest report", () => {
    const isbank = rows.map((r) => cells(r[1] ?? "")).find((c) => c[0]?.startsWith("ISCTR"));
    expect(isbank?.[0]).toContain("ISATR");
    expect(isbank?.[1]).toBe("TÜRKİYE İŞ BANKASI A.Ş.");
    expect(isbank?.[2]).toBe("Banka");
    expect(isbank?.[3]).toContain("2026");
    expect(isbank?.[3]).toContain("2");
  });

  test("a query given to the page filters the rows", () => {
    const filtered = renderToStaticMarkup(<CompanyList companies={ALL} initialQuery="işbank" />);
    expect([...filtered.matchAll(/<tbody>.*?<\/tbody>/g)][0]?.[0].match(/<tr/g)).toHaveLength(1);
  });

  test("no companies at all says so", () => {
    expect(renderToStaticMarkup(<CompanyList companies={[]} />)).not.toContain("<table");
  });
});
