/**
 * `GET /v1/downloads` (#250, #251): returns whether a download is running, free disk space on the data volume,
 * and persisted status per chosen quarter so the first-run screen restores progress after a reload or restart.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DownloadState } from "@vigil/api-types";
import { createApp } from "../src/api/app.ts";
import { Downloads, downloadRoutes } from "../src/api/downloads.ts";
import { KapClient } from "../src/kap.ts";
import { chooseQuarters } from "../src/quarter-downloads.ts";
import { migrateStore } from "../src/store-schema.ts";
import { memoryStore, type Store } from "../src/zova.ts";
import { makeZip } from "./fixtures/zip.ts";

let store: Store;
let raw: string;

beforeEach(() => {
  store = memoryStore();
  migrateStore(store);
  raw = mkdtempSync(join(tmpdir(), "vigil-downloads-state-"));
});

afterEach(() => {
  store.close();
  rmSync(raw, { recursive: true, force: true });
});

describe("GET /v1/downloads (#250, #251)", () => {
  test("returns idle state, free disk space, and persisted chosen quarters", async () => {
    chooseQuarters(store, [{ year: 2026, quarter: 1 }], new Date("2026-11-01T08:00:00Z"));
    const downloads = new Downloads(store, { rawDir: raw });
    const app = createApp({ routes: [downloadRoutes(downloads)] });

    const res = await app.fetch(new Request("http://127.0.0.1/v1/downloads"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as DownloadState;
    expect(body.running).toBe(false);
    expect(typeof body.free_bytes).toBe("number");
    expect((body.free_bytes ?? 0) > 0).toBe(true);
    expect(body.quarters).toEqual([
      {
        quarter: "2026-1",
        status: "pending",
        files_stored: 0,
        files_failed: 0,
        error: null,
      },
    ]);
  });

  test("reflects completed and failed quarters after a run", async () => {
    const zip = makeZip({ "CO1_2026101_2026_1.xls": "file 1" });
    const kap = new KapClient({
      transport: async (u) =>
        u.endsWith("/2026/1") ? new Response(new Uint8Array(zip)) : new Response("{}", { status: 500 }),
      sleep: async () => {},
    });
    const downloads = new Downloads(store, {
      kap,
      rawDir: raw,
      retries: 1,
      sleep: async () => {},
      freeBytes: () => 50_000_000_000,
    });
    const app = createApp({ routes: [downloadRoutes(downloads)] });

    const start = await app.fetch(
      new Request("http://127.0.0.1/v1/downloads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quarters: ["2025-4", "2026-1"] }),
      }),
    );
    expect(start.status).toBe(202);
    await downloads.idle();

    const res = await app.fetch(new Request("http://127.0.0.1/v1/downloads"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as DownloadState;
    expect(body.running).toBe(false);
    expect(body.free_bytes).toBe(50_000_000_000);
    expect(body.quarters).toHaveLength(2);
    expect(body.quarters[0]?.quarter).toBe("2025-4");
    expect(body.quarters[0]?.status).toBe("failed");
    expect(body.quarters[0]?.error).not.toBeNull();
    expect(body.quarters[1]).toEqual({
      quarter: "2026-1",
      status: "done",
      files_stored: 1,
      files_failed: 0,
      error: null,
    });
  });
});
