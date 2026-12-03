/**
 * First-run setup screen (#165, #250, #251): quarter picker with disk estimates and free space,
 * saving choices via settings + starting downloads, SSE live progress with error isolation, and
 * reaching the finding list from an empty installation.
 */
import { describe, expect, test } from "bun:test";
import type { DownloadEvent, DownloadState, Meta, Settings } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { FirstRunSetup } from "../src/components/FirstRunSetup.tsx";
import {
  applyDownloadEvent,
  buildQuarterOptions,
  ESTIMATED_BYTES_PER_QUARTER,
  estimateDiskBytes,
  formatBytes,
  formatQuarterLabel,
  initialProgressMap,
  shouldRedirectToSetup,
} from "../src/lib/first-run.ts";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("first-run domain helpers (#250, #251)", () => {
  test("builds newest-first quarter options from a start quarter to a latest quarter", () => {
    const quarters = buildQuarterOptions({ from: "2025-3", to: "2026-2" });
    expect(quarters).toEqual(["2026-2", "2026-1", "2025-4", "2025-3"]);
  });

  test("estimates disk usage only for quarters not yet loaded", () => {
    expect(estimateDiskBytes(["2026-2", "2026-1", "2025-4"], ["2026-2"])).toBe(2 * ESTIMATED_BYTES_PER_QUARTER);
    expect(estimateDiskBytes(["2026-2"], ["2026-2"])).toBe(0);
  });

  test("formats byte sizes and Turkish quarter labels cleanly", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(500_000_000)).toBe("500 MB");
    expect(formatBytes(2_500_000_000)).toBe("2,5 GB");
    expect(formatQuarterLabel("2026-2")).toBe("2026 · 2. çeyrek");
  });

  test("restores persisted download status and applies SSE progress, error, and done events", () => {
    const state: DownloadState = {
      running: true,
      free_bytes: 20_000_000_000,
      quarters: [
        { quarter: "2025-4", status: "failed", files_stored: 0, files_failed: 0, error: "KAP 500" },
        { quarter: "2026-1", status: "running", files_stored: 1, files_failed: 0, error: null },
      ],
    };
    let progress = initialProgressMap(["2025-4", "2026-1"], [], state);
    expect(progress["2025-4"]?.status).toBe("failed");
    expect(progress["2025-4"]?.errors).toEqual(["KAP 500"]);

    const events: DownloadEvent[] = [
      { type: "progress", quarter: "2026-1", done: 3, total: 5 },
      { type: "error", quarter: "2026-1", file: "BAD.xls", message: "eksik arşiv" },
      { type: "done", quarter: "2026-1", stored: 4, failed: 1 },
    ];
    for (const ev of events) {
      progress = applyDownloadEvent(progress, ev);
    }

    expect(progress["2026-1"]).toEqual({
      quarter: "2026-1",
      status: "incomplete",
      done: 4,
      total: 5,
      stored: 4,
      failed: 1,
      errors: ["BAD.xls: eksik arşiv"],
    });
    // Earlier quarter error stays intact while other quarters finish.
    expect(progress["2025-4"]?.errors).toEqual(["KAP 500"]);
  });

  test("redirects empty installations to /kurulum and loaded installations to /bulgular", () => {
    const empty: Meta = { app_version: "0.1.0", config_version: "2026-11-01", quarters: [] };
    const loaded: Meta = {
      app_version: "0.1.0",
      config_version: "2026-11-01",
      quarters: [{ quarter: "2026-2", files: 10, quality: { pass: 10 } }],
    };
    expect(shouldRedirectToSetup(empty)).toBe(true);
    expect(shouldRedirectToSetup(loaded)).toBe(false);
    expect(shouldRedirectToSetup(null)).toBe(false);
  });
});

describe("FirstRunSetup component (#165, #250, #251)", () => {
  const emptyMeta: Meta = { app_version: "0.1.0", config_version: "2026-11-01", quarters: [] };
  const emptySettings: Settings = { data_dir: "/data", quarters: ["2026-2", "2026-1"], llm: null };

  test("renders quarter picker with per-quarter size, total disk estimate, and free disk space", () => {
    const downloadState: DownloadState = { running: false, free_bytes: 25_000_000_000, quarters: [] };
    const html = renderToStaticMarkup(
      <FirstRunSetup
        meta={emptyMeta}
        settings={emptySettings}
        downloadState={downloadState}
        availableQuarters={["2026-2", "2026-1", "2025-4"]}
      />,
    );
    const shown = text(html);
    expect(shown).toContain("2026 · 2. çeyrek");
    expect(shown).toContain("~1,0 GB");
    expect(shown).toContain("2,0 GB");
    expect(shown).toContain("25,0 GB");
    expect(html).toContain('type="checkbox"');
  });

  test("shows a clear warning when estimated disk usage exceeds free space", () => {
    const tightDisk: DownloadState = { running: false, free_bytes: 1_500_000_000, quarters: [] };
    const html = renderToStaticMarkup(
      <FirstRunSetup
        meta={emptyMeta}
        settings={emptySettings}
        downloadState={tightDisk}
        availableQuarters={["2026-2", "2026-1"]}
      />,
    );
    expect(text(html)).toContain("Boş disk alanı tahmini gereksinimden az");
  });

  test("renders persisted download progress, errors, and link to /bulgular when a quarter is ready", () => {
    const downloadState: DownloadState = {
      running: true,
      free_bytes: 20_000_000_000,
      quarters: [
        { quarter: "2025-4", status: "failed", files_stored: 0, files_failed: 0, error: "KAP sunucusu yanıt vermedi" },
        { quarter: "2026-1", status: "done", files_stored: 42, files_failed: 0, error: null },
        { quarter: "2026-2", status: "running", files_stored: 10, files_failed: 0, error: null },
      ],
    };
    const html = renderToStaticMarkup(
      <FirstRunSetup
        meta={emptyMeta}
        settings={{ data_dir: "/data", quarters: ["2025-4", "2026-1", "2026-2"], llm: null }}
        downloadState={downloadState}
        availableQuarters={["2026-2", "2026-1", "2025-4"]}
      />,
    );
    const shown = text(html);
    expect(shown).toContain("KAP sunucusu yanıt vermedi");
    expect(shown).toContain("42 dosya");
    expect(html).toContain("<progress");
    expect(html).toContain('href="/bulgular"');
  });
});
