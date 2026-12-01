/**
 * The "not computable" state (#84), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: a value
 * that cannot be computed never looks like zero or blank, and shows the reason and the data that would be needed.
 * The reasons are the ones the API sends (docs/API.md "Reason"; `GET /v1/companies/{code}/metrics`, #221).
 */
import { describe, expect, test } from "bun:test";
import type { Reason, ReasonCode, Value } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { NotComputable, REASON_LABELS } from "../src/components/NotComputable.tsx";
import { SourcedValue } from "../src/components/SourcedValue.tsx";
import { metrics } from "../src/lib/mock-fixtures.ts";

const CODES: ReasonCode[] = [
  "missing_input",
  "zero_denominator",
  "template_not_supported",
  "period_mismatch",
  "blocked_by_check",
  "not_applicable",
];

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** True when the text shows a number that could be read as a value: 0, 0,00, %0, 0 TL. */
const looksLikeZero = (s: string) => /(^|[\s%])0([.,]0+)?(\s*(TL|%))?($|\s)/.test(s);

const notComputable = (reason: Reason, unit: Value["unit"] = "ratio"): Value => ({
  status: "not_computable",
  value: null,
  unit,
  reason,
});

test("the zero check catches what a zero would look like", () => {
  for (const zero of ["0", "0 TL", "%0", "0,00", "Cari oran 0"]) expect(looksLikeZero(zero)).toBe(true);
  for (const other of ["2026", "%21,5", "10 TL", "Hesaplanamaz"]) expect(looksLikeZero(other)).toBe(false);
});

describe("on its own", () => {
  test("a missing input: the status, the API's message and the data needed, in order", () => {
    const reason: Reason = {
      code: "missing_input",
      message: "Nakit ve nakit benzerleri raporda yok.",
      needs: ["cash", "current_liabilities"],
    };
    expect(text(renderToStaticMarkup(<NotComputable reason={reason} />))).toBe(
      "Hesaplanamaz Nakit ve nakit benzerleri raporda yok. Gereken veri: cash, current_liabilities",
    );
  });

  test.each(CODES)("%s with an empty message still says why, in Turkish", (code: ReasonCode) => {
    const shown = text(renderToStaticMarkup(<NotComputable reason={{ code, message: "", needs: [] }} />));
    expect(shown).toBe(`Hesaplanamaz ${REASON_LABELS[code]}`);
    expect(REASON_LABELS[code]).toMatch(/[ıİşŞğĞüÜöÖçÇ]|[a-z]{4,}/);
    expect(looksLikeZero(shown)).toBe(false);
  });

  test("no reason text uses words the UI avoids (docs/legal.md)", () => {
    for (const label of Object.values(REASON_LABELS)) {
      expect(label.toLocaleLowerCase("tr-TR")).not.toMatch(/sinyal|al\b|sat\b|tavsiye|fiyat/);
    }
  });

  test("without needs there is no empty 'Gereken veri' line", () => {
    const html = renderToStaticMarkup(
      <NotComputable reason={{ code: "not_applicable", message: "Banka şablonunda tanımlı değil.", needs: [] }} />,
    );
    expect(html).not.toContain("Gereken veri");
  });
});

describe("as a value", () => {
  test("the value reads 'Hesaplanamaz', never a dash, a blank or zero", () => {
    for (const unit of ["TRY", "ratio", "bps", "days"] as const) {
      const html = renderToStaticMarkup(
        <SourcedValue
          label="Cari oran"
          value={notComputable(
            { code: "zero_denominator", message: "Kısa vadeli yükümlülükler sıfır.", needs: [] },
            unit,
          )}
        />,
      );
      const button = /<button[^>]*>([^<]*)<\/button>/.exec(html)?.[1];
      expect(button).toBe("Hesaplanamaz");
      expect(html).toContain('data-status="not_computable"');
    }
  });

  test("its popover gives the reason and the data needed", () => {
    const html = renderToStaticMarkup(
      <SourcedValue
        label="Nakit oranı"
        value={notComputable({ code: "missing_input", message: "Nakit raporda yok.", needs: ["cash"] })}
      />,
    );
    const popover = /<div[^>]*popover="auto"[^>]*>(.*)<\/div>$/.exec(html)?.[1] ?? "";
    expect(text(popover)).toBe("Nakit raporda yok. Gereken veri: cash");
  });

  test("an empty cell and a value that cannot be computed look different", () => {
    const empty = renderToStaticMarkup(
      <SourcedValue label="Stoklar" value={{ status: "not_reported", value: null, unit: "TRY" }} />,
    );
    const missing = renderToStaticMarkup(
      <SourcedValue
        label="Stoklar"
        value={notComputable({ code: "missing_input", message: "Stoklar raporda yok.", needs: ["inventories"] }, "TRY")}
      />,
    );
    expect(/<button[^>]*>([^<]*)<\/button>/.exec(empty)?.[1]).not.toBe(
      /<button[^>]*>([^<]*)<\/button>/.exec(missing)?.[1],
    );
  });

  test("every not computable metric of the mock API shows its reason", () => {
    const all = Object.values(metrics).flatMap((r) => r.metrics);
    const missing = all.filter((m) => m.value.status === "not_computable");
    expect(missing.length).toBeGreaterThan(0);
    for (const m of missing) {
      const html = renderToStaticMarkup(<SourcedValue label={m.label} value={m.value} />);
      if (m.value.status !== "not_computable") continue;
      expect(text(html)).toContain(m.value.reason.message);
      expect(looksLikeZero(text(html))).toBe(false);
    }
  });
});
