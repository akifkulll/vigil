/**
 * `POST /v1/downloads` and `GET /v1/downloads/events` (#227): start the download of chosen quarters (#206) and follow
 * it as server-sent events, for the first-run screen (#251).
 *
 * One download runs at a time. Quarters asked for while it runs are added to the chosen quarters and downloaded right
 * after it. Every event has an id, and the last ones are kept in memory, so a client that reconnects with
 * `Last-Event-ID` (the browser's `EventSource` does this by itself) gets what it missed, then the live events. The
 * download itself survives a restart through `quarter_downloads` (#206); the events of a previous process do not.
 */
import { existsSync, statfsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DownloadEvent, DownloadRequest, DownloadStarted, DownloadState } from "@vigil/api-types";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import {
  chooseQuarters,
  type Progress,
  type Quarter,
  type QuarterDownload,
  quarterDownloads,
  type RunOptions,
  runQuarterDownloads,
} from "../quarter-downloads.ts";
import type { Store } from "../zova.ts";
import type { Routes } from "./app.ts";
import { invalidRequest, parseQuarterParam } from "./validation.ts";

/** How many events are kept for clients that reconnect. */
export const EVENT_BUFFER = 1_000;

/** Available disk space in bytes at `dir` (walking up until an existing directory is found), or `null` if unavailable. */
export function freeDiskBytes(dir: string): number | null {
  let current = resolve(dir);
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  try {
    const stats = statfsSync(current);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export interface DownloadsOptions extends Omit<RunOptions, "onProgress" | "signal"> {
  /** Called after each run with every chosen quarter; the server runs the processor on the new files. */
  onFinished?: (quarters: QuarterDownload[]) => void;
  /** An error of the store itself, which ends the run (#206). */
  onError?: (error: unknown) => void;
  /** Available disk bytes on the data volume; defaults to `statfsSync(rawDir)`. Replaceable in tests. */
  freeBytes?: () => number | null;
}

export interface NumberedEvent {
  id: number;
  event: DownloadEvent;
}

const label = (q: Quarter) => `${q.year}-${q.quarter}`;

export class Downloads {
  private readonly events: NumberedEvent[] = [];
  private nextId = 1;
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private readonly abort = new AbortController();
  private current = "";

  constructor(
    private readonly store: Store,
    private readonly options: DownloadsOptions = {},
  ) {}

  /** Choose quarters and start (or extend) the download. Returns the quarters that were new. */
  start(quarters: readonly Quarter[]): Quarter[] {
    const added = chooseQuarters(this.store, quarters, this.options.now?.());
    if (!this.abort.signal.aborted) this.run();
    return added;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  /** True while `q` is queued (`pending`) or actively downloading (`running`) (#191, #252). */
  isQuarterActive(q: Quarter): boolean {
    return quarterDownloads(this.store).some(
      (row) =>
        row.year === q.year && row.quarter === q.quarter && (row.status === "pending" || row.status === "running"),
    );
  }

  /** Current persisted status per chosen quarter plus available disk space on the data volume (#250, #251). */
  state(): DownloadState {
    const free_bytes = this.options.freeBytes ? this.options.freeBytes() : freeDiskBytes(this.options.rawDir ?? "data");
    return {
      running: this.busy,
      free_bytes,
      quarters: quarterDownloads(this.store).map((q) => ({
        quarter: label(q),
        status: q.status,
        files_stored: q.files_stored,
        files_failed: q.files_failed + q.files_lost,
        error: q.error,
      })),
    };
  }

  /** Resolves when no download is running. */
  async idle(): Promise<void> {
    while (this.running !== null) await this.running;
  }

  /** Stop after the quarter in progress (#206 starts it again on the next run). */
  async stop(): Promise<void> {
    this.abort.abort();
    await this.idle();
  }

  /** The kept events after `id`, oldest first. */
  after(id: number): NumberedEvent[] {
    return this.events.filter((e) => e.id > id);
  }

  /** Call `fn` on every new event; returns the function that stops it. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private push(event: DownloadEvent): void {
    this.events.push({ id: this.nextId++, event });
    if (this.events.length > EVENT_BUFFER) this.events.splice(0, this.events.length - EVENT_BUFFER);
    for (const fn of this.listeners) fn();
  }

  private onProgress(p: Progress): void {
    const quarter = label(p);
    this.current = quarter;
    if (p.phase === "downloading" || p.phase === "storing") {
      this.push({ type: "progress", quarter, done: p.files_done, total: p.files_total });
      return;
    }
    // The quarter's row is written before its last progress report.
    const row = quarterDownloads(this.store).find((q) => q.year === p.year && q.quarter === p.quarter);
    if (row?.error) this.push({ type: "error", quarter, file: null, message: row.error });
    this.push({
      type: "done",
      quarter,
      stored: row?.files_stored ?? 0,
      failed: (row?.files_failed ?? 0) + (row?.files_lost ?? 0),
    });
  }

  private run(): void {
    if (this.running !== null) {
      this.again = true;
      return;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          const result = await runQuarterDownloads(this.store, {
            ...this.options,
            signal: this.abort.signal,
            onProgress: (p) => this.onProgress(p),
          });
          this.options.onFinished?.(result);
        } while (this.again && !this.abort.signal.aborted);
      } catch (e) {
        this.push({
          type: "error",
          quarter: this.current,
          file: null,
          message: e instanceof Error ? e.message : String(e),
        });
        this.options.onError?.(e);
      } finally {
        this.running = null;
      }
    })();
  }
}

/** `YYYY-Q` strings into quarters; `invalid_request` for anything else. */
function parseRequest(body: unknown): Quarter[] {
  const quarters = (body as Partial<DownloadRequest> | null)?.quarters;
  if (!Array.isArray(quarters) || quarters.length === 0) {
    invalidRequest("quarters", 'quarters, en az bir dönem içeren bir liste olmalı (ör. ["2026-2"]).');
  }
  return quarters.map((q) => {
    const { year, quarter } = parseQuarterParam(typeof q === "string" ? q : String(q), "quarters");
    if (year < 2009) invalidRequest("quarters", `KAP'ta ${q} için toplu dosya yok; ilk dönem 2009-1.`);
    return { year, quarter };
  });
}

/** The id the client last saw: `Last-Event-ID` on a reconnect, or `?after=`. */
function lastSeen(c: Context): number {
  const raw = c.req.header("Last-Event-ID") ?? c.req.query("after") ?? "0";
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

export function downloadRoutes(downloads: Downloads): Routes {
  return (v1) => {
    v1.get("/downloads", (c) => c.json(downloads.state(), 200));

    v1.post("/downloads", async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        invalidRequest("body", "İstek gövdesi JSON olmalı.");
      }
      const added = downloads.start(parseRequest(body));
      const started: DownloadStarted = { added: added.map(label), running: downloads.busy };
      return c.json(started, 202);
    });

    v1.get("/downloads/events", (c) =>
      streamSSE(c, async (stream) => {
        let seen = lastSeen(c);
        let wake: (() => void) | null = null;
        const unsubscribe = downloads.subscribe(() => wake?.());
        let open = true;
        stream.onAbort(() => {
          open = false;
          wake?.();
        });
        try {
          // A comment line, ignored by EventSource, so the response starts now (#435): until its first byte, a client
          // (fetch in Node or Bun, the web app's proxy) does not see the response at all, and nothing else is written
          // until a download moves.
          await stream.write(": vigil\n\n");
          while (open) {
            for (const e of downloads.after(seen)) {
              await stream.writeSSE({ id: String(e.id), event: e.event.type, data: JSON.stringify(e.event) });
              seen = e.id;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
              // An event pushed between the loop above and here is not missed.
              if (downloads.after(seen).length > 0 || !open) resolve();
            });
            wake = null;
          }
        } finally {
          unsubscribe();
        }
      }),
    );
  };
}
