/**
 * `GET /v1/downloads`, what the first-run screen reads (#165, #250, #251), tested apart from its author (CONTRIBUTING
 * rule 5). Written from the issues: the screen shows the free disk space next to the estimate (#250); errors are listed
 * per quarter while the rest continues, and progress is still there after the page is reloaded (#251), so the state
 * must come from the store, not from the browser. KAP is fake: 2026/1 has 2 files, 2026/2 has 3, 2025/4 is missing.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DownloadState } from "@vigil/api-types";
import type { Hono } from "hono";
import { createApp } from "../src/api/app.ts";
import { Downloads, downloadRoutes, freeDiskBytes } from "../src/api/downloads.ts";
import { KapClient } from "../src/kap.ts";
import { migrateStore } from "../src/store-schema.ts";
import { memoryStore, type Store } from "../src/zova.ts";
import { makeZip } from "./fixtures/zip.ts";

const zipOf = (year: number, quarter: number, n: number) =>
  makeZip(
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `CO${i}_${year}${quarter}0${i}_${year}_${quarter}.xls`,
        `${year}/${quarter} file ${i}`,
      ]),
    ),
  );
const ZIPS: Record<string, () => Buffer> = { "2026/1": () => zipOf(2026, 1, 2), "2026/2": () => zipOf(2026, 2, 3) };

let store: Store;
let raw: string;
let gate: Promise<void>;
let open: () => void;
const running: Downloads[] = [];

function downloadsOn(s: Store, freeBytes?: () => number | null): Downloads {
  const kap = new KapClient({
    transport: async (u) => {
      await gate;
      const make = ZIPS[u.split("/").slice(-2).join("/")];
      return make ? new Response(new Uint8Array(make())) : new Response('{"success":false}', { status: 500 });
    },
    sleep: async () => {},
  });
  const d = new Downloads(s, { kap, rawDir: raw, retries: 1, sleep: async () => {}, freeBytes });
  running.push(d);
  return d;
}

const appOf = (d: Downloads): Hono => createApp({ routes: [downloadRoutes(d)] });

async function state(app: Hono): Promise<DownloadState> {
  const r = await app.fetch(new Request("http://127.0.0.1/v1/downloads"));
  expect(r.status).toBe(200);
  return (await r.json()) as DownloadState;
}

async function start(app: Hono, quarters: string[]) {
  const r = await app.fetch(
    new Request("http://127.0.0.1/v1/downloads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quarters }),
    }),
  );
  expect(r.status).toBe(202);
}

beforeEach(() => {
  store = memoryStore();
  migrateStore(store);
  raw = mkdtempSync(join(tmpdir(), "vigil-first-run-"));
  gate = Promise.resolve();
  open = () => {};
});
afterEach(async () => {
  open();
  for (const d of running.splice(0)) await d.stop();
  store.close();
  rmSync(raw, { recursive: true, force: true });
});

describe("an empty installation", () => {
  test("nothing running, no quarters, and the free space of the data volume", async () => {
    const s = await state(appOf(downloadsOn(store, () => 123_000_000_000)));
    expect(s).toEqual({ running: false, free_bytes: 123_000_000_000, quarters: [] });
  });

  test("free space unknown is null, never a made-up number", async () => {
    expect((await state(appOf(downloadsOn(store, () => null)))).free_bytes).toBeNull();
  });
});

describe("the free disk space (#250)", () => {
  test("is the space left on the volume of the raw directory", () => {
    const fs = statfsSync(raw);
    const free = freeDiskBytes(raw);
    expect(typeof free).toBe("number");
    // Other processes write to the disk meanwhile; a few hundred MB either way is the same volume.
    expect(Math.abs((free ?? 0) - Number(fs.bavail) * Number(fs.bsize))).toBeLessThan(500_000_000);
  });

  test("a raw directory not created yet is measured on the volume it will be on", () => {
    expect(freeDiskBytes(join(raw, "not", "yet", "there"))).toBe(freeDiskBytes(raw));
  });

  test("without an override the route measures the real volume", async () => {
    const free = (await state(appOf(downloadsOn(store)))).free_bytes;
    expect(free === null || free > 0).toBe(true);
  });
});

describe("while a download runs and after it ends (#251)", () => {
  test("running, then every chosen quarter with its outcome", async () => {
    const app = appOf(downloadsOn(store, () => 1));
    gate = new Promise((r) => {
      open = r;
    });
    await start(app, ["2026-2", "2026-1", "2025-4"]);
    const during = await state(app);
    expect(during.running).toBe(true);
    expect(during.quarters.map((q) => q.quarter).sort()).toEqual(["2025-4", "2026-1", "2026-2"]);
    expect(during.quarters.every((q) => q.status === "pending" || q.status === "running")).toBe(true);

    open();
    await running[0]?.idle();
    const after = await state(app);
    expect(after.running).toBe(false);
    const of = (q: string) => after.quarters.find((x) => x.quarter === q);
    // A quarter KAP does not serve fails with its reason; the others still finish.
    expect(of("2025-4")?.status).toBe("failed");
    expect(of("2025-4")?.files_stored).toBe(0);
    expect(of("2025-4")?.error?.length ?? 0).toBeGreaterThan(0);
    expect([of("2026-1")?.status, of("2026-1")?.files_stored, of("2026-1")?.error]).toEqual(["done", 2, null]);
    expect([of("2026-2")?.status, of("2026-2")?.files_stored, of("2026-2")?.files_failed]).toEqual(["done", 3, 0]);
  });

  test("a reload, or a restart of the server, finds the same state in the store", async () => {
    const first = downloadsOn(store, () => 1);
    await start(appOf(first), ["2026-1", "2025-4"]);
    await first.idle();
    const before = await state(appOf(first));
    // A new Downloads on the same store stands for a new server process; the browser only asks again.
    const after = await state(appOf(downloadsOn(store, () => 1)));
    expect(after).toEqual(before);
    expect(after.quarters).toHaveLength(2);
  });
});
