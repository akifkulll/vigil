/**
 * `GET /v1/quality` (#225, docs/API.md): counts per quality status per quarter and the list of non-passing files
 * with their reasons, matching `bun run quality` (`packages/core/src/quality.ts`).
 */
import { posix } from "node:path";
import type { Quality, QualityQuarter, QualityResponse } from "@vigil/api-types";
import { difference } from "@vigil/core";
import { type Database, rows } from "../db.ts";
import type { Routes } from "./app.ts";
import { parseOptionalQuarterParam } from "./validation.ts";

const NO_VALUES_REASON = "the parser found no values in this file";

function fileName(filepath: unknown, disclosureId: string): string {
  const raw = typeof filepath === "string" ? filepath.trim() : "";
  if (raw === "") return disclosureId;
  return posix.basename(raw.replaceAll("\\", "/"));
}

function describeFailure(row: Record<string, unknown>): string {
  const name = String(row.name);
  const leftSource = String(row.left_source);
  const left = row.left_value;
  const right = row.right_value;
  if (left !== null && left !== undefined && right !== null && right !== undefined) {
    const diff = difference({ left: BigInt(String(left)), right: BigInt(String(right)) });
    return `${name} at ${leftSource}: ${String(left)} vs ${String(right)} (difference ${String(diff)})`;
  }
  return `${name} at ${leftSource}`;
}

export function qualityRoutes(db: Database): Routes {
  return (v1) => {
    v1.get("/quality", async (c) => {
      const quarter = parseOptionalQuarterParam(c.req.query("quarter"));
      const where = quarter !== undefined ? "WHERE r.year = $1 AND r.quarter = $2" : "";
      const params: number[] = quarter !== undefined ? [quarter.year, quarter.quarter] : [];

      const reportRows = await rows(
        db,
        `SELECT
           r.year,
           r.quarter,
           r.disclosure_id,
           r.filepath,
           CASE
             WHEN r.fact_count = 0 THEN 'no_values'
             WHEN COUNT(CASE WHEN c.severity = 'blocking' AND c.status = 'fail' AND c.known_error IS NULL THEN 1 END) > 0 THEN 'fail'
             WHEN COUNT(CASE WHEN c.known_error IS NOT NULL THEN 1 END) > 0 THEN 'known_error'
             WHEN COUNT(CASE WHEN c.severity = 'blocking' AND c.status = 'pass' THEN 1 END) > 0 THEN 'pass'
             ELSE 'not_checked'
           END AS status
         FROM reports r
         LEFT JOIN check_results c USING (disclosure_id)
         ${where}
         GROUP BY r.year, r.quarter, r.disclosure_id, r.filepath, r.fact_count
         ORDER BY r.year ASC, r.quarter ASC, r.filepath ASC, r.disclosure_id ASC`,
        params,
      );

      const reasonFilter = quarter !== undefined ? "r.year = $1 AND r.quarter = $2 AND " : "";
      const checkRows = await rows(
        db,
        `SELECT
           c.disclosure_id,
           c.name,
           c.left_source,
           c.left_value,
           c.right_value,
           c.known_error
         FROM check_results c
         JOIN reports r USING (disclosure_id)
         WHERE ${reasonFilter}(c.known_error IS NOT NULL OR (c.severity = 'blocking' AND c.status = 'fail'))
         ORDER BY c.disclosure_id ASC, c.position ASC`,
        params,
      );

      const firstFailure = new Map<string, string>();
      const knownError = new Map<string, string>();
      for (const row of checkRows) {
        const id = String(row.disclosure_id);
        if (row.known_error !== null && row.known_error !== undefined) {
          if (!knownError.has(id)) knownError.set(id, String(row.known_error));
        } else if (!firstFailure.has(id)) {
          firstFailure.set(id, describeFailure(row));
        }
      }

      const byQuarter = new Map<string, QualityQuarter>();
      for (const row of reportRows) {
        const q = `${Number(row.year)}-${Number(row.quarter)}`;
        const status = String(row.status) as Quality;
        const id = String(row.disclosure_id);

        let entry = byQuarter.get(q);
        if (!entry) {
          entry = { quarter: q, counts: {}, files: [] };
          byQuarter.set(q, entry);
        }
        entry.counts[status] = (entry.counts[status] ?? 0) + 1;

        if (status !== "pass") {
          const reason =
            status === "no_values"
              ? NO_VALUES_REASON
              : status === "fail"
                ? (firstFailure.get(id) ?? null)
                : status === "known_error"
                  ? (knownError.get(id) ?? null)
                  : null;
          entry.files.push({ file: fileName(row.filepath, id), status, reason });
        }
      }

      return c.json({ quarters: Array.from(byQuarter.values()) } satisfies QualityResponse);
    });
  };
}
