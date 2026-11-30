/**
 * Which filings get real-sector findings (S1, S2): decision 0017 (#37). Expected values are written by hand from the
 * decision: the general template, a company that is not financial by its KAP main sector (matched by member id) or by
 * its reviewed type when KAP does not classify it, and financial-sector rows at most 5% of commercial revenue.
 */
import { describe, expect, test } from "bun:test";
import {
  type CompanyClassification,
  classifyCompany,
  detectCashProfitQualityDivergence,
  detectGrossMarginDeviation,
  FINANCIAL_MAIN_SECTOR,
  isRealSectorFiling,
} from "../src/index.ts";
import { CONFIG, fact, filing, katmrFromGolden } from "./helpers.ts";

const MANUFACTURING: CompanyClassification = { source: "kap_sector", main_sector: "İMALAT" };
const FINANCIAL: CompanyClassification = { source: "kap_sector", main_sector: "MALİ KURULUŞLAR" };
const REVIEWED_REAL: CompanyClassification = { source: "company_types", type: "real_sector" };
const REVIEWED_FINANCIAL: CompanyClassification = { source: "company_types", type: "financial" };

/** A general-template filing with revenue 1,000 and, optionally, financial-sector revenue. */
const general = (overrides: Partial<Parameters<typeof filing>[0]> = {}, financialRevenue = 0n) =>
  filing({
    role_codes: ["310003"],
    facts: [
      fact({
        role_code: "310003",
        statement_type: "INCOME_STATEMENT",
        row_id: "general_role_310003-row-3",
        label_tr: "Hasılat",
        normalized_value_tl: 1_000n,
      }),
      ...(financialRevenue === 0n
        ? []
        : [
            fact({
              role_code: "310003",
              statement_type: "INCOME_STATEMENT",
              row_id: "general_role_310003-row-6",
              label_tr: "Finans Sektörü Faaliyetleri Hasılatı",
              normalized_value_tl: financialRevenue,
            }),
          ]),
    ],
    ...overrides,
  });

describe("isRealSectorFiling", () => {
  test("the KAP main sector decides", () => {
    expect(FINANCIAL_MAIN_SECTOR).toBe("MALİ KURULUŞLAR");
    expect(isRealSectorFiling(general(), CONFIG, MANUFACTURING)).toEqual([true, "real_sector"]);
    expect(isRealSectorFiling(general(), CONFIG, FINANCIAL)).toEqual([false, "KAP main sector: MALİ KURULUŞLAR"]);
  });

  test("a company KAP does not classify takes its reviewed type", () => {
    expect(isRealSectorFiling(general(), CONFIG, REVIEWED_REAL)).toEqual([true, "real_sector"]);
    expect(isRealSectorFiling(general(), CONFIG, REVIEWED_FINANCIAL)).toEqual([false, "company type: financial"]);
  });

  test("a company with neither gets no findings, and the reason says so", () => {
    expect(isRealSectorFiling(general(), CONFIG, null)).toEqual([false, "company type not classified"]);
  });

  test("the template comes first", () => {
    expect(isRealSectorFiling(general({ template_family: "banks" }), CONFIG, MANUFACTURING)).toEqual([
      false,
      "template_family=banks",
    ]);
  });

  test("financial-sector revenue above 5% still excludes a manufacturing company", () => {
    expect(isRealSectorFiling(general({}, 50n), CONFIG, MANUFACTURING)[0]).toBe(true);
    expect(isRealSectorFiling(general({}, 51n), CONFIG, MANUFACTURING)).toEqual([
      false,
      "material_financial_sector_revenue_row_6",
    ]);
  });

  test("tickers no longer matter: the old list, several codes and a GYO suffix", () => {
    for (const [company_code, raw_ticker_group] of [
      ["A1CAP", "A1CAP"],
      ["IHLGM", "IHLGM"],
      ["TSTAA", "TSTAA-TSTAB"],
      ["TSTGYO", "TSTGYO"],
    ]) {
      const f = general({ company_code, raw_ticker_group });
      expect(`${company_code}: ${isRealSectorFiling(f, CONFIG, MANUFACTURING)[1]}`).toBe(
        `${company_code}: real_sector`,
      );
    }
  });
});

describe("classifyCompany", () => {
  const types = new Map([["a".repeat(32), { type: "financial" as const }]]);

  test("a KAP main sector wins over a reviewed entry", () => {
    expect(classifyCompany("İMALAT", "a".repeat(32), types)).toEqual(MANUFACTURING);
  });

  test("without a sector, the entry for the member id", () => {
    expect(classifyCompany(null, "a".repeat(32), types)).toEqual(REVIEWED_FINANCIAL);
    expect(classifyCompany("  ", "a".repeat(32), types)).toEqual(REVIEWED_FINANCIAL);
  });

  test("without either, not classified", () => {
    expect(classifyCompany(null, "b".repeat(32), types)).toBeNull();
    expect(classifyCompany(null, null, types)).toBeNull();
  });
});

describe("S1 and S2 follow it", () => {
  test("KATMR's S1 only for a real-sector company", () => {
    const katmr = katmrFromGolden();
    expect(detectGrossMarginDeviation(katmr, CONFIG, MANUFACTURING)?.summary_metrics.delta_bps).toBe(-2596);
    for (const company of [FINANCIAL, REVIEWED_FINANCIAL, null]) {
      expect(detectGrossMarginDeviation(katmr, CONFIG, company)).toBeNull();
      expect(detectCashProfitQualityDivergence(katmr, CONFIG, company)).toBeNull();
    }
  });
});
