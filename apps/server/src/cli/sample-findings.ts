/**
 * Draw the reproducible 50-finding precision sample (decision 0019, #75).
 *
 *   bun run sample-findings
 *   bun run sample-findings --db data/vigil.duckdb --out reports/labeling/round-1 --seed <new-seed>
 *
 * The database is opened read-only. The two labeler CSVs contain no KAP-derived financial amounts. A manifest records
 * the seed, active configuration hash, population hash and sampled finding identities before labeling begins.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ConfigError } from "@vigil/core";
import { configHash, configPath, loadConfig } from "../config.ts";
import { close, connectReadOnly, type Database, rows } from "../db.ts";
import type { Rule } from "../findings-store.ts";
import { CURRENT_VERSION } from "../migrate.ts";

const SAMPLE_SIZE = 50;
const ALGORITHM = "sha256-priority-v1";
const DEFAULT_CONFIG_VERSION = "2026-11-01";
const DEFAULT_SEED = "vigil-50-2026-11-01-round-1";
const CSV_HEADER = ["finding_id", "disclosure_id", "finding_type", "answer", "reason", "note"] as const;
const RULE_TYPES: Record<Rule, "S1" | "S2" | "S3"> = {
  gross_margin_change: "S1",
  profit_cash_divergence: "S2",
  restated_comparatives: "S3",
};
const usage = "Usage: bun run sample-findings [--db data/vigil.duckdb] [--out reports/labeling] [--seed <seed>]";
const argsConfig = {
  args: Bun.argv.slice(2),
  options: {
    db: { type: "string", default: join("data", "vigil.duckdb") },
    out: { type: "string", default: join("reports", "labeling") },
    seed: { type: "string" },
    help: { type: "boolean", default: false },
  },
  allowPositionals: false,
  strict: true,
} as const;

class UsageError extends Error {
  override name = "UsageError";
}

interface FindingCandidate {
  finding_id: string;
  disclosure_id: string;
  finding_type: "S1" | "S2" | "S3";
  rule: Rule;
  id_count: number;
  api_selected: boolean;
}

interface Manifest {
  format_version: 1;
  algorithm: typeof ALGORITHM;
  config_version: string;
  config_hash: string;
  seed: string;
  eligible_findings: number;
  population_hash: string;
  sample_size: typeof SAMPLE_SIZE;
  findings: Pick<FindingCandidate, "finding_id" | "disclosure_id" | "finding_type">[];
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function identity(finding: FindingCandidate, configVersion: string): string {
  return `${configVersion}\0${finding.rule}\0${finding.disclosure_id}`;
}

function ranked(
  findings: readonly FindingCandidate[],
  seed: string,
  domain: "sample" | "labeler-a" | "labeler-b",
  configVersion: string,
): FindingCandidate[] {
  return findings
    .map((finding) => ({
      finding,
      identity: identity(finding, configVersion),
      rank: sha256(`${ALGORITHM}\0${domain}\0${seed}\0${identity(finding, configVersion)}`),
    }))
    .sort((a, b) => compareText(a.rank, b.rank) || compareText(a.identity, b.identity))
    .map(({ finding }) => finding);
}

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function labelerCsv(findings: readonly FindingCandidate[]): string {
  const lines = [CSV_HEADER.join(",")];
  for (const finding of findings) {
    lines.push([finding.finding_id, finding.disclosure_id, finding.finding_type, "", "", ""].map(csvField).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

async function requireCurrentSchema(db: Database): Promise<void> {
  let version: number;
  try {
    const [record] = await rows(db, "SELECT coalesce(max(version), 0) AS version FROM schema_version");
    version = Number(record?.version ?? 0);
  } catch (error) {
    throw new Error(
      `database schema cannot be read without modifying it: ${(error as Error).message}; migrate it with the normal Vigil commands before sampling`,
    );
  }
  if (version !== CURRENT_VERSION) {
    throw new Error(
      `database schema version is ${version}, but this Vigil requires ${CURRENT_VERSION}; migrate it with the normal Vigil commands before sampling`,
    );
  }
}

async function readCandidates(db: Database, configVersion: string): Promise<FindingCandidate[]> {
  const records = await rows(
    db,
    `SELECT f.id, f.rule, f.disclosure_id,
            r.disclosure_id IS NOT NULL AS report_exists,
            count(*) OVER (PARTITION BY f.id) AS id_count,
            row_number() OVER (
              PARTITION BY f.id ORDER BY r.published_at DESC NULLS LAST, f.disclosure_id DESC
            ) = 1 AS api_selected
     FROM findings f
     LEFT JOIN reports r USING (disclosure_id)
     WHERE f.config_version = $1`,
    [configVersion],
  );
  const candidates: FindingCandidate[] = [];
  const identities = new Set<string>();
  const exported = new Set<string>();
  for (const record of records) {
    if (record.report_exists !== true) {
      throw new Error(`finding ${String(record.id)} refers to missing disclosure ${String(record.disclosure_id)}`);
    }
    const rule = String(record.rule) as Rule;
    const findingType = RULE_TYPES[rule];
    if (findingType === undefined) throw new Error(`finding ${String(record.id)} has unknown rule ${rule}`);
    const findingId = String(record.id);
    const disclosureId = String(record.disclosure_id);
    if (findingId === "") throw new Error(`disclosure ${disclosureId} has an empty finding id`);
    if (!/^[0-9]+$/.test(disclosureId)) {
      throw new Error(`finding ${findingId} has invalid disclosure id ${disclosureId}`);
    }
    const candidate: FindingCandidate = {
      finding_id: findingId,
      disclosure_id: disclosureId,
      finding_type: findingType,
      rule,
      id_count: Number(record.id_count),
      api_selected: record.api_selected === true,
    };
    const key = identity(candidate, configVersion);
    if (identities.has(key)) throw new Error(`finding key is listed twice: ${rule}, disclosure ${disclosureId}`);
    identities.add(key);
    const exportKey = `${findingId}\0${disclosureId}`;
    if (exported.has(exportKey)) {
      throw new Error(`finding_id and disclosure_id are listed twice: ${findingId}, ${disclosureId}`);
    }
    exported.add(exportKey);
    candidates.push(candidate);
  }
  return candidates;
}

function populationHash(findings: readonly FindingCandidate[], configVersion: string): string {
  const records = findings
    .map((finding) => `${identity(finding, configVersion)}\0${finding.finding_id}\0${finding.finding_type}`)
    .sort(compareText);
  return sha256(records.join("\n"));
}

function sameOrder(a: readonly FindingCandidate[], b: readonly FindingCandidate[], configVersion: string): boolean {
  return a.every(
    (finding, index) => identity(finding, configVersion) === identity(b[index] as FindingCandidate, configVersion),
  );
}

function writeOutputs(outDir: string, files: Readonly<Record<string, string>>): void {
  const target = resolve(outDir);
  if (existsSync(target)) throw new Error(`output directory already exists; refusing to overwrite it: ${target}`);
  mkdirSync(dirname(target), { recursive: true });
  const temporary = join(dirname(target), `.${basename(target)}.tmp-${process.pid}-${Date.now()}`);
  if (existsSync(temporary)) throw new Error(`temporary output directory already exists: ${temporary}`);
  mkdirSync(temporary);
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(temporary, name), content, { encoding: "utf8", flag: "wx" });
    }
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}

async function main(): Promise<void> {
  let parsed: ReturnType<typeof parseArgs<typeof argsConfig>>;
  try {
    parsed = parseArgs(argsConfig);
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n${usage}`);
  }
  if (parsed.values.help) {
    console.log(usage);
    return;
  }

  const path = configPath();
  const config = loadConfig(path);
  const activeConfigHash = configHash(readFileSync(path, "utf8"));
  if (parsed.values.seed === undefined && config.version !== DEFAULT_CONFIG_VERSION) {
    throw new UsageError(
      `the documented default seed belongs to config ${DEFAULT_CONFIG_VERSION}; pass an explicit new --seed for config ${config.version}`,
    );
  }
  const seed = parsed.values.seed ?? DEFAULT_SEED;
  if (seed.trim() === "") throw new UsageError("--seed must not be empty");

  const dbPath = resolve(parsed.values.db);
  if (!existsSync(dbPath)) throw new Error(`database does not exist: ${dbPath}`);
  let db: Database | null = null;
  let candidates: FindingCandidate[];
  try {
    db = await connectReadOnly(dbPath);
    await requireCurrentSchema(db);
    const [storedConfig] = await rows(db, "SELECT content_hash FROM config_versions WHERE version = $1", [
      config.version,
    ]);
    if (storedConfig === undefined) {
      throw new Error(`active config ${config.version} is not recorded in config_versions`);
    }
    if (String(storedConfig.content_hash) !== activeConfigHash) {
      throw new Error(
        `active config ${config.version} hash ${activeConfigHash} does not match the database hash ${String(storedConfig.content_hash)}; change the config version and recompute findings`,
      );
    }
    candidates = await readCandidates(db, config.version);
  } finally {
    if (db !== null) close(db);
  }

  if (candidates.length < SAMPLE_SIZE) {
    throw new Error(
      `config ${config.version} has ${candidates.length} eligible findings; ${SAMPLE_SIZE} distinct findings are required`,
    );
  }
  const sample = ranked(candidates, seed, "sample", config.version).slice(0, SAMPLE_SIZE);
  const labelerA = ranked(sample, seed, "labeler-a", config.version);
  let labelerB = ranked(sample, seed, "labeler-b", config.version);
  if (sameOrder(labelerA, labelerB, config.version)) {
    labelerB = [...labelerB.slice(1), labelerB[0] as FindingCandidate];
  }

  const manifestFindings = [...sample]
    .sort((a, b) => compareText(identity(a, config.version), identity(b, config.version)))
    .map(({ finding_id, disclosure_id, finding_type }) => ({ finding_id, disclosure_id, finding_type }));
  const manifest: Manifest = {
    format_version: 1,
    algorithm: ALGORITHM,
    config_version: config.version,
    config_hash: activeConfigHash,
    seed,
    eligible_findings: candidates.length,
    population_hash: populationHash(candidates, config.version),
    sample_size: SAMPLE_SIZE,
    findings: manifestFindings,
  };
  const outputDirectory = parsed.values.out;
  writeOutputs(outputDirectory, {
    "labeler-a.csv": labelerCsv(labelerA),
    "labeler-b.csv": labelerCsv(labelerB),
    "sample.json": `${JSON.stringify(manifest, null, 2)}\n`,
  });

  const apiAmbiguities = sample.filter((finding) => finding.id_count > 1 && !finding.api_selected);
  console.log(`Config: ${config.version} (${activeConfigHash})`);
  console.log(`Seed: ${seed}`);
  console.log(`Eligible findings: ${candidates.length}; sampled: ${sample.length}`);
  console.log(`Population hash: ${manifest.population_hash}`);
  console.log(`Wrote ${resolve(outputDirectory)}`);
  if (apiAmbiguities.length > 0) {
    console.warn(
      `${apiAmbiguities.length} sampled finding(s) share finding_id with another disclosure and are not the disclosure returned by GET /v1/findings/{id}; labelers must use disclosure_id to identify the exact KAP filing.`,
    );
    for (const finding of apiAmbiguities) {
      console.warn(`  ${finding.finding_id}: disclosure ${finding.disclosure_id}`);
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(`${(error as Error).name}: ${(error as Error).message}`);
  process.exitCode = error instanceof UsageError || error instanceof ConfigError ? 2 : 1;
}
