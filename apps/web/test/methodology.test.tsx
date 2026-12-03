/**
 * Methodology page (#172): rules, S1–S3 finding definitions, metric definitions, not-computable cases,
 * data checks, decision record links, what Vigil never does, and links from finding cards.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import FindingPage from "../src/app/bulgular/[id]/page.tsx";
import MethodologyPage from "../src/app/metodoloji/page.tsx";
import {
  DATA_CHECKS,
  DECISION_RECORDS,
  FINANCIAL_RULES,
  FINDING_DEFINITIONS,
  METRIC_DEFINITIONS,
  methodologyHref,
  NOT_COMPUTABLE_CASES,
} from "../src/lib/methodology.ts";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("methodologyHref", () => {
  test("maps API methodology URLs and rule ids to Turkish page anchors", () => {
    expect(methodologyHref("/methodology/gross_margin_change")).toBe("/metodoloji#gross_margin_change");
    expect(methodologyHref("/methodology/gross_margin")).toBe("/metodoloji#gross_margin");
    expect(methodologyHref("profit_cash_divergence")).toBe("/metodoloji#profit_cash_divergence");
    expect(methodologyHref()).toBe("/metodoloji");
  });
});

describe("MethodologyPage", () => {
  const html = renderToStaticMarkup(<MethodologyPage />);
  const shown = text(html);

  test("covers all required sections: rules, S1–S3, metrics, not-computable, checks, boundaries, decisions", () => {
    expect(html).toContain("<h1>Metodoloji</h1>");
    expect(FINANCIAL_RULES.length).toBe(10);
    expect(FINDING_DEFINITIONS.map((f) => f.code)).toEqual(["S1", "S2", "S3"]);
    expect(METRIC_DEFINITIONS.length).toBeGreaterThanOrEqual(8);
    expect(NOT_COMPUTABLE_CASES.length).toBeGreaterThanOrEqual(6);
    expect(DATA_CHECKS.length).toBeGreaterThanOrEqual(4);
    expect(DECISION_RECORDS.length).toBeGreaterThanOrEqual(15);

    for (const finding of FINDING_DEFINITIONS) {
      expect(html).toContain(`id="${finding.id}"`);
      expect(shown).toContain(finding.title);
    }
    for (const metric of METRIC_DEFINITIONS) {
      expect(html).toContain(`id="${metric.id}"`);
    }
    for (const decision of DECISION_RECORDS) {
      expect(html).toContain(`docs/decisions/${decision.file}`);
    }
    expect(shown).toContain("Vigil ne yapmaz");
    expect(shown).toContain("Hesaplanamayan durumlar");
    expect(shown).toContain("Veri kontrolleri");
  });

  test("S2 documents the current YTD rule and notes decision 0018 / #67 replacement", () => {
    const s2 = FINDING_DEFINITIONS.find((f) => f.id === "profit_cash_divergence");
    expect(s2?.formula).toContain("100 mn TL");
    expect(s2?.formula).toContain("−100 mn TL");
    expect(s2?.thresholds).toContain("s2_profit_cash");
    expect(s2?.thresholds).toContain("#67");
  });

  test("both cash reconciliation checks are informational per decision 0003", () => {
    const cashChecks = DATA_CHECKS.filter((c) => c.name.includes("nakit mutabakatı"));
    expect(cashChecks.length).toBe(2);
    for (const check of cashChecks) {
      expect(check.severity).toContain("Bilgilendirici");
      expect(check.severity).not.toContain("Engelleyici");
    }
  });
});

describe("finding card link", () => {
  test("links to the methodology page from a finding card", async () => {
    const page = await FindingPage({ params: Promise.resolve({ id: "2026-2-KATMR-gross_margin_change" }) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain('href="/metodoloji');
  });
});
