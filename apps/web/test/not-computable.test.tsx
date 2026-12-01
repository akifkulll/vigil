/**
 * Explicit "not computable" state (#84): missing values never look like zero or blank.
 */
import { describe, expect, test } from "bun:test";
import type { Reason, ReasonCode } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { NotComputable, REASON_LABELS } from "../src/components/NotComputable.tsx";
import { SourcedValue } from "../src/components/SourcedValue.tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("NotComputable", () => {
  test("shows explicit status, reason message, and needed data", () => {
    const reason: Reason = {
      code: "missing_input",
      message: "Satışların maliyeti raporda yok.",
      needs: ["cost_of_sales", "revenue"],
    };
    const html = renderToStaticMarkup(<NotComputable reason={reason} />);
    expect(html).toContain('data-reason-code="missing_input"');
    expect(text(html)).toBe("Hesaplanamaz Satışların maliyeti raporda yok. Gereken veri: cost_of_sales, revenue");
  });

  test("omits needed-data line when needs is empty", () => {
    const reason: Reason = {
      code: "not_applicable",
      message: "Brüt kâr marjı banka şablonuna uygulanmaz.",
      needs: [],
    };
    const html = renderToStaticMarkup(<NotComputable reason={reason} />);
    expect(text(html)).toBe("Hesaplanamaz Brüt kâr marjı banka şablonuna uygulanmaz.");
    expect(html).not.toContain("Gereken veri");
  });

  test("falls back to a Turkish description for every reason code when message is blank", () => {
    const codes: ReasonCode[] = [
      "missing_input",
      "zero_denominator",
      "template_not_supported",
      "period_mismatch",
      "blocked_by_check",
      "not_applicable",
    ];
    for (const code of codes) {
      const html = renderToStaticMarkup(<NotComputable reason={{ code, message: "   ", needs: [] }} />);
      expect(REASON_LABELS[code].length).toBeGreaterThan(0);
      expect(text(html)).toBe(`Hesaplanamaz ${REASON_LABELS[code]}`);
    }
  });

  test("can hide the status badge when embedded inside SourcedValue", () => {
    const html = renderToStaticMarkup(
      <NotComputable reason={{ code: "zero_denominator", message: "Hasılat sıfır.", needs: [] }} showStatus={false} />,
    );
    expect(text(html)).toBe("Hasılat sıfır.");
  });

  test("SourcedValue delegates not_computable details to NotComputable", () => {
    const html = renderToStaticMarkup(
      <SourcedValue
        label="Brüt marj"
        value={{
          status: "not_computable",
          value: null,
          unit: "ratio",
          reason: { code: "blocked_by_check", message: "Bilanço denkliği sağlanmadı.", needs: [] },
        }}
      />,
    );
    expect(html).toContain('data-status="not_computable"');
    expect(html).toContain('data-reason-code="blocked_by_check"');
    expect(text(html)).toBe("Hesaplanamaz Bilanço denkliği sağlanmadı.");
  });
});
