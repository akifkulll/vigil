/**
 * The period label (#235), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: mixing
 * cumulative and 3-month figures is the most common mistake, so every period is labelled; a label for each period
 * type, using the period formatting of #174; short and full forms; each column header shows its period type.
 * The periods are those of the KATMR 2026/2 statements (docs/API.md).
 */
import { describe, expect, test } from "bun:test";
import type { Period, PeriodType, Statement } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { PeriodLabel } from "../src/components/PeriodLabel.tsx";
import { StatementTable } from "../src/components/StatementTable.tsx";
import { formatPeriod } from "../src/lib/format.ts";
import { statements } from "../src/lib/mock-fixtures.ts";

const PERIODS: Record<PeriodType, Pick<Period, "start" | "end" | "type">> = {
  point_in_time: { start: null, end: "2026-06-30", type: "point_in_time" },
  cumulative: { start: "2026-01-01", end: "2026-06-30", type: "cumulative" },
  three_month: { start: "2026-04-01", end: "2026-06-30", type: "three_month" },
  ttm: { start: "2025-07-01", end: "2026-06-30", type: "ttm" },
};
const TYPES = Object.keys(PERIODS) as PeriodType[];

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const short = (type: PeriodType) => text(renderToStaticMarkup(<PeriodLabel period={PERIODS[type]} />));

describe("a label for each period type", () => {
  test("every type has its own, non-empty short label", () => {
    const labels = TYPES.map(short);
    for (const l of labels) expect(l.length).toBeGreaterThan(0);
    expect(new Set(labels).size).toBe(TYPES.length);
  });

  test("cumulative and 3-month can never read alike", () => {
    const [cumulative, quarter] = [short("cumulative"), short("three_month")];
    expect(cumulative).toMatch(/kümülatif/i);
    expect(quarter).toMatch(/3 aylık/i);
    expect(cumulative.toLocaleLowerCase("tr-TR")).not.toContain("3 aylık");
    expect(quarter.toLocaleLowerCase("tr-TR")).not.toContain("kümülatif");
  });

  test("TTM is the last twelve months, not an annualised figure (decision 0014)", () => {
    const full = text(renderToStaticMarkup(<PeriodLabel type="ttm" form="full" />));
    expect(short("ttm")).toMatch(/12 ay/);
    expect(full.toLocaleLowerCase("tr-TR")).not.toMatch(/yıllık(landır|laştır)/);
  });

  test("the type is on the element, for styling and tests", () => {
    for (const type of TYPES) {
      expect(renderToStaticMarkup(<PeriodLabel period={PERIODS[type]} />)).toContain(`data-period-type="${type}"`);
    }
  });
});

describe("short and full forms", () => {
  test.each(TYPES)("%s: the full form with dates is the #174 formatting", (type) => {
    const full = text(renderToStaticMarkup(<PeriodLabel period={PERIODS[type]} form="full" />));
    expect(full).toBe(formatPeriod(PERIODS[type]));
  });

  test("the full form with dates, written out", () => {
    const full = (type: PeriodType) => text(renderToStaticMarkup(<PeriodLabel period={PERIODS[type]} form="full" />));
    expect(full("point_in_time")).toBe("30.06.2026 itibarıyla");
    expect(full("three_month")).toBe("3 aylık · 01.04.2026 – 30.06.2026");
    expect(full("cumulative")).toBe("Kümülatif · 01.01.2026 – 30.06.2026");
  });

  test("short is the default, and the dates are kept in the title", () => {
    const html = renderToStaticMarkup(<PeriodLabel period={PERIODS.three_month} />);
    expect(html).toContain('data-form="short"');
    expect(html).toContain(`title="${formatPeriod(PERIODS.three_month)}"`);
  });

  test("with only a type, both forms still say what it is", () => {
    for (const type of TYPES) {
      for (const form of ["short", "full"] as const) {
        expect(text(renderToStaticMarkup(<PeriodLabel type={type} form={form} />)).length).toBeGreaterThan(0);
      }
    }
  });

  test("without a period or a type it shows nothing rather than guess", () => {
    // The props type forbids this; a call from untyped code must still not invent a period type.
    const Untyped = PeriodLabel as unknown as (p: object) => ReturnType<typeof PeriodLabel>;
    expect(renderToStaticMarkup(<Untyped />)).toBe("");
  });
});

describe("each column header shows its period type", () => {
  const KATMR = statements["1651411"] ?? {};
  test.each([
    ["balance_sheet", KATMR.balance_sheet],
    ["income_statement", KATMR.income_statement],
    ["cash_flow", KATMR.cash_flow],
  ])("%s", (name, data) => {
    const statement = { statement: name, ...data } as Statement;
    const head =
      /<thead>(.*)<\/thead>/s.exec(renderToStaticMarkup(<StatementTable statement={statement} />))?.[1] ?? "";
    const headers = [...head.matchAll(/<th scope="col" class="statement-amount">(.*?)<\/th>/g)].map((m) => m[1] ?? "");
    expect(headers).toHaveLength(statement.columns.length);
    statement.columns.forEach((column, i) => {
      expect(headers[i]).toContain(`data-period-type="${column.period.type}"`);
      expect(text(headers[i] ?? "")).toContain(short(column.period.type));
    });
  });
});
