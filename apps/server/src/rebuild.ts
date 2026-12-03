/**
 * Rebuild DuckDB from the Zova archive (#162, decision 0009): DuckDB is derived, so after a parser or check change it
 * is built again from the stored raw files, without asking KAP.
 *
 * Every disclosure in Zova is parsed and checked from its latest stored version (as the processor does, #207) and
 * loaded with its check results (#208) into a new file next to the database (`<db>.rebuild`). The CPI series is
 * loaded from the file that ships with Vigil. Only when everything is loaded is the new file moved over the old one;
 * until then the old database is untouched, and a failed rebuild leaves it as it was.
 *
 * Company metadata (#189) comes from KAP's disclosure list and sector pages, not from the raw files, so it is copied
 * from the old database when there is one, before the findings are computed (they need each company's KAP sector,
 * decision 0017); the server refreshes it (#399). Metrics (#209) and findings (#210) are computed again for every
 * loaded report once all are loaded, so the TTM metrics find their previous year-end report
 * and reports that fail a blocking check produce no findings.
 */
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VigilConfig } from "@vigil/core";
import { CPI_FILE, loadCpiSeries, readCpiFile } from "./cpi.ts";
import { close, connect, type Database, loadFiling, rows } from "./db.ts";
import { checkStoredFile, checkSummary, latestFile } from "./processor.ts";
import { computeAndStoreFindings, prepareFindingsConfig } from "./report-findings.ts";
import { computeAndStore } from "./report-metrics.ts";
import type { Store } from "./zova.ts";

/** The new database is written here, then moved over `dbPath`. */
export const rebuildPath = (dbPath: string) => `${dbPath}.rebuild`;

export interface RebuildSummary {
  /** Disclosures in the archive. */
  disclosures: number;
  loaded: number;
  /** Disclosures whose latest file cannot be parsed or checked: not in the new database. */
  failed: { disclosure_id: number; file_name: string; reason: string }[];
  facts: number;
  /** Loaded reports with a blocking check failure, known filing errors included (no findings). */
  blocked: number;
  /** Totals of the checks, as `bun run quality` counts them. */
  checks: ReturnType<typeof checkSummary>;
  cpi_months: number;
  /** Reports whose metrics were computed. */
  metric_reports: number;
  /** Findings stored across all loaded reports that passed blocking checks (#210). */
  findings: number;
  /** Companies whose metadata came from the old database. */
  companies_copied: number;
}

const METADATA = [
  "mkk_member_oid",
  "stock_codes",
  "title",
  "template_family",
  "main_sector_no",
  "main_sector_name",
  "sector_no",
  "sector_name",
  "sectors_read_at",
  "search_key",
];

function removeFile(path: string): void {
  for (const p of [path, `${path}.wal`]) rmSync(p, { force: true });
}

/** Copy company metadata from the old database into the new one; returns how many companies got it. */
async function copyCompanies(db: Database, oldPath: string): Promise<number> {
  const quoted = oldPath.replaceAll("'", "''");
  await db.con.run(`ATTACH '${quoted}' AS old (READ_ONLY)`);
  try {
    await db.con.run(
      `UPDATE companies AS n SET ${METADATA.map((c) => `${c} = o.${c}`).join(", ")}
       FROM old.companies AS o WHERE n.company_code = o.company_code AND o.mkk_member_oid IS NOT NULL`,
    );
    const [r] = await rows(db, "SELECT count(*) AS n FROM companies WHERE mkk_member_oid IS NOT NULL");
    return Number(r?.n);
  } finally {
    await db.con.run("DETACH old");
  }
}

/**
 * Build a new database at `dbPath` from every disclosure in `store`. `onProgress` is called after each disclosure.
 * Throws if the store or the new database fails; the old database is then unchanged and the partial file removed.
 */
export async function rebuildDatabase(
  store: Store,
  dbPath: string,
  options: { onProgress?: (done: number, total: number) => void; cpiFile?: string; config?: VigilConfig } = {},
): Promise<RebuildSummary> {
  const tmp = rebuildPath(dbPath);
  removeFile(tmp); // left over from a rebuild that stopped
  const ids = store
    .query("SELECT DISTINCT disclosure_id FROM raw_files ORDER BY disclosure_id")
    .map((r) => Number(r.disclosure_id));
  const out: RebuildSummary = {
    disclosures: ids.length,
    loaded: 0,
    failed: [],
    facts: 0,
    blocked: 0,
    checks: { passed: 0, failed: 0, not_checked: 0, informational_differences: 0, known_errors: 0 },
    cpi_months: 0,
    metric_reports: 0,
    findings: 0,
    companies_copied: 0,
  };
  const db = await connect(tmp);
  try {
    const config = await prepareFindingsConfig(db, { config: options.config });
    const cpi = readCpiFile(options.cpiFile ?? CPI_FILE);
    out.cpi_months = await loadCpiSeries(db, cpi);
    for (const [i, id] of ids.entries()) {
      const file = latestFile(store, id);
      if (file === null) continue;
      const report = checkStoredFile(store, file);
      if (report.status === "checked") {
        await loadFiling(db, report.filing, { checks: report.checks });
        out.loaded += 1;
        out.facts += report.filing.facts.length;
        if (report.blocking.length > 0) out.blocked += 1;
        const c = checkSummary(report.checks);
        for (const k of Object.keys(c) as (keyof typeof c)[]) out.checks[k] += c[k];
      } else {
        out.failed.push({ disclosure_id: id, file_name: file.file_name, reason: report.reason });
      }
      options.onProgress?.(i + 1, ids.length);
    }
    // Before the findings: S1 and S2 need each company's KAP sector (decision 0017).
    if (existsSync(dbPath)) out.companies_copied = await copyCompanies(db, dbPath);
    for (const r of await rows(db, "SELECT disclosure_id FROM reports ORDER BY disclosure_id")) {
      const disclosureId = Number(r.disclosure_id);
      if (await computeAndStore(db, disclosureId, { cpi })) out.metric_reports += 1;
      const f = await computeAndStoreFindings(db, disclosureId, { config, storeConfig: false });
      if (f !== null) out.findings += f.added + f.kept;
    }
    await db.con.run("CHECKPOINT");
  } catch (e) {
    close(db);
    removeFile(tmp);
    throw e;
  }
  close(db);
  // The swap: the old file's write-ahead log belongs to the old file and must not be replayed into the new one.
  rmSync(`${dbPath}.wal`, { force: true });
  renameSync(tmp, dbPath);
  return out;
}

const REBUILT_TABLES = [
  "finding_inputs",
  "finding_steps",
  "findings",
  "metric_inputs",
  "metrics",
  "check_results",
  "facts",
  "reports",
  "cpi_monthly",
  "config_versions",
  "companies",
] as const;

/** Copy company metadata rows from an open DuckDB connection into `target`; returns how many companies got metadata. */
async function copyCompaniesFromLive(live: Database, target: Database): Promise<number> {
  const existing = await rows(
    live,
    `SELECT company_code, ${METADATA.join(", ")} FROM companies WHERE mkk_member_oid IS NOT NULL`,
  );
  let copied = 0;
  for (const row of existing) {
    const code = String(row.company_code);
    const [present] = await rows(target, "SELECT 1 AS ok FROM companies WHERE company_code = $1", [code]);
    if (!present) continue;
    const stockCodes = Array.isArray(row.stock_codes)
      ? `[${row.stock_codes.map((s) => `'${String(s).replaceAll("'", "''")}'`).join(", ")}]`
      : "NULL";
    const sqlStr = (v: unknown) => (v === null || v === undefined ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);
    const readAt =
      row.sectors_read_at === null || row.sectors_read_at === undefined
        ? "NULL"
        : `TIMESTAMP '${new Date(row.sectors_read_at as string | Date).toISOString().replace("T", " ").replace("Z", "")}'`;
    await target.con.run(
      `UPDATE companies SET
         mkk_member_oid = ${sqlStr(row.mkk_member_oid)},
         stock_codes = ${stockCodes},
         title = ${sqlStr(row.title)},
         template_family = ${sqlStr(row.template_family)},
         main_sector_no = ${sqlStr(row.main_sector_no)},
         main_sector_name = ${sqlStr(row.main_sector_name)},
         sector_no = ${sqlStr(row.sector_no)},
         sector_name = ${sqlStr(row.sector_name)},
         sectors_read_at = ${readAt},
         search_key = ${sqlStr(row.search_key)}
       WHERE company_code = ${sqlStr(code)}`,
    );
    copied += 1;
  }
  return copied;
}

/**
 * Rebuild derived tables inside an already-open DuckDB connection without restarting the server (#162, #173).
 * Builds into a separate temporary DuckDB file first, then attaches it and replaces every derived table inside
 * one short all-or-nothing transaction so the live database is never served empty and remains unchanged on failure.
 */
export async function rebuildInPlace(
  store: Store,
  db: Database,
  options: { onProgress?: (done: number, total: number) => void; cpiFile?: string; config?: VigilConfig } = {},
): Promise<RebuildSummary> {
  const tmpDir = mkdtempSync(join(tmpdir(), "vigil-rebuild-"));
  const tmpPath = join(tmpDir, "rebuilt.duckdb");
  const ids = store
    .query("SELECT DISTINCT disclosure_id FROM raw_files ORDER BY disclosure_id")
    .map((r) => Number(r.disclosure_id));

  const out: RebuildSummary = {
    disclosures: ids.length,
    loaded: 0,
    failed: [],
    facts: 0,
    blocked: 0,
    checks: { passed: 0, failed: 0, not_checked: 0, informational_differences: 0, known_errors: 0 },
    cpi_months: 0,
    metric_reports: 0,
    findings: 0,
    companies_copied: 0,
  };

  try {
    // 1. Build everything into a separate temporary DuckDB file; the live db is untouched if anything fails.
    const tmpDb = await connect(tmpPath);
    try {
      const config = await prepareFindingsConfig(tmpDb, { config: options.config });
      const cpi = readCpiFile(options.cpiFile ?? CPI_FILE);
      out.cpi_months = await loadCpiSeries(tmpDb, cpi);

      for (const [i, id] of ids.entries()) {
        const file = latestFile(store, id);
        if (file === null) continue;
        const report = checkStoredFile(store, file);
        if (report.status === "checked") {
          await loadFiling(tmpDb, report.filing, { checks: report.checks });
          out.loaded += 1;
          out.facts += report.filing.facts.length;
          if (report.blocking.length > 0) out.blocked += 1;
          const c = checkSummary(report.checks);
          for (const k of Object.keys(c) as (keyof typeof c)[]) out.checks[k] += c[k];
        } else {
          out.failed.push({ disclosure_id: id, file_name: file.file_name, reason: report.reason });
        }
        options.onProgress?.(i + 1, ids.length);
      }

      // Copy company metadata from the live database before computing findings (decision 0017).
      out.companies_copied = await copyCompaniesFromLive(db, tmpDb);

      for (const r of await rows(tmpDb, "SELECT disclosure_id FROM reports ORDER BY disclosure_id")) {
        const disclosureId = Number(r.disclosure_id);
        if (await computeAndStore(tmpDb, disclosureId, { cpi })) out.metric_reports += 1;
        const f = await computeAndStoreFindings(tmpDb, disclosureId, { config, storeConfig: false });
        if (f !== null) out.findings += f.added + f.kept;
      }
      await tmpDb.con.run("CHECKPOINT");
    } finally {
      close(tmpDb);
    }

    // 2. Atomic swap into the live database in one short transaction.
    const quoted = tmpPath.replaceAll("'", "''");
    await db.con.run(`ATTACH '${quoted}' AS rebuilt (READ_ONLY)`);
    try {
      await db.con.run("BEGIN TRANSACTION");
      try {
        for (const table of REBUILT_TABLES) {
          await db.con.run(`DELETE FROM ${table}`);
          await db.con.run(`INSERT INTO ${table} SELECT * FROM rebuilt.${table}`);
        }
        await db.con.run("COMMIT");
      } catch (e) {
        await db.con.run("ROLLBACK");
        throw e;
      }
    } finally {
      await db.con.run("DETACH rebuilt");
    }

    try {
      await db.con.run("CHECKPOINT");
    } catch {
      // In-memory databases do not support CHECKPOINT.
    }

    return out;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
