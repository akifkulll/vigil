import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { close, connect } from "../src/db.ts";

/** The CLI under test, found from this file so the tests run from the repository root or from apps/server. */
const CLI = join(import.meta.dir, "..", "src", "cli", "sample-findings.ts");

// Independent hashing to avoid using production code for verification
function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const entries = sortedKeys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(",")}}`;
}

interface SampleFinding {
  finding_id: string;
  disclosure_id: string;
  finding_type: "S1" | "S2" | "S3";
}

interface SampleManifest {
  format_version: number;
  algorithm: string;
  config_version: string;
  config_hash: string;
  seed: string;
  eligible_findings: number;
  population_hash: string;
  sample_size: number;
  findings: SampleFinding[];
}

const findingKey = (finding: SampleFinding): string => `${finding.finding_id}:${finding.disclosure_id}`;

describe("sample-findings CLI", () => {
  let tempDir: string;
  let dbPath: string;
  let configPath: string;
  let outDir: string;

  const CONFIG_VERSION = "2026-11-01";
  // A more realistic config that will pass parseConfig validation
  const TEST_CONFIG = {
    version: CONFIG_VERSION,
    ebitda_definition: "A",
    real_sector: {
      max_financial_row_share_of_revenue: 0.05,
    },
    s1_gross_margin: {
      x_min_abs_delta_bps: 1000,
      z_min_share_of_denominator: 0.01,
      denominator: "total_assets",
      min_three_month_revenue_tl: 100000000,
    },
    s2_profit_cash: {
      min_net_profit_ytd_tl: 100000000,
      max_operating_cash_flow_ytd_tl: -100000000,
    },
  };
  const TEST_CONFIG_TEXT = JSON.stringify(TEST_CONFIG);
  const TEST_CONFIG_HASH = sha256(canonicalJson(TEST_CONFIG));

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "vigil-test-"));
    dbPath = join(tempDir, "test.duckdb");
    configPath = join(tempDir, "vigil.json");
    outDir = join(tempDir, "output");
    writeFileSync(configPath, TEST_CONFIG_TEXT);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function setupDb(findingsCount: number, configVersion = CONFIG_VERSION) {
    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, $2, $3, current_timestamp)",
        [configVersion, TEST_CONFIG_HASH, TEST_CONFIG_TEXT],
      );

      for (let i = 1; i <= findingsCount; i++) {
        const disclosureId = 1000000 + i;
        await db.con.run(
          `INSERT INTO reports (
            disclosure_id, company_code, raw_ticker_group, year, quarter,
            consolidation_type, template_family, scale_unit, scale_multiplier,
            has_tms29_monetary_item, filepath, fact_count, loaded_at, published_at
          ) VALUES ($1, $2, $2, 2026, 2, 'Konsolide', 'general', 'TRY', 1, false, $3, 0, current_timestamp, '2026-11-30T10:00:00')`,
          [disclosureId, `COMP${i}`, `file${i}.xls`],
        );
        await db.con.run(
          `INSERT INTO findings (
            id, rule, company_code, disclosure_id, year, quarter,
            title, size_value, size_unit, rank_score, summary,
            formula, config_version, created_at
          ) VALUES ($1, 'gross_margin_change', $2, $3, 2026, 2, 'Title', '100', 'bps', 1.0, '{}', 'formula', $4, current_timestamp)`,
          [`finding-${i}`, `COMP${i}`, disclosureId, configVersion],
        );
      }
    } finally {
      close(db);
    }
  }

  function runCli(args: string[] = []) {
    const result = Bun.spawnSync(["bun", CLI, "--db", dbPath, "--out", outDir, ...args], {
      env: { ...process.env, VIGIL_CONFIG: configPath },
    });
    return result;
  }

  function runSuccessfulCli(args: string[]): void {
    const result = runCli(args);
    if (result.exitCode !== 0) {
      throw new Error(`CLI exited with ${result.exitCode}: ${result.stderr.toString()}`);
    }
    expect(result.exitCode).toBe(0);
  }

  function readManifest(): SampleManifest {
    return JSON.parse(readFileSync(join(outDir, "sample.json"), "utf8")) as SampleManifest;
  }

  function expectedKeys(count: number): string[] {
    return Array.from({ length: count }, (_, index) => `finding-${index + 1}:${1000001 + index}`).sort();
  }

  test("tam 50 benzersiz bulgu seçilmesi", async () => {
    await setupDb(100);
    const result = runCli(["--seed", "test-seed"]);

    if (result.exitCode !== 0) {
      console.error(result.stderr.toString());
    }
    expect(result.exitCode).toBe(0);
    expect(existsSync(join(outDir, "sample.json"))).toBe(true);

    const manifest = readManifest();
    expect(manifest.findings).toHaveLength(50);

    const ids = new Set(manifest.findings.map(findingKey));
    expect(ids.size).toBe(50);
    const eligible = new Set(expectedKeys(100));
    expect([...ids].every((id) => eligible.has(id))).toBe(true);
  });

  test("50'den az bulgu olduğunda hata verilmesi", async () => {
    await setupDb(49);
    const result = runCli(["--seed", "test-seed"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("49 eligible findings; 50 distinct findings are required");
    expect(existsSync(outDir)).toBe(false);
  });

  test("tam 50 bulgu olduğunda tümünün seçilmesi", async () => {
    await setupDb(50);
    const result = runCli(["--seed", "test-seed"]);

    expect(result.exitCode).toBe(0);
    const manifest = readManifest();
    expect(manifest.findings).toHaveLength(50);
    expect(manifest.findings.map(findingKey).sort()).toEqual(expectedKeys(50));
  });

  test("aynı seed ile aynı sonuçların üretilmesi", async () => {
    await setupDb(100);
    runSuccessfulCli(["--seed", "constant-seed"]);
    const manifest1 = readFileSync(join(outDir, "sample.json"), "utf8");
    const csv1A = readFileSync(join(outDir, "labeler-a.csv"), "utf8");
    const csv1B = readFileSync(join(outDir, "labeler-b.csv"), "utf8");

    rmSync(outDir, { recursive: true });

    runSuccessfulCli(["--seed", "constant-seed"]);
    const manifest2 = readFileSync(join(outDir, "sample.json"), "utf8");
    const csv2A = readFileSync(join(outDir, "labeler-a.csv"), "utf8");

    expect(manifest1).toBe(manifest2);
    expect(csv1A).toBe(csv2A);
    expect(csv1B).toBe(readFileSync(join(outDir, "labeler-b.csv"), "utf8"));
  });

  test("farklı seed ile örneklemin değişmesi", async () => {
    await setupDb(100);
    runSuccessfulCli(["--seed", "seed-1"]);
    const manifest1 = readManifest();
    const ids1 = new Set(manifest1.findings.map(findingKey));

    rmSync(outDir, { recursive: true });

    runSuccessfulCli(["--seed", "seed-2"]);
    const manifest2 = readManifest();
    const ids2 = new Set(manifest2.findings.map(findingKey));

    expect(ids1.size).toBe(50);
    expect(ids2.size).toBe(50);
    expect([...ids1].sort()).not.toEqual([...ids2].sort());
  });

  test("veri tabanı satır sırasından bağımsızlık", async () => {
    await setupDb(60);
    runSuccessfulCli(["--seed", "test-seed"]);
    const manifest1 = readFileSync(join(outDir, "sample.json"), "utf8");

    rmSync(dbPath);
    rmSync(outDir, { recursive: true });

    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, $2, $3, current_timestamp)",
        [CONFIG_VERSION, TEST_CONFIG_HASH, TEST_CONFIG_TEXT],
      );
      for (let i = 60; i >= 1; i--) {
        const disclosureId = 1000000 + i;
        await db.con.run(
          `INSERT INTO reports (
            disclosure_id, company_code, raw_ticker_group, year, quarter,
            consolidation_type, template_family, scale_unit, scale_multiplier,
            has_tms29_monetary_item, filepath, fact_count, loaded_at, published_at
          ) VALUES ($1, $2, $2, 2026, 2, 'Konsolide', 'general', 'TRY', 1, false, $3, 0, current_timestamp, '2026-11-30T10:00:00')`,
          [disclosureId, `COMP${i}`, `file${i}.xls`],
        );
        await db.con.run(
          `INSERT INTO findings (
            id, rule, company_code, disclosure_id, year, quarter,
            title, size_value, size_unit, rank_score, summary,
            formula, config_version, created_at
          ) VALUES ($1, 'gross_margin_change', $2, $3, 2026, 2, 'Title', '100', 'bps', 1.0, '{}', 'formula', $4, current_timestamp)`,
          [`finding-${i}`, `COMP${i}`, disclosureId, CONFIG_VERSION],
        );
      }
    } finally {
      close(db);
    }

    runSuccessfulCli(["--seed", "test-seed"]);
    const manifest2 = readFileSync(join(outDir, "sample.json"), "utf8");

    expect(manifest1).toBe(manifest2);
  });

  test("iki CSV'nin aynı bulguları farklı sıralarda içermesi", async () => {
    await setupDb(100);
    runSuccessfulCli(["--seed", "test-seed"]);

    const csvA = readFileSync(join(outDir, "labeler-a.csv"), "utf8").trim().split("\r\n");
    const csvB = readFileSync(join(outDir, "labeler-b.csv"), "utf8").trim().split("\r\n");

    expect(csvA.length).toBe(51);
    expect(csvB.length).toBe(51);

    const extractId = (line: string) => {
      const parts = line.split(",");
      return `${parts[0]}:${parts[1]}`;
    };

    const idsA = csvA.slice(1).map(extractId).sort();
    const idsB = csvB.slice(1).map(extractId).sort();
    expect(new Set(idsA).size).toBe(50);
    expect(new Set(idsB).size).toBe(50);
    expect(idsA).toEqual(idsB);
    expect(csvA).not.toEqual(csvB);
  });

  test("CSV sütunlarının karar 0019'a uygunluğu", async () => {
    await setupDb(50);
    runSuccessfulCli(["--seed", "test-seed"]);

    const csvA = readFileSync(join(outDir, "labeler-a.csv"), "utf8").trim().split("\r\n");
    expect(csvA[0]).toBe("finding_id,disclosure_id,finding_type,answer,reason,note");

    for (const row of csvA.slice(1)) {
      const parts = row.split(",");
      expect(parts).toHaveLength(6);
      expect(parts[3]).toBe(""); // answer
      expect(parts[4]).toBe(""); // reason
      expect(parts[5]).toBe(""); // note
    }
  });

  test("S1, S2 ve S3 eşlemesinin doğruluğu", async () => {
    const rules = [
      { rule: "gross_margin_change", type: "S1" },
      { rule: "profit_cash_divergence", type: "S2" },
      { rule: "restated_comparatives", type: "S3" },
    ] as const;
    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, $2, $3, current_timestamp)",
        [CONFIG_VERSION, TEST_CONFIG_HASH, TEST_CONFIG_TEXT],
      );

      for (let i = 0; i < 50; i++) {
        const item = rules[i % rules.length];
        if (item === undefined) throw new Error(`Missing fixture rule for index ${i}`);
        const id = 1000 + i;
        await db.con.run(
          `INSERT INTO reports (
            disclosure_id, company_code, raw_ticker_group, year, quarter,
            consolidation_type, template_family, scale_unit, scale_multiplier,
            has_tms29_monetary_item, filepath, fact_count, loaded_at
          ) VALUES ($1, 'C', 'C', 2026, 2, 'Konsolide', 'general', 'TRY', 1, false, 'f.xls', 0, current_timestamp)`,
          [id],
        );
        await db.con.run(
          `INSERT INTO findings (
            id, rule, company_code, disclosure_id, year, quarter,
            title, size_value, size_unit, rank_score, summary,
            formula, config_version, created_at
          ) VALUES ($1, $2, 'C', $3, 2026, 2, 'T', '0', 'count', 0, '{}', 'f', $4, current_timestamp)`,
          [`f-${i}`, item.rule, id, CONFIG_VERSION],
        );
      }
    } finally {
      close(db);
    }

    runSuccessfulCli(["--seed", "test-seed"]);
    const csvAText = readFileSync(join(outDir, "labeler-a.csv"), "utf8");
    const csvA = csvAText.trim().split("\r\n").slice(1);

    for (const line of csvA) {
      const [findingId, , type] = line.split(",");
      const match = /^f-(\d+)$/.exec(findingId ?? "");
      const suffix = match?.[1];
      if (suffix === undefined) throw new Error(`Invalid finding ID: ${findingId}`);
      const index = Number.parseInt(suffix, 10);
      const expected = rules[index % rules.length];
      if (index >= 50 || expected === undefined) throw new Error(`Unexpected fixture index ${index}`);
      expect(type).toBe(expected.type);
    }
  });

  test("aktif config sürümünün filtrelenmesi", async () => {
    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, $2, $3, current_timestamp)",
        [CONFIG_VERSION, TEST_CONFIG_HASH, TEST_CONFIG_TEXT],
      );

      for (let i = 1; i <= 100; i++) {
        const config = i <= 50 ? CONFIG_VERSION : "OLD-VERSION";
        const id = 1000 + i;
        await db.con.run(
          `INSERT INTO reports (
            disclosure_id, company_code, raw_ticker_group, year, quarter,
            consolidation_type, template_family, scale_unit, scale_multiplier,
            has_tms29_monetary_item, filepath, fact_count, loaded_at
          ) VALUES ($1, 'C', 'C', 2026, 2, 'Konsolide', 'general', 'TRY', 1, false, 'f.xls', 0, current_timestamp)`,
          [id],
        );
        await db.con.run(
          `INSERT INTO findings (
            id, rule, company_code, disclosure_id, year, quarter,
            title, size_value, size_unit, rank_score, summary,
            formula, config_version, created_at
          ) VALUES ($1, 'gross_margin_change', 'C', $2, 2026, 2, 'T', '0', 'count', 0, '{}', 'f', $3, current_timestamp)`,
          [`find-${i}`, id, config],
        );
      }
    } finally {
      close(db);
    }

    runSuccessfulCli(["--seed", "test-seed"]);
    const manifest = readManifest();
    expect(manifest.eligible_findings).toBe(50);
    const ids = manifest.findings.map((f) => f.finding_id).sort();
    expect(ids).toEqual(Array.from({ length: 50 }, (_, index) => `find-${index + 1}`).sort());
  });

  test("config hash uyuşmazlığının reddedilmesi", async () => {
    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, 'wrong-hash', $2, current_timestamp)",
        [CONFIG_VERSION, TEST_CONFIG_TEXT],
      );
    } finally {
      close(db);
    }

    const result = runCli(["--seed", "test-seed"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(`hash ${TEST_CONFIG_HASH} does not match the database hash wrong-hash`);
  });

  test("veri tabanının değiştirilmemesi", async () => {
    await setupDb(50);
    const initialHash = sha256(readFileSync(dbPath));
    runSuccessfulCli(["--seed", "test-seed"]);
    const finalHash = sha256(readFileSync(dbPath));
    expect(initialHash).toBe(finalHash);
  });

  test("mevcut çıktı dosyalarının korunması", async () => {
    await setupDb(50);
    mkdirSync(outDir);
    const existingFile = join(outDir, "old.txt");
    writeFileSync(existingFile, "don't touch me");

    const result = runCli(["--seed", "test-seed"]);
    expect(result.exitCode).toBe(1);
    expect(readFileSync(existingFile, "utf8")).toBe("don't touch me");
  });

  test("aynı finding_id değerine sahip farklı disclosure_id kayıtlarının korunması", async () => {
    const db = await connect(dbPath);
    try {
      await db.con.run(
        "INSERT INTO config_versions (version, content_hash, content, created_at) VALUES ($1, $2, $3, current_timestamp)",
        [CONFIG_VERSION, TEST_CONFIG_HASH, TEST_CONFIG_TEXT],
      );

      for (let i = 1; i <= 25; i++) {
        const fId = `finding-${i}`;
        for (const dId of [i * 2, i * 2 + 1]) {
          await db.con.run(
            `INSERT INTO reports (
              disclosure_id, company_code, raw_ticker_group, year, quarter,
              consolidation_type, template_family, scale_unit, scale_multiplier,
              has_tms29_monetary_item, filepath, fact_count, loaded_at
            ) VALUES ($1, 'C', 'C', 2026, 2, 'Konsolide', 'general', 'TRY', 1, false, 'f.xls', 0, current_timestamp)`,
            [dId],
          );
          await db.con.run(
            `INSERT INTO findings (
              id, rule, company_code, disclosure_id, year, quarter,
              title, size_value, size_unit, rank_score, summary,
              formula, config_version, created_at
            ) VALUES ($1, 'gross_margin_change', 'C', $2, 2026, 2, 'T', '0', 'count', 0, '{}', 'f', $3, current_timestamp)`,
            [fId, dId, CONFIG_VERSION],
          );
        }
      }
    } finally {
      close(db);
    }

    const result = runCli(["--seed", "test-seed"]);
    expect(result.exitCode).toBe(0);
    const manifest = readManifest();
    expect(manifest.findings).toHaveLength(50);

    const identities = new Set(manifest.findings.map(findingKey));
    expect(identities.size).toBe(50);
  });

  test("manifest bilgilerinin doğruluğu", async () => {
    await setupDb(60);
    const seed = "test-manifest-seed";
    const result = runCli(["--seed", seed]);
    expect(result.exitCode).toBe(0);

    const manifest = readManifest();
    expect(manifest.seed).toBe(seed);
    expect(manifest.config_version).toBe(CONFIG_VERSION);
    expect(manifest.config_hash).toBe(TEST_CONFIG_HASH);
    expect(manifest.sample_size).toBe(50);

    const expectedLines = Array.from({ length: 60 }, (_, index) => {
      const i = index + 1;
      return `${CONFIG_VERSION}\0gross_margin_change\0${1000000 + i}\0finding-${i}\0S1`;
    })
      .sort()
      .join("\n");

    expect(manifest.population_hash).toBe(sha256(expectedLines));

    const manifestIds = new Set(manifest.findings.map(findingKey));
    const csvA = readFileSync(join(outDir, "labeler-a.csv"), "utf8").trim().split("\r\n").slice(1);
    const csvAIds = new Set(csvA.map((line) => `${line.split(",")[0]}:${line.split(",")[1]}`));
    expect(manifestIds).toEqual(csvAIds);
    const csvB = readFileSync(join(outDir, "labeler-b.csv"), "utf8").trim().split("\r\n").slice(1);
    const csvBIds = new Set(csvB.map((line) => `${line.split(",")[0]}:${line.split(",")[1]}`));
    expect(manifestIds).toEqual(csvBIds);
  });

  test("finansal tutarların dışa aktarılmaması", async () => {
    await setupDb(50);
    runSuccessfulCli(["--seed", "test-seed"]);

    const csvA = readFileSync(join(outDir, "labeler-a.csv"), "utf8");
    const manifestText = readFileSync(join(outDir, "sample.json"), "utf8");

    expect(csvA).not.toMatch(/,100,/);
    expect(manifestText).not.toMatch(/"100"/);
    expect(csvA).not.toMatch(/bps/);
    expect(manifestText).not.toMatch(/bps/);

    const csvB = readFileSync(join(outDir, "labeler-b.csv"), "utf8");
    for (const csv of [csvA, csvB]) {
      const [header, ...rowsFound] = csv.trim().split("\r\n");
      expect(header).toBe("finding_id,disclosure_id,finding_type,answer,reason,note");
      expect(rowsFound).toHaveLength(50);
      for (const row of rowsFound) {
        const parts = row.split(",");
        expect(parts).toHaveLength(6);
        expect(parts[0]).toMatch(/^finding-\d+$/);
        expect(parts[1]).toMatch(/^\d+$/);
        expect(parts[2]).toBe("S1");
        expect(parts.slice(3)).toEqual(["", "", ""]);
      }
    }
    const manifest = readManifest();
    expect(Object.keys(manifest).sort()).toEqual([
      "algorithm",
      "config_hash",
      "config_version",
      "eligible_findings",
      "findings",
      "format_version",
      "population_hash",
      "sample_size",
      "seed",
    ]);
    for (const finding of manifest.findings) {
      expect(Object.keys(finding).sort()).toEqual(["disclosure_id", "finding_id", "finding_type"]);
    }
  });
});
