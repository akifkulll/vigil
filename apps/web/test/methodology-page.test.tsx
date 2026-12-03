/**
 * The methodology page (#172), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: rules,
 * finding definitions (S1–S3), metric definitions, not computable cases, data checks and links to the decision
 * records, in Turkish, linked from every finding card. The facts the page states are checked against their sources:
 * `config/vigil.json` for the thresholds, decision 0003 for which checks block, `docs/decisions/` for the links.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import MethodologyPage from "../src/app/metodoloji/page.tsx";
import {
  DATA_CHECKS,
  DECISION_RECORDS,
  DECISIONS_BASE_URL,
  FINDING_DEFINITIONS,
  methodologyHref,
} from "../src/lib/methodology.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DECISIONS = join(ROOT, "docs", "decisions");
const config = JSON.parse(readFileSync(join(ROOT, "config", "vigil.json"), "utf8"));

const html = renderToStaticMarkup(<MethodologyPage />);
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, " ");
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

/** `1000` -> `1.000`, `100000000` -> `100 mn`, as Turkish text writes them. */
const trThousands = (n: number) => new Intl.NumberFormat("tr-TR").format(n);
const trMillions = (tl: number) => `${tl / 1_000_000} mn TL`;

describe("what the issue asks for", () => {
  test.each([
    ["kurallar", "On finansal kural"],
    ["bulgular", "Bulgu tanımları"],
    ["olcutler", "Ölçüt tanımları"],
    ["hesaplanamaz", "Hesaplanamayan durumlar"],
    ["kontroller", "Veri kontrolleri"],
    ["kararlar", "Yöntem kararları"],
    ["sinirlar", "Vigil ne yapmaz"],
  ])("a section #%s, '%s'", (id, heading) => {
    expect(ids.has(id)).toBe(true);
    expect(html).toMatch(new RegExp(`<h2>${heading}`));
  });

  test("ten financial rules", () => {
    const section = /id="kurallar".*?<\/section>/s.exec(html)?.[0] ?? "";
    expect(section.match(/<li/g)).toHaveLength(10);
  });

  test("S1, S2 and S3, each with its own anchor", () => {
    for (const rule of ["gross_margin_change", "profit_cash_divergence", "restated_comparatives"]) {
      expect(ids.has(rule)).toBe(true);
    }
    expect(text).toContain("S1");
    expect(text).toContain("S2");
    expect(text).toContain("S3");
  });

  test("says what Vigil never does: no advice, no prices", () => {
    const section = /id="sinirlar".*?<\/section>/s.exec(html)?.[0] ?? "";
    expect(section).toMatch(/tavsiye/);
    expect(section).toMatch(/fiyat/);
  });

  test("Turkish UI wording: findings, never 'sinyal' (docs/legal.md)", () => {
    expect(text.toLocaleLowerCase("tr-TR")).not.toContain("sinyal");
  });
});

describe("the facts match their sources", () => {
  test("S1 thresholds are those of config/vigil.json", () => {
    const s1 = config.s1_gross_margin;
    const card = FINDING_DEFINITIONS.find((f) => f.id === "gross_margin_change");
    const shown = `${card?.formula} ${card?.thresholds}`;
    expect(shown).toContain(`${trThousands(s1.x_min_abs_delta_bps)} baz puan`);
    expect(shown).toContain(`%${s1.z_min_share_of_denominator * 100}`);
    expect(shown).toContain(trMillions(s1.min_three_month_revenue_tl));
    expect(shown).toContain("toplam varlık");
  });

  test("S2 describes the rule that runs, with the thresholds of config/vigil.json", () => {
    const s2 = config.s2_profit_cash;
    const card = FINDING_DEFINITIONS.find((f) => f.id === "profit_cash_divergence");
    const shown = `${card?.formula} ${card?.thresholds}`;
    expect(shown).toContain(trMillions(s2.min_net_profit_ytd_tl));
    expect(shown).toContain(`−${trMillions(-s2.max_operating_cash_flow_ytd_tl)}`);
    // Decision 0018's trigger is not running yet (#67): it may be named, but only as not active.
    expect(shown).toMatch(/0018.*(henüz devrede değil|devrede değildir)/s);
  });

  test("only the checks decision 0003 makes blocking are blocking", () => {
    const blocking = DATA_CHECKS.filter((c) => /^Engelleyici/.test(c.severity)).map((c) => c.name);
    expect(blocking).toEqual(["Bilanço dengesi", "Kâr tutarlılığı"]);
    for (const c of DATA_CHECKS.filter((x) => /nakit/i.test(x.name))) expect(c.severity).toMatch(/^Bilgilendirici/);
  });

  test("every decision link points at a file in docs/decisions", () => {
    for (const d of DECISION_RECORDS) expect(existsSync(join(DECISIONS, d.file))).toBe(true);
    for (const d of DECISION_RECORDS) expect(html).toContain(`href="${DECISIONS_BASE_URL}/${d.file}"`);
  });

  test("every accepted decision is listed (the template and superseded ones need not be)", () => {
    const listed = new Set(DECISION_RECORDS.map((d) => d.file));
    const missing = readdirSync(DECISIONS)
      .filter((f) => /^\d{4}-.*\.md$/.test(f) && !f.startsWith("0000"))
      .filter((f) => !/Status:\*\*\s*superseded/i.test(readFileSync(join(DECISIONS, f), "utf8")))
      .filter((f) => !listed.has(f));
    expect(missing).toEqual([]);
  });

  test("decisions named by the finding definitions are in the list", () => {
    const listed = new Set(DECISION_RECORDS.map((d) => d.id));
    for (const f of FINDING_DEFINITIONS) for (const id of f.decisions) expect(listed.has(id)).toBe(true);
  });
});

describe("linked from every finding card", () => {
  test.each([
    ["/methodology/gross_margin_change", "/metodoloji#gross_margin_change"],
    ["/methodology/profit_cash_divergence", "/metodoloji#profit_cash_divergence"],
    ["/methodology/restated_comparatives", "/metodoloji#restated_comparatives"],
    ["/methodology/gross_margin", "/metodoloji#gross_margin"],
    [undefined, "/metodoloji"],
    ["", "/metodoloji"],
  ])("the API link %s opens %s", (url, href) => {
    expect(methodologyHref(url)).toBe(href);
  });

  test("the anchors the API links to exist on the page", () => {
    for (const anchor of ["gross_margin_change", "profit_cash_divergence", "restated_comparatives", "gross_margin"]) {
      expect(ids.has(anchor)).toBe(true);
    }
  });

  test("the finding card has the link, even before its data loads", async () => {
    const { default: FindingPage } = await import("../src/app/bulgular/[id]/page.tsx");
    const card = renderToStaticMarkup(
      await FindingPage({ params: Promise.resolve({ id: "2026-2-KATMR-gross_margin_change" }) }),
    );
    expect(card).toMatch(/href="\/metodoloji(#[^"]*)?"/);
  });

  test("the English API paths lead to the Turkish page", () => {
    const app = join(import.meta.dir, "..", "src", "app");
    expect(existsSync(join(app, "methodology", "page.tsx"))).toBe(true);
    expect(existsSync(join(app, "methodology", "[id]", "page.tsx"))).toBe(true);
  });
});
