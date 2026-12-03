/**
 * The finding list with no findings (#242): no finding is a valid result, not an error, so the page says that
 * nothing passed the thresholds and links to them. The component is rendered on its own; the page shows it when the
 * API answers with an empty list.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EmptyFindings } from "../src/components/EmptyFindings.tsx";
import { parseFindingListQuery } from "../src/lib/finding-filters.ts";
import { FINDING_DEFINITIONS } from "../src/lib/methodology.ts";

const render = (params: Record<string, string>) =>
  renderToStaticMarkup(<EmptyFindings query={parseFindingListQuery(params)} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("an empty quarter", () => {
  test("names the quarter and says nothing passed the thresholds", () => {
    const out = text(render({ quarter: "2026-2" }));
    expect(out).toContain("2026 yılının 2. çeyreğinde eşikleri aşan bir değişim yok.");
  });

  test("is not shown as an error", () => {
    const html = render({ quarter: "2026-2" });
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("notice-error");
    expect(text(html)).toContain("Bu bir hata değildir.");
  });

  test("links to the thresholds of every rule when no rule is selected", () => {
    expect(render({ quarter: "2026-2" })).toContain('href="/metodoloji#bulgular"');
  });

  test.each(FINDING_DEFINITIONS.map((d) => [d.id, d.title]))(
    "links to %s's own thresholds when it is selected",
    (id, title) => {
      const html = render({ quarter: "2026-2", rule: id });
      expect(html).toContain(`href="/metodoloji#${id}"`);
      expect(text(html)).toContain(title);
      expect(text(html)).toContain("seçili filtrelere uyan");
    },
  );

  test("without a quarter, speaks of the loaded quarters; the wording has no doubled spaces", () => {
    const out = text(render({}));
    expect(out).toContain("Yüklü dönemlerde eşikleri aşan bir değişim yok.");
    expect(render({ template: "general" })).not.toMatch(/ {2}/);
  });
});

describe("the methodology page has the anchors the links point to", () => {
  test("the S1–S3 section and each rule's card", async () => {
    const { default: MethodologyPage } = await import("../src/app/metodoloji/page.tsx");
    const html = renderToStaticMarkup(<MethodologyPage />);
    expect(html).toContain('id="bulgular"');
    for (const d of FINDING_DEFINITIONS) expect(html).toContain(`id="${d.id}"`);
  });
});
