/**
 * Storage, quarter removal (#191, #252), and database rebuild (#162, #173) API routes:
 * - `GET /v1/storage`: disk usage per stored quarter and free disk space on the data volume.
 * - `DELETE /v1/quarters/:quarter`: remove a quarter from Zova and DuckDB and report freed bytes.
 * - `POST /v1/rebuild`: rebuild derived DuckDB tables from the Zova archive without restarting the server.
 */
import type { RebuildResult } from "@vigil/api-types";
import type { Database } from "../db.ts";
import { isQuarterDownloadActive, quarterDiskUsage, removeQuarter } from "../quarter-storage.ts";
import { rebuildInPlace } from "../rebuild.ts";
import type { Store } from "../zova.ts";
import { ApiError, type Routes } from "./app.ts";
import type { Downloads } from "./downloads.ts";
import { parseQuarterParam } from "./validation.ts";

export interface StorageRoutesOptions {
  store: Store;
  db: Database;
  rawDir?: string;
  settingsPath?: string;
  freeBytes?: () => number | null;
  /** Active download manager, used to reject quarter removal with 409 conflict while downloading or queued. */
  downloads?: Downloads;
  /** Serialize DuckDB writes through the server's write queue when available. */
  enqueue?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  /** Replaceable in tests. */
  rebuild?: () => Promise<RebuildResult>;
}

export function storageRoutes(options: StorageRoutesOptions): Routes {
  const runWrite = <T>(name: string, fn: () => Promise<T>): Promise<T> =>
    options.enqueue ? options.enqueue(name, fn) : fn();

  return (v1) => {
    v1.get("/storage", async (c) => {
      const summary = await quarterDiskUsage(options.store, options.db, {
        rawDir: options.rawDir,
        freeBytes: options.freeBytes,
      });
      return c.json(summary, 200);
    });

    v1.delete("/quarters/:quarter", async (c) => {
      const q = parseQuarterParam(c.req.param("quarter"), "quarter");
      const label = `${q.year}-${q.quarter}`;
      const assertNotDownloading = () => {
        const active = options.downloads
          ? options.downloads.isQuarterActive(q)
          : isQuarterDownloadActive(options.store, q);
        if (active) {
          throw new ApiError(
            "conflict",
            `${label} dönemi şu an indiriliyor veya sırada bekliyor; indirme tamamlanmadan kaldırılamaz.`,
            { quarter: label },
          );
        }
      };
      assertNotDownloading();
      const removed = await runWrite(`remove quarter ${label}`, () => {
        assertNotDownloading();
        return removeQuarter(options.store, options.db, q, {
          rawDir: options.rawDir,
          settingsPath: options.settingsPath,
        });
      });
      return c.json(removed, 200);
    });

    v1.post("/rebuild", async (c) => {
      const result = await runWrite("rebuild database", async () => {
        if (options.rebuild) return options.rebuild();
        const summary = await rebuildInPlace(options.store, options.db);
        return {
          disclosures: summary.disclosures,
          loaded: summary.loaded,
          failed: summary.failed.length,
          findings: summary.findings,
        } satisfies RebuildResult;
      });
      return c.json(result, 200);
    });
  };
}
