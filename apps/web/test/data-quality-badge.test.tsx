/**
 * The data quality badge (#236), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: the
 * states passed, known error, not checked and failed (and the two read errors) each render with their text; a
 * tooltip gives the reason; the badge is what the company page and the quality page show.
 */
import { describe, expect, test } from "bun:test";
import type { Quality } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyHeader } from "../src/components/CompanyHeader.tsx";
import { DataQualityBadge, QUALITY_REASONS } from "../src/components/DataQualityBadge.tsx";
import { QUALITY_LABELS } from "../src/lib/quality.ts";

const STATES: readonly [Quality, string][] = [
  ["pass", "Geçti"],
  ["known_error", "Bilinen hata"],
  ["not_checked", "Kontrol edilmedi"],
  ["fail", "Geçemedi"],
  ["parse_error", "Okunamadı"],
  ["no_values", "Değer yok"],
];
const badge = (quality: Quality, props: { reason?: string | null; prefix?: string } = {}) =>
  renderToStaticMarkup(<DataQualityBadge quality={quality} {...props} />);
/** The text a sighted reader sees: the badge without its visually hidden part. */
const visible = (html: string) => html.replace(/<span class="sr-only">.*?<\/span>/s, "").replace(/<[^>]+>/g, "");
const hidden = (html: string) => /<span class="sr-only">(.*?)<\/span>/s.exec(html)?.[1] ?? "";
const title = (html: string) => /title="([^"]*)"/.exec(html)?.[1];

describe("each state renders with its text", () => {
  test("every status of the API has a label and a default reason", () => {
    const all = Object.keys(QUALITY_LABELS).sort();
    expect(STATES.map(([q]): string => q).sort()).toEqual(all);
    expect(Object.keys(QUALITY_REASONS).sort()).toEqual(all);
  });

  test.each(STATES)("%s: %s", (quality, text) => {
    const html = badge(quality);
    expect(visible(html)).toBe(text);
    expect(html).toContain(`data-quality="${quality}"`);
  });

  test("a prefix goes before the label", () => {
    expect(visible(badge("fail", { prefix: "Kalite: " }))).toBe("Kalite: Geçemedi");
  });

  test("failed and unreadable reports stand out; passed, known and unchecked ones do not", () => {
    const attention = STATES.filter(([q]) => badge(q).includes("badge-attention")).map(([q]) => q);
    expect(attention.sort()).toEqual(["fail", "no_values", "parse_error"]);
  });
});

describe("the reason", () => {
  test("the given reason is the tooltip, and screen readers get it too", () => {
    const reason = "Toplam varlıklar ≠ toplam kaynaklar (difference -250000)";
    const html = badge("fail", { reason });
    expect(title(html)).toBe(reason);
    expect(hidden(html)).toBe(`: ${reason}`);
  });

  test.each(STATES)("%s without a reason falls back to its own explanation", (quality) => {
    for (const reason of [undefined, null, "", "   "]) {
      const html = badge(quality, { reason });
      expect(title(html)).toBe(QUALITY_REASONS[quality]);
      expect(hidden(html)).toBe(`: ${QUALITY_REASONS[quality]}`);
    }
  });

  test("not checked is explained as checks not defined for the filing, not as checks still to run", () => {
    expect(QUALITY_REASONS.not_checked).toContain("tanımlı değil");
    expect(QUALITY_REASONS.not_checked).not.toContain("henüz");
  });

  test("a known error is told apart from a failure", () => {
    expect(QUALITY_REASONS.known_error).not.toBe(QUALITY_REASONS.fail);
    expect(QUALITY_REASONS.known_error).toContain("bilinen hata");
  });
});

describe("where it is shown", () => {
  test("the company page report selector uses the badge for every report", () => {
    const report = (document_id: string, quality: Quality) => ({
      document_id,
      year: 2026,
      quarter: 2,
      quality,
      consolidation: "consolidated" as const,
      published_at: null,
      corrects: null,
    });
    const html = renderToStaticMarkup(
      <CompanyHeader
        company={{
          code: "X",
          codes: ["X"],
          title: null,
          template: "general",
          sector: null,
          member_id: null,
          latest_report: null,
          reports: [report("1", "pass"), report("2", "known_error")],
        }}
        selected={null}
      />,
    );
    expect(html.match(/data-quality="/g)).toHaveLength(2);
    expect(html).toContain(`title="${QUALITY_REASONS.known_error}"`);
  });
});
