/**
 * Disk use per quarter and removal on the settings page (#252), tested apart from its author (CONTRIBUTING rule 5).
 * Written from the issue: disk use per quarter; remove with confirmation; done when removing a quarter updates the
 * list. The page is rendered from what `GET /v1/storage` answers; the flow (remove, then read the list again, as the
 * page does after a removal) runs against the mock API, and the client is checked to send `DELETE` to the server.
 */
import { afterAll, describe, expect, test } from "bun:test";
import type { StorageSummary } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsManager } from "../src/components/SettingsManager.tsx";
import { createClient } from "../src/lib/api.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";
import { formatStorageBytes } from "../src/lib/settings-ui.ts";

const GB = 1_000_000_000;
const STORAGE: StorageSummary = {
  total_bytes: 3.2 * GB,
  free_bytes: 50 * GB,
  quarters: [
    { quarter: "2026-2", files: 612, reports: 610, size_bytes: 1.1 * GB },
    { quarter: "2026-1", files: 598, reports: 598, size_bytes: 2.1 * GB },
  ],
};

const page = (storage: StorageSummary | null) =>
  renderToStaticMarkup(
    <SettingsManager
      initialSettings={{ data_dir: "/data", quarters: ["2026-1", "2026-2"], llm: null }}
      initialStorage={storage}
    />,
  );
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const rowsOf = (html: string) =>
  [...(/<tbody>(.*?)<\/tbody>/s.exec(html)?.[1] ?? "").matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) =>
    [...(m[1] ?? "").matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => text(c[1] ?? "")),
  );
const metric = (html: string, term: string) => text(new RegExp(`<dt>${term}</dt><dd>(.*?)</dd>`).exec(html)?.[1] ?? "");

describe("disk use per quarter", () => {
  test("one row per stored quarter: the quarter, files, reports and its disk use", () => {
    const rows = rowsOf(page(STORAGE));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.slice(0, 4)).toEqual(["2026 · 2. çeyrek", "612", "610", "1,1 GB"]);
    expect(rows[1]?.slice(0, 4)).toEqual(["2026 · 1. çeyrek", "598", "598", "2,1 GB"]);
  });

  test("the total, the free space and the count", () => {
    const html = page(STORAGE);
    expect(metric(html, "Toplam kullanılan alan")).toBe("3,2 GB");
    expect(metric(html, "Boş disk alanı")).toBe("50,0 GB");
    expect(metric(html, "Kayıtlı dönem")).toBe("2");
  });

  test.each([
    [0, "0 MB"],
    [400_000, "< 1 MB"],
    [250_000_000, "250 MB"],
    [1.05 * GB, "1,1 GB"],
  ])("%d bytes read %s", (bytes, shown) => {
    expect(formatStorageBytes(bytes)).toBe(shown);
  });

  test("free space that could not be measured, and no answer from the server, say so", () => {
    expect(metric(page({ ...STORAGE, free_bytes: null }), "Boş disk alanı")).toBe("Ölçülemedi");
    expect(metric(page(null), "Toplam kullanılan alan")).toBe("—");
  });

  test("no stored quarter: no empty table, and a way to the first-run setup", () => {
    const html = page({ total_bytes: 0, free_bytes: 50 * GB, quarters: [] });
    expect(html).not.toContain("<tbody>");
    expect(html).toContain('href="/kurulum"');
  });
});

describe("remove with confirmation", () => {
  test("each row has a remove button, and nothing is removed in one click: no confirm button yet", () => {
    const rows = rowsOf(page(STORAGE));
    for (const r of rows) expect(r[4]).toBe("Kaldır");
    expect(text(page(STORAGE))).not.toContain("Evet, kaldır");
  });

  test("the client removes with DELETE /v1/quarters/{quarter}", async () => {
    const calls: string[] = [];
    const client = createClient({
      baseUrl: "",
      fetch: async (url, init) => {
        calls.push(`${init?.method} ${url}`);
        return Response.json({ quarter: "2026-2", removed_files: 1, removed_reports: 1, freed_bytes: 1 });
      },
    });
    await client.removeQuarter("2026-2");
    expect(calls).toEqual(["DELETE /v1/quarters/2026-2"]);
  });
});

describe("removing a quarter updates the list", () => {
  const client = createClient({
    baseUrl: "http://127.0.0.1/api/mock",
    fetch: async (input, init) => handleMockRequest(new Request(String(input), init)),
  });
  let saved: string[] = [];
  afterAll(async () => {
    await client.updateSettings({ quarters: saved });
  });

  test("after the removal, the list the page reads again no longer has it, and the total went down", async () => {
    saved = (await client.settings()).quarters;
    const quarter = (await client.meta()).quarters[0]?.quarter ?? "2026-2";
    await client.updateSettings({ quarters: [...new Set([...saved, quarter])] });
    const before = await client.storage();
    const listed = before.quarters.find((q) => q.quarter === quarter);
    expect(listed).toBeDefined();
    expect(rowsOf(page(before)).some((r) => r[0] === text(`${quarter.replace("-", " · ")}. çeyrek`))).toBe(true);

    const removed = await client.removeQuarter(quarter);
    expect(removed.quarter).toBe(quarter);
    expect(removed.freed_bytes).toBe(listed?.size_bytes as number);

    const after = await client.storage();
    expect(after.quarters.map((q) => q.quarter)).not.toContain(quarter);
    expect(after.total_bytes).toBe(before.total_bytes - (listed?.size_bytes ?? 0));
    expect(rowsOf(page(after))).toHaveLength(after.quarters.length);
    expect((await client.settings()).quarters).not.toContain(quarter);
  });
});
