/**
 * Quarter disk usage and removal (#191, #252):
 * - Measures stored bytes per quarter from Zova (`raw_files`, `raw_attachments`) plus extracted raw files on disk.
 * - Removes a quarter completely: deletes its Zova metadata rows, unreferenced Zova objects, extracted raw files,
 *   DuckDB rows across reports/facts/checks/metrics/findings, and updates `vigil.settings.json` when provided.
 */
import { existsSync, readdirSync, rmSync, statfsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { QuarterRemoved, QuarterStorage, StorageSummary } from "@vigil/api-types";
import { type Database, rows } from "./db.ts";
import type { Quarter } from "./quarter-downloads.ts";
import { computeAndStoreFindings, prepareFindingsConfig } from "./report-findings.ts";
import { computeAndStore } from "./report-metrics.ts";
import { readSettings, writeSettings } from "./settings.ts";
import type { Store } from "./zova.ts";

const quarterKey = (year: number, quarter: number) => `${year}-${quarter}`;

/** True when `q` is queued (`pending`) or currently downloading (`running`) in Zova's `quarter_downloads`. */
export function isQuarterDownloadActive(store: Store, q: Quarter): boolean {
  return (
    store.query(
      "SELECT 1 FROM quarter_downloads WHERE year = ?1 AND quarter = ?2 AND status IN ('pending', 'running') LIMIT 1",
      [q.year, q.quarter],
    ).length > 0
  );
}

/** Available disk space in bytes at `dir` (walking up until an existing folder is found), or `null` if unavailable. */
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

/** Recursively sum file sizes in `dir` (returns 0 if missing). */
function dirSizeBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

/** Disk usage of extracted files and bulk zip for one quarter in `rawDir`. */
function rawDirQuarterBytes(rawDir: string | undefined, year: number, quarter: number): number {
  if (!rawDir) return 0;
  const folder = join(rawDir, `${year}_${quarter}`);
  const zip = join(rawDir, `${year}_${quarter}.zip`);
  let total = dirSizeBytes(folder);
  if (existsSync(zip)) total += statSync(zip).size;
  return total;
}

export interface StorageOptions {
  rawDir?: string;
  freeBytes?: () => number | null;
}

/** Measure disk usage per stored quarter across Zova, DuckDB and optional extracted raw files (#252). */
export async function quarterDiskUsage(
  store: Store,
  db?: Database,
  options: StorageOptions = {},
): Promise<StorageSummary> {
  const byQuarter = new Map<string, { year: number; quarter: number; files: number; reports: number; bytes: number }>();

  const touch = (year: number, quarter: number) => {
    const key = quarterKey(year, quarter);
    let entry = byQuarter.get(key);
    if (!entry) {
      entry = { year, quarter, files: 0, reports: 0, bytes: 0 };
      byQuarter.set(key, entry);
    }
    return entry;
  };

  for (const r of store.query(
    "SELECT year, quarter, COUNT(*) AS files, COALESCE(SUM(size_bytes), 0) AS bytes FROM raw_files GROUP BY year, quarter",
  )) {
    const e = touch(Number(r.year), Number(r.quarter));
    e.files += Number(r.files);
    e.bytes += Number(r.bytes);
  }

  for (const r of store.query(
    "SELECT year, quarter, COALESCE(SUM(size_bytes), 0) AS bytes FROM raw_attachments GROUP BY year, quarter",
  )) {
    const e = touch(Number(r.year), Number(r.quarter));
    e.bytes += Number(r.bytes);
  }

  if (db) {
    for (const r of await rows(db, "SELECT year, quarter, COUNT(*) AS reports FROM reports GROUP BY year, quarter")) {
      const e = touch(Number(r.year), Number(r.quarter));
      e.reports += Number(r.reports);
    }
  }

  const quarters: QuarterStorage[] = [...byQuarter.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([quarter, e]) => ({
      quarter,
      files: e.files,
      reports: e.reports,
      size_bytes: e.bytes + rawDirQuarterBytes(options.rawDir, e.year, e.quarter),
    }));

  const total_bytes = quarters.reduce((sum, q) => sum + q.size_bytes, 0);
  const free_bytes = options.freeBytes ? options.freeBytes() : freeDiskBytes(options.rawDir ?? "data");

  return { total_bytes, free_bytes, quarters };
}

export interface RemoveQuarterOptions {
  rawDir?: string;
  settingsPath?: string;
}

/**
 * Remove one quarter from Zova and DuckDB (#191):
 * - Deletes `raw_files`, `raw_attachments`, `quarter_downloads`, orphaned `events`, and unreferenced Zova objects.
 * - Deletes all derived DuckDB rows for the quarter's disclosures (`finding_inputs`, `finding_steps`, `findings`,
 *   `metric_inputs`, `metrics`, `check_results`, `facts`, `reports`).
 * - Removes extracted files in `rawDir` (if present) and updates `settings.quarters` (if `settingsPath` exists).
 */
export async function removeQuarter(
  store: Store,
  db: Database,
  q: Quarter,
  options: RemoveQuarterOptions = {},
): Promise<QuarterRemoved> {
  const label = quarterKey(q.year, q.quarter);

  // 1. Delete from Zova archive and free unreferenced objects.
  const zovaResult = store.transaction((s) => {
    const rawRows = s.query("SELECT object_id, size_bytes FROM raw_files WHERE year = ?1 AND quarter = ?2", [
      q.year,
      q.quarter,
    ]);
    const attRows = s.query("SELECT object_id, size_bytes FROM raw_attachments WHERE year = ?1 AND quarter = ?2", [
      q.year,
      q.quarter,
    ]);

    const candidateSizes = new Map<string, number>();
    for (const r of [...rawRows, ...attRows]) {
      const id = String(r.object_id);
      if (!candidateSizes.has(id)) candidateSizes.set(id, Number(r.size_bytes));
    }

    s.run("DELETE FROM raw_files WHERE year = ?1 AND quarter = ?2", [q.year, q.quarter]);
    s.run("DELETE FROM raw_attachments WHERE year = ?1 AND quarter = ?2", [q.year, q.quarter]);
    s.run("DELETE FROM quarter_downloads WHERE year = ?1 AND quarter = ?2", [q.year, q.quarter]);

    let freedBytes = 0;
    for (const [objectId, recordedSize] of candidateSizes.entries()) {
      const stillInFiles = s.query("SELECT 1 FROM raw_files WHERE object_id = ?1 LIMIT 1", [objectId]).length > 0;
      const stillInAtts = s.query("SELECT 1 FROM raw_attachments WHERE object_id = ?1 LIMIT 1", [objectId]).length > 0;
      const stillInSectors =
        s.query("SELECT 1 FROM sector_classifications WHERE page_object_id = ?1 LIMIT 1", [objectId]).length > 0;

      if (!stillInFiles) {
        s.run("DELETE FROM events WHERE subject = ?1", [objectId]);
      }
      if (!stillInFiles && !stillInAtts && !stillInSectors && s.hasObject(objectId)) {
        const size = Number(s.objectSize(objectId));
        s.deleteObject(objectId);
        freedBytes += size > 0 ? size : recordedSize;
      }
    }

    return { removedFiles: rawRows.length + attRows.length, freedBytes };
  });

  // 2. Find cross-quarter dependents before deleting the quarter's disclosures from DuckDB.
  const reportRows = await rows(
    db,
    `SELECT disclosure_id, company_code, consolidation_type FROM reports WHERE year = ${q.year} AND quarter = ${q.quarter}`,
  );
  const disclosureIds = reportRows.map((r) => BigInt(r.disclosure_id as bigint | number));
  const affectedMetricIds = new Set<number>();
  const affectedFindingIds = new Set<number>();

  if (disclosureIds.length > 0) {
    const idList = disclosureIds.map((id) => id.toString()).join(", ");
    const docIdList = disclosureIds.map((id) => `'${id.toString()}'`).join(", ");

    // Remaining reports whose metric_inputs referenced any removed disclosure.
    for (const r of await rows(
      db,
      `SELECT DISTINCT disclosure_id FROM metric_inputs
       WHERE source_disclosure_id IN (${idList}) AND disclosure_id NOT IN (${idList})`,
    )) {
      affectedMetricIds.add(Number(r.disclosure_id));
    }

    // Removing a year-end (Q4) report also affects the next year's Q1-Q3 TTM metrics for those companies.
    if (q.quarter === 4) {
      const companies = [...new Set(reportRows.map((r) => String(r.company_code)))];
      for (const company of companies) {
        const quoted = company.replaceAll("'", "''");
        for (const r of await rows(
          db,
          `SELECT disclosure_id FROM reports
           WHERE company_code = '${quoted}' AND year = ${q.year + 1} AND quarter < 4
             AND disclosure_id NOT IN (${idList})`,
        )) {
          affectedMetricIds.add(Number(r.disclosure_id));
        }
      }
    }

    // Remaining reports whose finding_inputs referenced a removed disclosure or period.
    for (const r of await rows(
      db,
      `SELECT DISTINCT disclosure_id FROM finding_inputs
       WHERE (document_id IN (${docIdList}) OR (report_year = ${q.year} AND report_quarter = ${q.quarter}))
         AND disclosure_id NOT IN (${idList})`,
    )) {
      affectedFindingIds.add(Number(r.disclosure_id));
    }

    await db.con.run("BEGIN TRANSACTION");
    try {
      await db.con.run(`DELETE FROM finding_inputs WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM finding_steps WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM findings WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM metric_inputs WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM metrics WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM check_results WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM facts WHERE disclosure_id IN (${idList})`);
      await db.con.run(`DELETE FROM reports WHERE disclosure_id IN (${idList})`);

      // Clear stale findings of affected reports across all config versions before recomputing,
      // so no older config version retains a finding_inputs row pointing at the removed quarter.
      if (affectedFindingIds.size > 0) {
        const affectedList = [...affectedFindingIds].join(", ");
        await db.con.run(`DELETE FROM finding_inputs WHERE disclosure_id IN (${affectedList})`);
        await db.con.run(`DELETE FROM finding_steps WHERE disclosure_id IN (${affectedList})`);
        await db.con.run(`DELETE FROM findings WHERE disclosure_id IN (${affectedList})`);
      }
      await db.con.run("COMMIT");
    } catch (e) {
      await db.con.run("ROLLBACK");
      throw e;
    }

    // Recompute affected reports' metrics and findings from the remaining database so cross-quarter
    // values become not_computable (missing_input) instead of keeping dangling sources.
    for (const id of affectedMetricIds) {
      await computeAndStore(db, id);
    }
    if (affectedFindingIds.size > 0) {
      const config = await prepareFindingsConfig(db);
      for (const id of affectedFindingIds) {
        await computeAndStoreFindings(db, id, { config, storeConfig: false });
      }
    }
  }

  // 3. Remove extracted raw files / zip on disk if present.
  let rawFreed = 0;
  if (options.rawDir) {
    rawFreed = rawDirQuarterBytes(options.rawDir, q.year, q.quarter);
    rmSync(join(options.rawDir, `${q.year}_${q.quarter}`), { recursive: true, force: true });
    rmSync(join(options.rawDir, `${q.year}_${q.quarter}.zip`), { force: true });
  }

  // 4. Keep vigil.settings.json quarters list in sync when the settings file exists.
  if (options.settingsPath && existsSync(options.settingsPath)) {
    const current = readSettings(options.settingsPath);
    if (current.quarters.includes(label)) {
      writeSettings(options.settingsPath, {
        ...current,
        quarters: current.quarters.filter((item) => item !== label),
      });
    }
  }

  return {
    quarter: label,
    removed_files: zovaResult.removedFiles,
    removed_reports: disclosureIds.length,
    freed_bytes: zovaResult.freedBytes + rawFreed,
  };
}
