/**
 * The first-run screen (#165, #250, #251), tested apart from its author (CONTRIBUTING rule 5). Written from the issues:
 * - #165: an empty installation opens the setup; a new user reaches the finding list from it. Raw files are about
 *   1 GB a quarter unpacked (`docs/kap.md`). Turkish UI: no *sinyal*, no directive wording, no prices.
 * - #250: a list of quarters with an estimated size, the total estimate and the free space; the choice is saved
 *   through `PUT /v1/settings` (#226), and choosing quarters starts the download.
 * - #251: progress from the server-sent events (#227); errors are listed and the rest continues; the panel can be
 *   closed and reopened; progress is still there after a reload.
 */
import { afterAll, describe, expect, test } from "bun:test";
import type { DownloadEvent, DownloadState, Meta, Settings } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { FirstRunSetup } from "../src/components/FirstRunSetup.tsx";
import { createClient, type Fetch } from "../src/lib/api.ts";
import {
  applyDownloadEvent,
  buildQuarterOptions,
  ESTIMATED_BYTES_PER_QUARTER,
  estimateDiskBytes,
  FIRST_KAP_QUARTER,
  formatBytes,
  initialProgressMap,
  latestAvailableQuarter,
  type QuarterProgress,
  shouldRedirectToSetup,
} from "../src/lib/first-run.ts";
import { handleMockRequest } from "../src/lib/mock-api.ts";

const GB = 1_000_000_000;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const EMPTY_META: Meta = { app_version: "0.1.0", config_version: "1", quarters: [] };
const SETTINGS = (quarters: string[] = []): Settings => ({ data_dir: "/data", quarters, llm: null });
const QUARTERS = ["2026-2", "2026-1", "2025-4", "2025-3"];

const render = (props: Partial<Parameters<typeof FirstRunSetup>[0]> = {}) =>
  renderToStaticMarkup(
    <FirstRunSetup
      meta={EMPTY_META}
      settings={SETTINGS()}
      downloadState={{ running: false, free_bytes: 50 * GB, quarters: [] }}
      availableQuarters={QUARTERS}
      {...props}
    />,
  );

/** The value shown next to a `dt` of the disk summary. */
const metric = (html: string, term: string) => text(new RegExp(`<dt>${term}</dt><dd>(.*?)</dd>`).exec(html)?.[1] ?? "");

describe("an empty installation opens the setup (#165)", () => {
  test("no quarter loaded: the setup; quarters loaded: the findings", () => {
    expect(shouldRedirectToSetup(EMPTY_META)).toBe(true);
    expect(shouldRedirectToSetup({ ...EMPTY_META, quarters: [{ quarter: "2026-2", files: 3, quality: {} }] })).toBe(
      false,
    );
  });

  test("an API that cannot be reached is not read as an empty installation", () => {
    expect(shouldRedirectToSetup(null)).toBe(false);
  });

  test("the way to the findings appears once a quarter is in, not before", () => {
    expect(render()).not.toContain('href="/bulgular"');
    const state: DownloadState = {
      running: false,
      free_bytes: 50 * GB,
      quarters: [{ quarter: "2026-2", status: "done", files_stored: 3, files_failed: 0, error: null }],
    };
    expect(render({ settings: SETTINGS(["2026-2"]), downloadState: state })).toContain('href="/bulgular"');
  });

  test("Turkish wording: no 'sinyal', no directive words, no prices (docs/legal.md)", () => {
    const shown = text(render()).toLocaleLowerCase("tr-TR");
    expect(shown).toContain("ilk kurulum");
    expect(shown).not.toMatch(/sinyal|tavsiye|\bal\b|\bsat\b|fiyat|hedef/);
  });
});

describe("the quarter list (#250)", () => {
  test("newest first, every quarter once, from the first KAP quarter to the last finished one", () => {
    const all = buildQuarterOptions({ from: FIRST_KAP_QUARTER, to: "2026-2" });
    expect(all[0]).toBe("2026-2");
    expect(all.at(-1)).toBe(FIRST_KAP_QUARTER);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength((2026 - 2009) * 4 + 2);
    expect(all.every((q) => /^\d{4}-[1-4]$/.test(q))).toBe(true);
  });

  test.each([
    ["2026-01-15T12:00:00Z", "2025-4"],
    ["2026-03-31T12:00:00Z", "2025-4"],
    ["2026-04-01T12:00:00Z", "2026-1"],
    ["2026-12-03T12:00:00Z", "2026-3"],
  ])("on %s the last quarter offered is %s, never one still running", (now, quarter) => {
    expect(latestAvailableQuarter(new Date(now))).toBe(quarter);
  });

  test("each quarter shows its estimated size, about 1 GB unpacked", () => {
    expect(ESTIMATED_BYTES_PER_QUARTER).toBe(GB);
    const html = render();
    const options = [...html.matchAll(/<label class="quarter-option"[^>]*>(.*?)<\/label>/g)].map((m) =>
      text(m[1] ?? ""),
    );
    expect(options).toHaveLength(QUARTERS.length);
    for (const o of options) expect(o).toContain("~1,0 GB");
    expect(options[0]).toContain("2026");
  });

  test("a quarter already loaded costs nothing and says so", () => {
    const meta: Meta = { ...EMPTY_META, quarters: [{ quarter: "2026-2", files: 3, quality: {} }] };
    const html = render({ meta, settings: SETTINGS(["2026-2", "2026-1"]) });
    const first = text(/<label class="quarter-option"[^>]*>(.*?)<\/label>/.exec(html)?.[1] ?? "");
    expect(first).toContain("Yüklü");
    expect(first).not.toContain("GB");
    expect(metric(html, "Tahmini disk gereksinimi")).toBe("1,0 GB");
  });
});

describe("the disk estimate and the free space (#250)", () => {
  test("the total counts each quarter not yet loaded once", () => {
    expect(estimateDiskBytes([], [])).toBe(0);
    expect(estimateDiskBytes(["2026-2", "2026-1"], [])).toBe(2 * GB);
    expect(estimateDiskBytes(["2026-2", "2026-2", "2026-1"], [])).toBe(2 * GB);
    expect(estimateDiskBytes(["2026-2", "2026-1"], ["2026-1", "2025-4"])).toBe(GB);
  });

  test.each([
    [0, "0 MB"],
    [250_000_000, "250 MB"],
    [GB, "1,0 GB"],
    [12_345_000_000, "12,3 GB"],
    [Number.NaN, "0 MB"],
  ])("%d bytes read %s, with a Turkish decimal comma", (bytes, shown) => {
    expect(formatBytes(bytes)).toBe(shown);
  });

  test("the summary gives the count, the estimate and the free space", () => {
    const html = render({ settings: SETTINGS(["2026-2", "2026-1", "2025-4"]) });
    expect(metric(html, "Seçili dönem")).toBe("3 dönem");
    expect(metric(html, "Tahmini disk gereksinimi")).toBe("3,0 GB");
    expect(metric(html, "Boş disk alanı")).toBe("50,0 GB");
  });

  test("free space the server could not measure says so, and is not taken as zero", () => {
    const html = render({ downloadState: { running: false, free_bytes: null, quarters: [] } });
    expect(metric(html, "Boş disk alanı")).toBe("Ölçülemedi");
    expect(html).not.toContain("notice-warning");
  });

  test("a warning when the estimate is more than the free space, none when it fits", () => {
    const tight = render({
      settings: SETTINGS(["2026-2", "2026-1"]),
      downloadState: { running: false, free_bytes: 1.5 * GB, quarters: [] },
    });
    expect(tight).toContain("notice-warning");
    expect(render({ settings: SETTINGS(["2026-2"]) })).not.toContain("notice-warning");
  });
});

describe("saving the choice and starting the download (#250)", () => {
  test("the settings are saved with PUT /v1/settings, the download started with POST /v1/downloads", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const fetch: Fetch = async (input, init) => {
      const url = new URL(String(input));
      calls.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      const answer =
        url.pathname === "/v1/settings" ? SETTINGS(["2026-1", "2026-2"]) : { added: ["2026-1"], running: true };
      return new Response(JSON.stringify(answer), { status: url.pathname === "/v1/downloads" ? 202 : 200 });
    };
    const client = createClient({ baseUrl: "http://127.0.0.1:8787", fetch });
    await client.updateSettings({ quarters: ["2026-1", "2026-2"] });
    expect(await client.startDownload({ quarters: ["2026-1", "2026-2"] })).toEqual({
      added: ["2026-1"],
      running: true,
    });
    expect(calls).toEqual([
      { method: "PUT", path: "/v1/settings", body: { quarters: ["2026-1", "2026-2"] } },
      { method: "POST", path: "/v1/downloads", body: { quarters: ["2026-1", "2026-2"] } },
    ]);
    expect(client.downloadEventsUrl()).toBe("http://127.0.0.1:8787/v1/downloads/events");
  });

  test("the saved quarters are chosen when the screen opens again", () => {
    const html = render({ settings: SETTINGS(["2025-4"]) });
    const checked = [...html.matchAll(/<label class="quarter-option" data-checked="(true|false)"/g)].map((m) => m[1]);
    expect(checked).toEqual(["false", "false", "true", "false"]);
  });

  test("an empty installation with nothing saved starts with a choice, so the estimate is never blank", () => {
    expect(metric(render(), "Seçili dönem")).not.toBe("0 dönem");
  });
});

describe("live progress (#251)", () => {
  const run = (events: DownloadEvent[], from: Record<string, QuarterProgress> = {}) =>
    events.reduce(applyDownloadEvent, from);

  test("progress moves forward, and done keeps what was stored", () => {
    const p = run([
      { type: "progress", quarter: "2026-1", done: 0, total: 0 },
      { type: "progress", quarter: "2026-1", done: 1, total: 2 },
    ]);
    expect(p["2026-1"]).toMatchObject({ status: "running", done: 1, total: 2 });
    expect(run([{ type: "done", quarter: "2026-1", stored: 2, failed: 0 }], p)["2026-1"]).toMatchObject({
      status: "done",
      stored: 2,
      failed: 0,
      errors: [],
    });
  });

  test("an error is listed for its quarter only, and the other quarters continue", () => {
    const p = run([
      { type: "progress", quarter: "2026-1", done: 1, total: 2 },
      { type: "error", quarter: "2025-4", file: null, message: "KAP yanıt vermedi" },
      { type: "done", quarter: "2025-4", stored: 0, failed: 0 },
      { type: "progress", quarter: "2026-1", done: 2, total: 2 },
      { type: "done", quarter: "2026-1", stored: 2, failed: 0 },
    ]);
    expect(p["2025-4"]).toMatchObject({ status: "failed", errors: ["KAP yanıt vermedi"] });
    expect(p["2026-1"]).toMatchObject({ status: "done", stored: 2, errors: [] });
  });

  test("some files lost: incomplete, with each file's error once", () => {
    const error: DownloadEvent = { type: "error", quarter: "2026-2", file: "A.xls", message: "bozuk dosya" };
    const p = run([error, error, { type: "done", quarter: "2026-2", stored: 2, failed: 1 }]);
    expect(p["2026-2"]).toMatchObject({ status: "incomplete", stored: 2, failed: 1 });
    expect(p["2026-2"]?.errors).toEqual(["A.xls: bozuk dosya"]);
  });

  test("an event of one quarter leaves the map of the others as it was", () => {
    const before = run([{ type: "done", quarter: "2026-1", stored: 2, failed: 0 }]);
    const after = applyDownloadEvent(before, { type: "progress", quarter: "2026-2", done: 0, total: 3 });
    expect(after["2026-1"]).toBe(before["2026-1"] as QuarterProgress);
    expect(before["2026-2"]).toBeUndefined();
  });

  test("the panel shows each quarter, its state and its errors, in Turkish", () => {
    const state: DownloadState = {
      running: true,
      free_bytes: 50 * GB,
      quarters: [
        { quarter: "2026-2", status: "running", files_stored: 1, files_failed: 0, error: null },
        { quarter: "2026-1", status: "done", files_stored: 2, files_failed: 0, error: null },
        { quarter: "2025-4", status: "failed", files_stored: 0, files_failed: 0, error: "KAP yanıt vermedi" },
      ],
    };
    const html = render({ settings: SETTINGS(["2026-2", "2026-1", "2025-4"]), downloadState: state });
    expect(html.match(/<li class="progress-item">/g)).toHaveLength(3);
    const shown = text(/<ul class="progress-list">(.*)<\/ul>/s.exec(html)?.[1] ?? "");
    expect(shown).toMatch(/2026 · 2\. çeyrek İndiriliyor/);
    expect(shown).toMatch(/2026 · 1\. çeyrek Tamamlandı 2 dosya kaydedildi/);
    expect(shown).toMatch(/2025 · 4\. çeyrek Hata .*Diğer dönemler devam eder\. KAP yanıt vermedi/);
    expect(html).toContain("<progress");
  });

  test("the panel can be closed and opened again", () => {
    const state: DownloadState = {
      running: true,
      free_bytes: 50 * GB,
      quarters: [{ quarter: "2026-2", status: "running", files_stored: 0, files_failed: 0, error: null }],
    };
    const html = render({ settings: SETTINGS(["2026-2"]), downloadState: state });
    expect(html).toContain("İlerleme panelini gizle");
    expect(html).toContain("indirme sunucuda devam eder");
  });
});

describe("after a reload (#251)", () => {
  test("the progress comes back from GET /v1/downloads, with its errors", () => {
    const state: DownloadState = {
      running: true,
      free_bytes: null,
      quarters: [
        { quarter: "2026-1", status: "done", files_stored: 2, files_failed: 0, error: null },
        { quarter: "2025-4", status: "failed", files_stored: 0, files_failed: 0, error: "KAP yanıt vermedi" },
        { quarter: "2026-2", status: "running", files_stored: 1, files_failed: 0, error: null },
      ],
    };
    const p = initialProgressMap(["2026-2", "2026-1", "2025-4"], [], state);
    expect(p["2026-1"]).toMatchObject({ status: "done", stored: 2 });
    expect(p["2025-4"]).toMatchObject({ status: "failed", errors: ["KAP yanıt vermedi"] });
    expect(p["2026-2"]).toMatchObject({ status: "running", done: 1 });
    // The stream picks up from there.
    expect(applyDownloadEvent(p, { type: "progress", quarter: "2026-2", done: 2, total: 3 })["2026-2"]).toMatchObject({
      status: "running",
      done: 2,
      total: 3,
    });
  });

  test("a quarter loaded before, with no download record, is shown as done", () => {
    const p = initialProgressMap(["2026-2"], [{ quarter: "2026-2", files: 3 }], {
      running: false,
      free_bytes: 1,
      quarters: [],
    });
    expect(p["2026-2"]).toMatchObject({ status: "done", stored: 3 });
  });

  test("a quarter neither saved nor loaded is not invented", () => {
    expect(initialProgressMap(["2026-2"], [], null)).toEqual({});
  });
});

describe("the whole flow against the mock API", () => {
  const client = createClient({
    baseUrl: "http://127.0.0.1/api/mock",
    fetch: async (input, init) => handleMockRequest(new Request(String(input), init)),
  });
  let saved: string[] = [];
  afterAll(async () => {
    await client.updateSettings({ quarters: saved });
  });

  test("save, start, follow the events to the end, and find the state after a reload", async () => {
    saved = (await client.settings()).quarters;
    const quarter = (await client.meta()).quarters[0]?.quarter ?? "2026-2";
    expect((await client.updateSettings({ quarters: [quarter] })).quarters).toEqual([quarter]);
    expect((await client.startDownload({ quarters: [quarter] })).added).toEqual([quarter]);

    const stream = await handleMockRequest(new Request(client.downloadEventsUrl()));
    expect(stream.headers.get("content-type")).toStartWith("text/event-stream");
    const events = (await stream.text())
      .split("\n\n")
      .map((block) => /^data: (.*)$/m.exec(block)?.[1])
      .filter((d): d is string => d !== undefined)
      .map((d) => JSON.parse(d) as DownloadEvent);
    const progress = events.reduce(applyDownloadEvent, {} as Record<string, QuarterProgress>);
    expect(progress[quarter]?.status).toBe("done");

    const after = await client.downloads();
    expect(after.quarters.find((q) => q.quarter === quarter)?.status).toBe("done");
    expect(initialProgressMap([quarter], [], after)[quarter]?.status).toBe("done");
  });
});
