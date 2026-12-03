/**
 * `POST /v1/downloads` and `GET /v1/downloads/events` (#227). KAP is fake and the zips synthetic, as in the #206 tests:
 * 2026/1 has 2 files, 2026/2 has 3, and 2025/4 is missing (KAP answers 500). The issue's "done when": a test client
 * receives progress until done; and a reconnect resumes the stream.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DownloadEvent, DownloadStarted, ErrorResponse } from "@vigil/api-types";
import type { Hono } from "hono";
import { createApp } from "../src/api/app.ts";
import { Downloads, downloadRoutes } from "../src/api/downloads.ts";
import { KapClient } from "../src/kap.ts";
import { quarterDownloads } from "../src/quarter-downloads.ts";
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
let downloads: Downloads;
let app: Hono;
let finished: number;
let gate: Promise<void>;
let open: () => void;

beforeEach(() => {
  store = memoryStore();
  migrateStore(store);
  raw = mkdtempSync(join(tmpdir(), "vigil-downloads-"));
  finished = 0;
  // KAP answers only once the gate is open, so a test can act while a download runs.
  gate = Promise.resolve();
  open = () => {};
  const kap = new KapClient({
    transport: async (u) => {
      await gate;
      const make = ZIPS[u.split("/").slice(-2).join("/")];
      return make ? new Response(new Uint8Array(make())) : new Response('{"success":false}', { status: 500 });
    },
    sleep: async () => {},
  });
  downloads = new Downloads(store, {
    kap,
    rawDir: raw,
    retries: 1,
    sleep: async () => {},
    now: () => new Date("2026-11-01T08:00:00Z"),
    onFinished: () => {
      finished += 1;
    },
  });
  app = createApp({ routes: [downloadRoutes(downloads)] });
});
afterEach(async () => {
  await downloads.stop();
  store.close();
  rmSync(raw, { recursive: true, force: true });
});

const hold = () => {
  gate = new Promise((r) => {
    open = r;
  });
};

async function post(body: unknown): Promise<{ status: number; body: DownloadStarted & Partial<ErrorResponse> }> {
  const r = await app.fetch(
    new Request("http://127.0.0.1/v1/downloads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: r.status, body: (await r.json()) as DownloadStarted & Partial<ErrorResponse> };
}

interface Received {
  id: string;
  event: string;
  data: DownloadEvent;
}

/** Read the event stream until `until` holds for the events so far, then close it. */
async function listen(until: (events: Received[]) => boolean, headers: Record<string, string> = {}, query = "") {
  const r = await app.fetch(new Request(`http://127.0.0.1/v1/downloads/events${query}`, { headers }));
  expect([r.status, r.headers.get("content-type")?.startsWith("text/event-stream")]).toEqual([200, true]);
  const reader = (r.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const events: Received[] = [];
  let text = "";
  while (!until(events)) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    let end = text.indexOf("\n\n");
    while (end >= 0) {
      const block = text.slice(0, end);
      text = text.slice(end + 2);
      const field = (name: string) =>
        block
          .split("\n")
          .find((l) => l.startsWith(`${name}: `))
          ?.slice(name.length + 2) ?? "";
      // A block of comment lines only (": vigil") is not an event; EventSource skips it too.
      if (block.split("\n").some((l) => l.startsWith("data: "))) {
        events.push({ id: field("id"), event: field("event"), data: JSON.parse(field("data")) as DownloadEvent });
      }
      end = text.indexOf("\n\n");
    }
  }
  await reader.cancel();
  return events;
}

const doneCount = (n: number) => (events: Received[]) => events.filter((e) => e.event === "done").length >= n;

describe("a download followed to the end", () => {
  test("progress for each quarter, then done with the files stored", async () => {
    const started = await post({ quarters: ["2026-2", "2026-1"] });
    expect([started.status, started.body]).toEqual([202, { added: ["2026-2", "2026-1"], running: true }]);

    const events = await listen(doneCount(2));
    // Oldest quarter first (#206).
    const of = (q: string) => events.filter((e) => e.data.quarter === q).map((e) => e.data);
    expect(of("2026-1")).toEqual([
      { type: "progress", quarter: "2026-1", done: 0, total: 0 },
      { type: "progress", quarter: "2026-1", done: 1, total: 2 },
      { type: "progress", quarter: "2026-1", done: 2, total: 2 },
      { type: "done", quarter: "2026-1", stored: 2, failed: 0 },
    ]);
    expect(of("2026-2").at(-1)).toEqual({ type: "done", quarter: "2026-2", stored: 3, failed: 0 });
    expect(events.indexOf(events.find((e) => e.data.quarter === "2026-2") as Received)).toBeGreaterThan(3);
    // Ids count up; the SSE event name is the event's type.
    expect(events.map((e) => Number(e.id))).toEqual(events.map((_, i) => i + 1));
    expect(events.every((e) => e.event === e.data.type)).toBe(true);

    await downloads.idle();
    expect(quarterDownloads(store).map((q) => [q.year, q.quarter, q.status])).toEqual([
      [2026, 1, "done"],
      [2026, 2, "done"],
    ]);
    expect(finished).toBe(1);
  });

  test("a quarter KAP does not serve: an error, then done with nothing stored", async () => {
    await post({ quarters: ["2025-4"] });
    const events = await listen(doneCount(1));
    const [error, done] = events.slice(-2).map((e) => e.data);
    expect(error?.type === "error" && [error.quarter, error.file, error.message.length > 0]).toEqual([
      "2025-4",
      null,
      true,
    ]);
    expect(done).toEqual({ type: "done", quarter: "2025-4", stored: 0, failed: 0 });
  });
});

describe("an idle stream (#435)", () => {
  test("starts with a comment at once, so a client sees the response before any download moves", async () => {
    const r = await app.fetch(new Request("http://127.0.0.1/v1/downloads/events"));
    const reader = (r.body as ReadableStream<Uint8Array>).getReader();
    const first = await Promise.race([reader.read(), Bun.sleep(1_000).then(() => null)]);
    expect(first === null ? null : new TextDecoder().decode(first.value)).toBe(": vigil\n\n");
    await reader.cancel();
  });
});

describe("reconnecting", () => {
  test("Last-Event-ID gives the events after it, then the live ones", async () => {
    await post({ quarters: ["2026-1"] });
    const all = await listen(doneCount(1));
    const resumed = await listen((e) => e.length >= all.length - 2, { "Last-Event-ID": "2" });
    expect(resumed).toEqual(all.slice(2));
    expect(await listen((e) => e.length >= all.length - 3, {}, "?after=3")).toEqual(all.slice(3));
  });

  test("a client connected before the download starts gets it live", async () => {
    const live = listen(doneCount(1));
    await Bun.sleep(10);
    await post({ quarters: ["2026-1"] });
    expect((await live).at(-1)?.data).toEqual({ type: "done", quarter: "2026-1", stored: 2, failed: 0 });
  });
});

describe("starting while a download runs", () => {
  test("the new quarter is downloaded right after, in a second run", async () => {
    hold();
    expect((await post({ quarters: ["2026-1"] })).body).toEqual({ added: ["2026-1"], running: true });
    expect((await post({ quarters: ["2026-2", "2026-1"] })).body).toEqual({ added: ["2026-2"], running: true });
    open();
    await downloads.idle();
    expect(quarterDownloads(store).map((q) => q.status)).toEqual(["done", "done"]);
    expect(finished).toBe(2);
  });

  test("stop ends the run after the quarter in progress", async () => {
    hold();
    await post({ quarters: ["2026-1", "2026-2"] });
    const stopping = downloads.stop();
    open();
    await stopping;
    expect(quarterDownloads(store).map((q) => q.status)).toEqual(["done", "pending"]);
  });
});

describe("invalid requests", () => {
  test.each([
    ["no quarters", {}],
    ["an empty list", { quarters: [] }],
    ["not a quarter", { quarters: ["2026"] }],
    ["quarter 5", { quarters: ["2026-5"] }],
    ["before KAP's bulk files", { quarters: ["2008-4"] }],
    ["not JSON", "quarters=2026-1"],
  ])("%s -> 400 invalid_request, nothing chosen", async (_name, body) => {
    const r = await post(body);
    expect([r.status, r.body.error?.code as string]).toEqual([400, "invalid_request"]);
    expect(quarterDownloads(store)).toEqual([]);
  });
});
