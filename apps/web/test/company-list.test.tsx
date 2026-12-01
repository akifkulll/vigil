/**
 * Company search and company list page (#169): Turkish-character filtering, template and latest report columns,
 * single-row display for multi-ticker companies, and paginated loading from the API.
 */
import { describe, expect, test } from "bun:test";
import type { Company } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyList } from "../src/components/CompanyList.tsx";
import { createClient } from "../src/lib/api.ts";
import {
  dedupeCompanies,
  filterCompanies,
  formatLatestReport,
  loadAllCompanies,
  TEMPLATE_LABELS,
  turkishSearchKey,
} from "../src/lib/companies.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";

const COMPANIES: Company[] = [
  {
    code: "KATMR",
    codes: ["KATMR"],
    title: "KATMERCİLER ARAÇ ÜSTÜ EKİPMAN SANAYİ VE TİCARET A.Ş.",
    template: "general",
    sector: "İmalat",
    member_id: "1",
    latest_report: { document_id: "1651411", year: 2026, quarter: 2, quality: "pass" },
  },
  {
    code: "ADB",
    codes: ["ADB", "ADBNK"],
    title: "ADABANK A.Ş.",
    template: "banks",
    sector: "Mali Kuruluşlar",
    member_id: "2",
    latest_report: { document_id: "1637900", year: 2026, quarter: 2, quality: "not_checked" },
  },
  {
    code: "ISCTR",
    codes: ["ISCTR", "ISATR", "ISBTR", "ISKUR"],
    title: "TÜRKİYE İŞ BANKASI A.Ş.",
    template: "banks",
    sector: "Mali Kuruluşlar",
    member_id: "3",
    latest_report: null,
  },
];

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("turkishSearchKey and filterCompanies", () => {
  test("folds Turkish characters and case consistently", () => {
    expect(turkishSearchKey("TÜRKİYE İŞ BANKASI A.Ş.")).toBe("turkiye is bankasi a s");
    expect(turkishSearchKey("IŞIK")).toBe("isik");
  });

  test("filters by ticker and company name across Turkish characters and spaces", () => {
    expect(filterCompanies(COMPANIES, "işbank").map((c) => c.code)).toEqual(["ISCTR"]);
    expect(filterCompanies(COMPANIES, "ISBANK").map((c) => c.code)).toEqual(["ISCTR"]);
    expect(filterCompanies(COMPANIES, "araç üstü").map((c) => c.code)).toEqual(["KATMR"]);
    expect(filterCompanies(COMPANIES, "ARAC USTU").map((c) => c.code)).toEqual(["KATMR"]);
  });

  test("matches secondary tickers and hyphenated ticker groups to the single company", () => {
    expect(filterCompanies(COMPANIES, "adbnk").map((c) => c.code)).toEqual(["ADB"]);
    expect(filterCompanies(COMPANIES, "ADB-ADBNK").map((c) => c.code)).toEqual(["ADB"]);
    expect(filterCompanies(COMPANIES, "iskur").map((c) => c.code)).toEqual(["ISCTR"]);
  });
});

describe("dedupeCompanies", () => {
  test("keeps each company once and merges any extra tickers without duplicates", () => {
    const duped: Company[] = [
      COMPANIES[1] as Company,
      { ...(COMPANIES[1] as Company), codes: ["ADB", "ADBNK", "ADBNK"] },
      COMPANIES[0] as Company,
    ];
    const result = dedupeCompanies(duped);
    expect(result.map((c) => c.code)).toEqual(["ADB", "KATMR"]);
    expect(result[0]?.codes).toEqual(["ADB", "ADBNK"]);
  });
});

describe("CompanyList", () => {
  test("renders code link, secondary tickers, title, template, and latest report in one row per company", () => {
    const html = renderToStaticMarkup(<CompanyList companies={COMPANIES} />);
    const shown = text(html);
    expect(html).toContain('type="search"');
    expect(html).toContain('href="/sirketler/KATMR"');
    expect(html).toContain('href="/sirketler/ADB"');
    expect(shown).toContain("ADB");
    expect(shown).toContain("ADBNK");
    expect(shown).toContain(TEMPLATE_LABELS.general);
    expect(shown).toContain(TEMPLATE_LABELS.banks);
    expect(shown).toContain(formatLatestReport(COMPANIES[0]?.latest_report ?? null));
    expect(shown).toContain("Rapor yok");
    // Multi-ticker company ADB-ADBNK appears in a single table row.
    expect(html.match(/<tr\b/g)?.length).toBe(4); // 1 header row + 3 company rows
  });

  test("renders filtered results and an empty-search message when nothing matches", () => {
    const filtered = renderToStaticMarkup(<CompanyList companies={COMPANIES} initialQuery="adbnk" />);
    expect(filtered.match(/<tr\b/g)?.length).toBe(2); // 1 header + 1 match
    expect(text(filtered)).toContain("ADABANK A.Ş.");

    const empty = renderToStaticMarkup(<CompanyList companies={COMPANIES} initialQuery="olmayan" />);
    expect(text(empty)).toContain("eşleşen şirket bulunamadı");
  });
});

describe("loadAllCompanies", () => {
  test("loads companies through the mock API and walks pagination cursors", async () => {
    const mockClient = createClient({
      baseUrl: "http://127.0.0.1/api/mock",
      fetch: async (input, init) => handleMockRequest(new Request(input, init)),
    });
    const fromMock = await loadAllCompanies(mockClient);
    expect(fromMock.map((c) => c.code)).toEqual(["AKBNK", "KATMR"]);

    // Verify cursor walking across multiple pages.
    let calls = 0;
    const pagedClient = {
      async companies(q: { cursor?: string } = {}) {
        calls++;
        if (!q.cursor) return { items: [COMPANIES[0] as Company], next_cursor: "p2", total: 2 };
        return { items: [COMPANIES[1] as Company], next_cursor: null, total: 2 };
      },
    };
    const fromPages = await loadAllCompanies(pagedClient);
    expect(calls).toBe(2);
    expect(fromPages.map((c) => c.code)).toEqual(["KATMR", "ADB"]);
  });
});
