/**
 * The server process (#168, decision 0010): the collector, the processor and the API in one Bun process, which owns
 * the Zova archive and the DuckDB connection (DuckDB allows one writing process per file).
 *
 * Start-up, in order: read the settings file (#195), open Zova and run its migrations, connect DuckDB (it migrates
 * itself), then start the processor, the collector (poller with downloads, #50; reconciler, #205) and the API. `/v1/ready`
 * answers 200 only between a finished start-up and the start of shutdown.
 *
 * The processor runs the pending `report_stored` events through the write queue (#197): at start, after each
 * collector run that stored files, and every `PROCESS_EVERY_MS` for events stored by other means (`bun run import`).
 *
 * Shutdown (#198): stop answering ready, stop the collector (it finishes the poll or download in progress), close the
 * write queue (the jobs already added finish, no new ones are taken), stop the API, then close DuckDB and Zova. A
 * time limit ends the wait; the caller then exits anyway. Every DuckDB write runs in its own transaction, so a write
 * cut off by the limit leaves the database as it was before it.
 */
import { join } from "node:path";
import { createApp, DEFAULT_PORT, type Routes, type RunningServer, serve } from "./api/app.ts";
import { companyRoutes } from "./api/companies.ts";
import { Downloads, downloadRoutes } from "./api/downloads.ts";
import { factVersionRoutes } from "./api/fact-versions.ts";
import { findingRoutes } from "./api/findings.ts";
import { metaRoutes } from "./api/meta.ts";
import { metricRoutes } from "./api/metrics.ts";
import { qualityRoutes } from "./api/quality.ts";
import { reportRoutes } from "./api/reports.ts";
import { settingsRoutes } from "./api/settings.ts";
import { statementRoutes } from "./api/statements.ts";
import { storageRoutes } from "./api/storage.ts";
import { type CompanyRefresh, refreshCompanyMetadata } from "./company-refresh.ts";
import type { LinkResult } from "./corrections.ts";
import { close, connect, type Database } from "./db.ts";
import type { KapClient } from "./kap.ts";
import { type PollResult, startPolling } from "./poller.ts";
import { loadInto, type ProcessSummary, processPending } from "./processor.ts";
import { quarterDownloads } from "./quarter-downloads.ts";
import { QueueClosedError, WriteQueue } from "./queue.ts";
import { type Reconciliation, startReconciling } from "./reconcile.ts";
import type { PendingDownloads } from "./report-downloads.ts";
import { defaultSettingsPath, readSettings, type StoredSettings } from "./settings.ts";
import { migrateStore } from "./store-schema.ts";
import { openStore, type Store, upgradeMessage } from "./zova.ts";

/** How often the processor looks for pending reports besides after collector runs. */
export const PROCESS_EVERY_MS = 60_000;
/** How often the company metadata is refreshed when no new reports were loaded (#399). */
export const COMPANIES_EVERY_MS = 24 * 3_600_000;
/** How long to wait after a failed company metadata refresh before trying again. */
export const COMPANIES_RETRY_MS = 3_600_000;
/** How long shutdown waits for the work in progress before giving up. */
export const SHUTDOWN_TIMEOUT_MS = 30_000;

export type LogLevel = "info" | "warn" | "error";
export type Log = (level: LogLevel, message: string, fields?: Record<string, unknown>) => void;

export interface ServerOptions {
  /** The data folder: Zova archive, DuckDB file, settings file and the bulk zips. */
  dataDir: string;
  /** Defaults to `<dataDir>/vigil.duckdb`. */
  dbPath?: string;
  /** Defaults to `<dataDir>/vigil.settings.json`. */
  settingsPath?: string;
  /** Defaults to 8787; 0 picks a free port. */
  port?: number;
  /** Defaults to 127.0.0.1; `bun run start` passes `listenHost()` (`VIGIL_HOST=0.0.0.0` in the Docker image). */
  host?: string;
  /** Run the collector (KAP polling, downloads, reconciliation). On by default; tests turn it off. */
  collect?: boolean;
  /** Shared by the poller, the downloads and the reconciler, so the polite-access spacing (#199) holds across them. */
  kap?: KapClient;
  /**
   * Refreshes the company metadata (#399); `refreshCompanyMetadata` through KAP by default when the collector runs, off
   * otherwise. Replaceable in tests.
   */
  refreshCompanies?: ((db: Database, store: Store, write: WriteQueue["add"]) => Promise<CompanyRefresh>) | null;
  /** Current time; replaceable in tests. */
  now?: () => Date;
  /** Extra API routes (#78). */
  routes?: Routes[];
  log?: Log;
  /** Replaceable in tests: schedules `fn` after `ms`, returns a cancel function. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

export interface StopResult {
  /** Everything finished and was closed in time. */
  clean: boolean;
  /** What was still running when the time limit ended the wait. */
  pending: string[];
}

export interface VigilServer {
  url: string;
  port: number;
  settings: StoredSettings;
  store: Store;
  db: Database;
  queue: WriteQueue;
  /** Resolves when the processor has nothing left to do (tests). */
  processed(): Promise<void>;
  /** Resolves when no company metadata refresh is running (tests). */
  companiesRefreshed(): Promise<void>;
  /** Run the processor now (or once more after the run in progress). */
  process(): void;
  stop(options?: { timeoutMs?: number }): Promise<StopResult>;
}

const realSchedule = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

const quiet: Log = () => {};

const describe = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/** Start the server process. Throws, with everything it opened closed again, when start-up fails. */
export async function startServer(options: ServerOptions): Promise<VigilServer> {
  const log = options.log ?? quiet;
  const schedule = options.schedule ?? realSchedule;
  const dataDir = options.dataDir;
  const settingsPath = options.settingsPath ?? defaultSettingsPath(dataDir);
  const settings = readSettings(settingsPath);
  let ready = false;

  const store = openStore(dataDir, { onUpgrade: (u) => log("info", upgradeMessage(u)) });
  let db: Database;
  try {
    migrateStore(store);
    db = await connect(options.dbPath ?? join(dataDir, "vigil.duckdb"));
  } catch (e) {
    store.close();
    throw e;
  }

  const queue = new WriteQueue((job, error) =>
    log("error", "write job failed", { job: job.name, error: describe(error) }),
  );

  // The processor: one run at a time; a request during a run asks for one more run after it.
  const handle = loadInto(db);
  let processing: Promise<void> | null = null;
  let again = false;
  let stopping = false;
  const idle: (() => void)[] = [];
  const runProcessor = (): void => {
    if (stopping) return;
    if (processing !== null) {
      again = true;
      return;
    }
    again = false;
    processing = processPending(store, queue, { handle })
      .then((s: ProcessSummary) => {
        // Newly loaded reports may be companies without metadata yet, or newer reports of known ones.
        if (s.processed > 0) companiesDue = true;
        if (s.processed + s.failed + s.errors.length > 0) {
          log(s.errors.length > 0 ? "warn" : "info", "processed reports", {
            processed: s.processed,
            failed: s.failed,
            errors: s.errors.length,
            gave_up: s.gave_up.length,
          });
        }
      })
      .catch((e) => log("error", "processor run failed", { error: describe(e) }))
      .finally(() => {
        processing = null;
        refreshCompaniesIfDue();
        if (again && !stopping) runProcessor();
        else for (const r of idle.splice(0)) r();
      });
  };
  // Company metadata (#399): after start-up, after a processor run that loaded reports, and once a day; one run at a
  // time. The KAP reads run outside the write queue; only the update goes through it.
  const now = options.now ?? (() => new Date());
  const refreshCompanies =
    options.refreshCompanies !== undefined
      ? options.refreshCompanies
      : options.collect === false
        ? null
        : (d: Database, s: Store, write: WriteQueue["add"]) =>
            refreshCompanyMetadata(d, s, { kap: options.kap, write });
  let companiesDue = true;
  let companiesNextAt = 0;
  let companiesRun: Promise<void> | null = null;
  const refreshCompaniesIfDue = (): void => {
    if (stopping || refreshCompanies === null || companiesRun !== null) return;
    if (!companiesDue && now().getTime() < companiesNextAt) return;
    companiesDue = false;
    companiesRun = refreshCompanies(db, store, (name, fn) => queue.add(name, fn))
      .then((u) => {
        companiesNextAt = now().getTime() + COMPANIES_EVERY_MS;
        log(u.missing.length > 0 ? "warn" : "info", "company metadata refreshed", {
          updated: u.rows.length,
          without_disclosure: u.missing,
          without_sector: u.without_sector.length,
          reclassified: u.reclassified.length,
          sectors_read_at: u.sectors_read_at,
        });
      })
      .catch((e) => {
        companiesNextAt = now().getTime() + COMPANIES_RETRY_MS;
        if (!(e instanceof QueueClosedError)) log("warn", "company metadata refresh failed", { error: describe(e) });
      })
      .finally(() => {
        companiesRun = null;
        // Reports loaded during this run were not in it.
        if (companiesDue) refreshCompaniesIfDue();
      });
  };

  let cancelTimer: () => void = () => {};
  const tick = () => {
    runProcessor();
    refreshCompaniesIfDue();
    if (!stopping) cancelTimer = schedule(tick, PROCESS_EVERY_MS);
  };

  const collectors: { stop: () => Promise<void> }[] = [];
  let downloads: Downloads | null = null;
  let api: RunningServer;
  try {
    tick();
    if (options.collect !== false) {
      const onError = (e: unknown) => log("warn", "collector error", { error: describe(e) });
      collectors.push(
        startPolling(store, {
          kap: options.kap,
          download: true,
          onPoll: (r: PollResult) => {
            if (r.new.length > 0) log("info", "new financial reports", { from: r.from, to: r.to, new: r.new.length });
          },
          onLink: (r: LinkResult) => {
            if (r.linked.length > 0) log("info", "corrections linked", { linked: r.linked.length });
          },
          onDownload: (r: PendingDownloads) => {
            if (r.closed.length + r.failed.length > 0) {
              log("info", "reports downloaded", { closed: r.closed.length, failed: r.failed.length });
            }
            if (r.closed.length > 0) runProcessor();
          },
          onError,
        }),
        startReconciling(store, {
          kap: options.kap,
          rawDir: join(dataDir, "raw"),
          onReconcile: (r: Reconciliation) => {
            log(r.error === null ? "info" : "warn", "quarter reconciled", {
              year: r.year,
              quarter: r.quarter,
              stored: r.stored.length,
              not_in_archive: r.not_in_archive.length,
              error: r.error,
            });
            if (r.stored.length > 0) runProcessor();
          },
          onError,
        }),
      );
    }
    // The first download of the chosen quarters (#206, #227); the processor loads what it stored.
    downloads = new Downloads(store, {
      kap: options.kap,
      rawDir: join(dataDir, "raw"),
      now,
      onFinished: () => runProcessor(),
      onError: (e) => log("error", "quarter download failed", { error: describe(e) }),
    });
    // A download stopped by the last shutdown continues (#206).
    if (options.collect !== false && quarterDownloads(store).some((q) => q.status !== "done")) downloads.start([]);
    const app = createApp({
      routes: [
        companyRoutes(db, { store }),
        downloadRoutes(downloads),
        factVersionRoutes(db),
        findingRoutes(db),
        metaRoutes({ db }),
        metricRoutes(db),
        qualityRoutes(db),
        reportRoutes(db),
        statementRoutes(db),
        settingsRoutes(settingsPath),
        storageRoutes({
          store,
          db,
          rawDir: join(dataDir, "raw"),
          settingsPath,
          downloads,
          enqueue: (name, fn) => queue.add(name, fn),
        }),
        ...(options.routes ?? []),
      ],
      isReady: () => ready,
      onInternalError: (e) => log("error", "API error", { error: describe(e) }),
    });
    api = serve(app, options.port ?? DEFAULT_PORT, options.host);
  } catch (e) {
    stopping = true;
    cancelTimer();
    await Promise.allSettled(collectors.map((c) => c.stop()));
    await Promise.all([queue.close(), processing ?? Promise.resolve()]);
    close(db);
    store.close();
    throw e;
  }
  ready = true;
  log("info", "server started", { url: api.url, data_dir: dataDir, collect: options.collect !== false });

  let stopped: Promise<StopResult> | null = null;
  const stop = (stopOptions: { timeoutMs?: number } = {}): Promise<StopResult> => {
    stopped ??= (async () => {
      ready = false;
      stopping = true;
      cancelTimer();
      log("info", "shutting down");
      const steps: [string, () => Promise<unknown>][] = [
        ["collector", () => Promise.all(collectors.map((c) => c.stop()))],
        ["downloads", () => downloads?.stop() ?? Promise.resolve()],
        // Closing the queue makes the processor's next job fail with QueueClosedError, which ends its run.
        ["processor", () => Promise.all([queue.close(), processing ?? Promise.resolve()])],
        // It reads the archive (the sector reading); its update finds the queue closed and is dropped.
        ["company metadata", () => companiesRun ?? Promise.resolve()],
        ["api", () => api.stop()],
      ];
      const pending = new Set(steps.map(([name]) => name));
      const work = Promise.all(
        steps.map(([name, run]) =>
          run()
            .catch((e) => log("error", `${name} did not stop cleanly`, { error: describe(e) }))
            .finally(() => pending.delete(name)),
        ),
      );
      let cancelLimit: () => void = () => {};
      const limit = new Promise<"timeout">((r) => {
        cancelLimit = schedule(() => r("timeout"), stopOptions.timeoutMs ?? SHUTDOWN_TIMEOUT_MS);
      });
      const outcome = await Promise.race([work.then(() => "done" as const), limit]);
      cancelLimit();
      if (outcome === "timeout") {
        const left = [...pending];
        const running = queue.stats().running;
        if (running !== null) left.push(`write job "${running.name}"`);
        log("error", "shutdown time limit reached", { pending: left });
        return { clean: false, pending: left };
      }
      close(db);
      store.close();
      log("info", "server stopped");
      return { clean: true, pending: [] };
    })();
    return stopped;
  };

  return {
    url: api.url,
    port: api.port,
    settings,
    store,
    db,
    queue,
    processed: () => (processing === null && !again ? Promise.resolve() : new Promise<void>((r) => idle.push(r))),
    companiesRefreshed: () => companiesRun ?? Promise.resolve(),
    process: runProcessor,
    stop,
  };
}
