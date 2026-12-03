/**
 * In-place upgrade keeps user data (#270, #89, decision 0009):
 * Stages an older data directory (Zova format 11 archive with 5 raw files, pre-versioning DuckDB with
 * an existing report, and user vigil.settings.json), starts the current Vigil server against it, and
 * verifies that the archive, DuckDB rows, and settings survive intact with a byte-for-byte Zova backup.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import type { Settings } from "@vigil/api-types";
import { formatVersion, probeFormat } from "zova-js";
import { rows } from "../src/db.ts";
import { CURRENT_VERSION, schemaVersion } from "../src/migrate.ts";
import { startServer } from "../src/server.ts";
import { STORE_MIGRATIONS, storeSchemaVersion } from "../src/store-schema.ts";
import { backupPath, STORE_FILE } from "../src/zova.ts";

const REPO_ROOT = join(import.meta.dir, "../../..");
const OLD_ZOVA = join(import.meta.dir, "fixtures", "zova", "format-11.zova");

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "vigil-in-place-upgrade-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

async function stageOldDataDir(dir: string) {
  // 1. Old Zova archive (format 11, store schema v3, 5 raw files)
  copyFileSync(OLD_ZOVA, join(dir, STORE_FILE));

  // 2. Old pre-versioning DuckDB database with an existing report
  const dbPath = join(dir, "vigil.duckdb");
  const instance = await DuckDBInstance.create(dbPath);
  const con = await instance.connect();
  try {
    await con.run(`
      CREATE TABLE companies (company_code VARCHAR PRIMARY KEY);
      CREATE TABLE reports (
        disclosure_id BIGINT PRIMARY KEY, company_code VARCHAR NOT NULL, raw_ticker_group VARCHAR NOT NULL,
        year INTEGER NOT NULL, quarter INTEGER NOT NULL, consolidation_type VARCHAR NOT NULL,
        template_family VARCHAR NOT NULL, scale_unit VARCHAR NOT NULL, scale_multiplier BIGINT NOT NULL,
        has_tms29_monetary_item BOOLEAN NOT NULL, filepath VARCHAR NOT NULL, fact_count INTEGER NOT NULL,
        loaded_at TIMESTAMP NOT NULL
      );
      INSERT INTO companies VALUES ('KATMR');
      INSERT INTO reports VALUES (
        1651411, 'KATMR', 'KATMR', 2026, 2, 'consolidated', 'general', 'TL', 1, true, 'x.xls', 10, now()::TIMESTAMP
      );
    `);
  } finally {
    con.closeSync();
    instance.closeSync();
  }

  // 3. Existing user settings
  writeFileSync(
    join(dir, "vigil.settings.json"),
    JSON.stringify({
      data_dir: dir,
      quarters: ["2025-4", "2026-2"],
      llm: { provider: "ollama", model: "qwen3:8b", base_url: "http://127.0.0.1:11434", api_key: null },
    }),
  );
}

describe("in-place upgrade keeps user data (#270)", () => {
  test("upgrading an old data directory preserves Zova objects, DuckDB rows, settings, and backup across restarts", async () => {
    await stageOldDataDir(dataDir);
    const zovaFile = join(dataDir, STORE_FILE);
    expect(probeFormat(zovaFile)).toEqual({ formatVersion: 11, compatibility: "migratable" });

    const logs: string[] = [];
    const server1 = await startServer({
      dataDir,
      port: 0,
      collect: false,
      refreshCompanies: null,
      log: (_level, message) => logs.push(message),
    });

    try {
      // Server answers ready and logged the format upgrade
      const ready = await fetch(`${server1.url}/v1/ready`);
      expect(ready.status).toBe(200);
      expect(logs.some((m) => m.includes("Upgraded the archive from Zova format 11"))).toBe(true);

      // Zova archive upgraded to current format, store migrations applied, all 5 raw files readable & SHA-256 intact
      const latestStoreVersion = STORE_MIGRATIONS.at(-1)?.version;
      expect(latestStoreVersion).toBeDefined();
      expect(storeSchemaVersion(server1.store)).toBe(latestStoreVersion as number);
      const rawFiles = server1.store.query("SELECT object_id, size_bytes FROM raw_files ORDER BY rowid");
      expect(rawFiles).toHaveLength(5);
      for (const f of rawFiles) {
        const bytes = server1.store.getObject(String(f.object_id));
        expect(sha256(bytes)).toBe(String(f.object_id));
        expect(BigInt(bytes.length)).toBe(f.size_bytes as bigint);
      }

      // Old Zova file is preserved byte-for-byte as a backup
      const backup = backupPath(zovaFile, 11);
      expect(existsSync(backup)).toBe(true);
      expect(readFileSync(backup)).toEqual(readFileSync(OLD_ZOVA));

      // Wait for any pending archive events to finish processing before checking final DuckDB state
      await server1.processed();

      // DuckDB migrated to current schema version and kept the pre-existing report row intact
      expect(await schemaVersion(server1.db.con)).toBe(CURRENT_VERSION);
      const reports = await rows(server1.db, "SELECT disclosure_id, company_code FROM reports ORDER BY disclosure_id");
      expect(reports).toContainEqual({ disclosure_id: 1651411n, company_code: "KATMR" });
      const reportCountAfterFirstBoot = BigInt(reports.length);

      // Settings survived intact through the API
      const settingsRes = await fetch(`${server1.url}/v1/settings`);
      expect(settingsRes.status).toBe(200);
      const settings = (await settingsRes.json()) as Settings;
      expect(settings.quarters).toEqual(["2025-4", "2026-2"]);
      expect(settings.llm).toEqual({
        provider: "ollama",
        model: "qwen3:8b",
        base_url: "http://127.0.0.1:11434",
        api_key_set: false,
      });

      const stopResult = await server1.stop();
      expect(stopResult.clean).toBe(true);

      // Zova file on disk is now current format
      expect(probeFormat(zovaFile)).toEqual({ formatVersion: Number(formatVersion), compatibility: "current" });

      // Second boot after upgrade: no second migration, archive and DuckDB rows remain intact
      const logs2: string[] = [];
      const server2 = await startServer({
        dataDir,
        port: 0,
        collect: false,
        refreshCompanies: null,
        log: (_level, message) => logs2.push(message),
      });
      try {
        await server2.processed();
        expect(logs2.some((m) => m.includes("Upgraded the archive"))).toBe(false);
        expect(server2.store.query("SELECT count(*) AS n FROM raw_files")).toEqual([{ n: 5n }]);
        expect(await rows(server2.db, "SELECT count(*) AS n FROM reports")).toEqual([{ n: reportCountAfterFirstBoot }]);
      } finally {
        await server2.stop();
      }
    } finally {
      await server1.stop();
    }
  });

  test("docker-compose.yml persists /data in one named volume and docs/upgrade.md documents safe upgrade steps", () => {
    const compose = readFileSync(join(REPO_ROOT, "docker-compose.yml"), "utf8");
    expect(compose).toContain("vigil-data:/data");
    expect(compose).toContain("VIGIL_DATA_DIR=/data");

    const guide = readFileSync(join(REPO_ROOT, "docs", "upgrade.md"), "utf8");
    expect(guide).toContain("docker compose pull");
    expect(guide).toContain("docker compose up -d");
    expect(guide).toContain("-v");
    expect(guide).toContain(".bak");
    expect(guide).toContain("vigil.duckdb");
    expect(guide).toContain("running");
  });
});
