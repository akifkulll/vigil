/**
 * Pure domain logic for the first-run setup screen (#165, #250, #251):
 * quarter list generation, disk-space estimates, byte/quarter formatting,
 * and SSE download progress state reduction.
 */
import type { DownloadEvent, DownloadState, Meta, QuarterDownloadStatus } from "@vigil/api-types";

/** Unpacked KAP raw files take roughly 1 GB per quarter (#165). */
export const ESTIMATED_BYTES_PER_QUARTER = 1_000_000_000;

/** First quarter with KAP bulk financial statement downloads. */
export const FIRST_KAP_QUARTER = "2009-1";

/** Default recommended starting quarter (matches #43 archive coverage). */
export const RECOMMENDED_START_QUARTER = "2023-4";

export interface QuarterProgress {
  quarter: string;
  status: QuarterDownloadStatus;
  done: number;
  total: number;
  stored: number;
  failed: number;
  errors: string[];
}

export function parseQuarter(quarter: string): { year: number; quarter: number } | null {
  const m = /^(\d{4})-([1-4])$/.exec(quarter);
  if (!m) return null;
  return { year: Number(m[1]), quarter: Number(m[2]) };
}

/** Latest quarter likely to have published KAP filings for `now`. */
export function latestAvailableQuarter(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  // Most companies file a quarter 1-2 months after period end; show the previous finished quarter.
  const currentQ = Math.ceil(month / 3);
  if (currentQ === 1) return `${year - 1}-4`;
  return `${year}-${currentQ - 1}`;
}

/** Build quarter identifiers (`YYYY-Q`), newest first, inclusive of `from` and `to`. */
export function buildQuarterOptions(options: { from?: string; to?: string } = {}): string[] {
  const start = parseQuarter(options.from ?? RECOMMENDED_START_QUARTER) ?? { year: 2023, quarter: 4 };
  const end = parseQuarter(options.to ?? latestAvailableQuarter()) ?? { year: 2026, quarter: 2 };
  const result: string[] = [];
  for (let y = end.year; y >= start.year; y--) {
    const qMax = y === end.year ? end.quarter : 4;
    const qMin = y === start.year ? start.quarter : 1;
    for (let q = qMax; q >= qMin; q--) {
      result.push(`${y}-${q}`);
    }
  }
  return result;
}

/** Estimated unpacked disk bytes required for newly selected quarters not already loaded. */
export function estimateDiskBytes(
  selectedQuarters: readonly string[],
  alreadyLoadedQuarters: readonly string[],
): number {
  const loaded = new Set(alreadyLoadedQuarters);
  let needed = 0;
  for (const q of new Set(selectedQuarters)) {
    if (!loaded.has(q)) needed += 1;
  }
  return needed * ESTIMATED_BYTES_PER_QUARTER;
}

const GB = 1_000_000_000;
const MB = 1_000_000;

/** Format byte size in Turkish (MB below 1 GB, GB with one decimal otherwise). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= GB) {
    const value = (bytes / GB).toFixed(1).replace(".", ",");
    return `${value} GB`;
  }
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}

/** Format `YYYY-Q` as a human-readable Turkish period label (e.g. `2026 · 2. çeyrek`). */
export function formatQuarterLabel(quarter: string): string {
  const parsed = parseQuarter(quarter);
  if (!parsed) return quarter;
  return `${parsed.year} · ${parsed.quarter}. çeyrek`;
}

/** Build the initial per-quarter progress map from settings, loaded meta, and persisted download state. */
export function initialProgressMap(
  settingsQuarters: readonly string[],
  loadedQuarters: readonly { quarter: string; files: number }[],
  downloadState: DownloadState | null,
): Record<string, QuarterProgress> {
  const map: Record<string, QuarterProgress> = {};
  const loadedByQuarter = new Map(loadedQuarters.map((q) => [q.quarter, q.files]));

  for (const row of downloadState?.quarters ?? []) {
    const total = Math.max(row.files_stored + row.files_failed, loadedByQuarter.get(row.quarter) ?? 0);
    map[row.quarter] = {
      quarter: row.quarter,
      status: row.status,
      done: row.files_stored,
      total,
      stored: row.files_stored,
      failed: row.files_failed,
      errors: row.error ? [row.error] : [],
    };
  }

  for (const q of settingsQuarters) {
    if (map[q]) continue;
    const loadedFiles = loadedByQuarter.get(q);
    if (loadedFiles !== undefined) {
      map[q] = {
        quarter: q,
        status: "done",
        done: loadedFiles,
        total: loadedFiles,
        stored: loadedFiles,
        failed: 0,
        errors: [],
      };
    }
  }

  return map;
}

/** Apply one SSE `DownloadEvent` to the progress map without losing earlier errors or other quarters. */
export function applyDownloadEvent(
  current: Record<string, QuarterProgress>,
  event: DownloadEvent,
): Record<string, QuarterProgress> {
  const key = event.quarter;
  if (!key) return current;
  const prev: QuarterProgress = current[key] ?? {
    quarter: key,
    status: "running",
    done: 0,
    total: 0,
    stored: 0,
    failed: 0,
    errors: [],
  };

  if (event.type === "progress") {
    return {
      ...current,
      [key]: {
        ...prev,
        status: "running",
        done: event.done,
        total: Math.max(prev.total, event.total),
      },
    };
  }

  if (event.type === "error") {
    const entry = event.file ? `${event.file}: ${event.message}` : event.message;
    const errors = prev.errors.includes(entry) ? prev.errors : [...prev.errors, entry];
    return {
      ...current,
      [key]: {
        ...prev,
        errors,
      },
    };
  }

  const total = Math.max(prev.total, event.stored + event.failed);
  const status: QuarterDownloadStatus =
    event.stored === 0 && (event.failed > 0 || prev.errors.length > 0)
      ? "failed"
      : event.failed > 0 || prev.errors.length > 0
        ? "incomplete"
        : "done";

  return {
    ...current,
    [key]: {
      ...prev,
      status,
      done: event.stored,
      total,
      stored: event.stored,
      failed: event.failed,
    },
  };
}

/** True when the installation has no loaded quarters yet and should open the first-run setup screen (#165). */
export function shouldRedirectToSetup(meta: Meta | null): boolean {
  return meta !== null && meta.quarters.length === 0;
}
