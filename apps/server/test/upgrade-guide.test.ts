/**
 * Updating Vigil keeps the archive (#270), tested apart from its author (CONTRIBUTING rule 5). Written from the issue
 * ("start an old version with data, upgrade, data is intact") and from the steps of `docs/upgrade.md`, which are
 * followed here as a user would: upgrade, restart, and roll back (delete `vigil.duckdb`, restore the `.bak`).
 * The old data directory is a Zova format-11 archive (zova-js 1.0.0, `fixtures/zova/make-format-11.ts`) with the
 * fixture filings, and a settings file with a saved API key.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import type { Settings } from "@vigil/api-types";
import { probeFormat } from "zova-js";
import { rows } from "../src/db.ts";
import { migrate, SchemaError } from "../src/migrate.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { startServer, type VigilServer } from "../src/server.ts";
import { backupPath, STORE_FILE } from "../src/zova.ts";

const FIXTURES = join(import.meta.dir, "fixtures", "zova");
const OLD = join(FIXTURES, "format-11.zova");
const GUIDE = readFileSync(join(import.meta.dir, "..", "..", "..", "docs", "upgrade.md"), "utf8").replace(
  /\r\n/g,
  "\n",
);
const KEY = "sk-test-upgrade-0000";

let dir: string;
const zova = () => join(dir, STORE_FILE);
const duckdb = () => join(dir, "vigil.duckdb");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigil-upgrade-guide-"));
  copyFileSync(OLD, zova());
  writeFileSync(
    join(dir, "vigil.settings.json"),
    JSON.stringify({
      data_dir: dir,
      quarters: ["2026-2"],
      llm: { provider: "anthropic", model: "claude-haiku-5-5", base_url: null, api_key: KEY },
    }),
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function boot(): Promise<VigilServer> {
  const server = await startServer({ dataDir: dir, port: 0, collect: false, refreshCompanies: null, log: () => {} });
  await server.processed();
  return server;
}

/** What the archive holds, and what DuckDB was loaded with: the data a user would lose. */
async function snapshot(server: VigilServer) {
  const files = server.store
    .query("SELECT object_id, disclosure_id, file_name FROM raw_files ORDER BY object_id")
    .map((r) => [String(r.object_id), Number(r.disclosure_id), String(r.file_name)]);
  const objects = files.map(([id]) => Buffer.from(server.store.getObject(String(id))).toString("base64"));
  const reports = (await rows(server.db, "SELECT disclosure_id FROM reports ORDER BY disclosure_id")).map((r) =>
    Number(r.disclosure_id),
  );
  const facts = Number((await rows(server.db, "SELECT count(*) AS n FROM facts"))[0]?.n);
  return { files, objects, reports, facts };
}

describe("upgrading an old installation", () => {
  test("the archive, the loaded reports and the settings are all there afterwards", async () => {
    const server = await boot();
    try {
      const s = await snapshot(server);
      // Every file of the old archive is still there, and every filing in it is loaded. The fixture's
      // TSTBG_9000099 is a 200 KB block of bytes, not a filing: kept in the archive, never a report.
      expect(s.files.length).toBeGreaterThanOrEqual(4);
      const disclosures = [...new Set(s.files.map((f) => Number(f[1])))]
        .filter((id) => id !== 9000099)
        .sort((a, b) => a - b);
      expect(disclosures).toHaveLength(3);
      expect(s.reports).toEqual(disclosures);
      expect(s.files.some((f) => f[1] === 9000099)).toBe(true);
      expect(s.facts).toBeGreaterThan(0);

      const settings = (await (await fetch(`${server.url}/v1/settings`)).json()) as Settings;
      expect(settings.quarters).toEqual(["2026-2"]);
      expect(settings.llm).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", api_key_set: true });
    } finally {
      await server.stop();
    }
    // The saved key is still on disk, and was never sent back.
    expect(JSON.parse(readFileSync(join(dir, "vigil.settings.json"), "utf8")).llm.api_key).toBe(KEY);
  });

  test("the backup is the old file, named as the guide says, and a restart leaves it alone", async () => {
    await (await boot()).stop();
    const bak = backupPath(zova(), 11);
    expect(basename(bak)).toBe("vigil.zova.format-11.bak");
    expect(GUIDE).toContain("vigil.zova.format-<old>.bak");
    expect(readFileSync(bak)).toEqual(readFileSync(OLD));
    const before = statSync(bak).mtimeMs;

    const again = await boot();
    const s = await snapshot(again);
    await again.stop();
    expect(statSync(bak).mtimeMs).toBe(before);
    expect(readdirSync(dir).filter((f) => f.endsWith(".bak"))).toEqual([basename(bak)]);
    expect(s.reports.length).toBeGreaterThan(0);
  });

  test("an archive that cannot be upgraded is left as it was, and the server does not start on it", async () => {
    copyFileSync(join(FIXTURES, "format-11-missing-object.zova"), zova());
    const old = readFileSync(zova());
    await expect(boot()).rejects.toThrow();
    expect(readFileSync(zova())).toEqual(old);
    expect(probeFormat(zova()).formatVersion).toBe(11);
  });
});

describe("rolling back, step by step as docs/upgrade.md says", () => {
  test("an older Vigil refuses the upgraded database, which is why step 3 deletes it", async () => {
    await (await boot()).stop();
    const instance = await DuckDBInstance.create(duckdb());
    const con = await instance.connect();
    try {
      // An older Vigil knows one migration less.
      const older = migrate(con, MIGRATIONS.slice(0, -1));
      await expect(older).rejects.toThrow(SchemaError);
      await expect(migrate(con, MIGRATIONS.slice(0, -1))).rejects.toThrow(/newer than this Vigil/);
    } finally {
      con.closeSync();
      instance.closeSync();
    }
  });

  test("delete vigil.duckdb, restore the .bak: the old archive is back, and the data loads again from it", async () => {
    const first = await boot();
    const upgraded = await snapshot(first);
    await first.stop();

    // Step 3 and 4 of the guide.
    rmSync(duckdb(), { force: true });
    rmSync(`${duckdb()}.wal`, { force: true });
    copyFileSync(backupPath(zova(), 11), zova());
    expect(readFileSync(zova())).toEqual(readFileSync(OLD));
    expect(existsSync(duckdb())).toBe(false);

    // Step 5: start again. This Vigil upgrades once more; an older one would open the format-11 file as it is.
    const second = await boot();
    try {
      const restored = await snapshot(second);
      expect(restored.files).toEqual(upgraded.files);
      expect(restored.objects).toEqual(upgraded.objects);
      // "DuckDB is rebuilt from the Zova archive" (guide, step 3).
      expect(restored.reports).toEqual(upgraded.reports);
      expect(restored.facts).toBe(upgraded.facts);
    } finally {
      await second.stop();
    }
  });
});

describe("the guide", () => {
  test("never tells the user to delete the data volume, and warns against -v in both languages", () => {
    const commands = [...GUIDE.matchAll(/```(?:bash|sh|powershell)?\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
    for (const c of commands) expect(c).not.toMatch(/down\s+-v|volume\s+rm|rm\s+-rf/);
    expect(GUIDE.match(/docker compose down -v/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("the upgrade is pull, then up", () => {
    const commands = [...GUIDE.matchAll(/```(?:bash|sh|powershell)?\n([\s\S]*?)```/g)]
      .map((m) => m[1] ?? "")
      .join("\n");
    expect(commands.indexOf("docker compose pull")).toBeGreaterThanOrEqual(0);
    expect(commands.indexOf("docker compose up -d")).toBeGreaterThan(commands.indexOf("docker compose pull"));
  });

  test("the status it tells the user to wait for is what docker compose ps shows: both services healthy", () => {
    const root = join(import.meta.dir, "..", "..", "..");
    const compose = Bun.YAML.parse(readFileSync(join(root, "docker-compose.yml"), "utf8")) as {
      services: Record<string, { healthcheck?: unknown; build?: { dockerfile?: string } }>;
    };
    for (const [name, service] of Object.entries(compose.services)) {
      // A healthcheck in the compose file, or the one built into the image.
      const dockerfile = service.build?.dockerfile;
      const inImage = dockerfile !== undefined && /^HEALTHCHECK /m.test(readFileSync(join(root, dockerfile), "utf8"));
      expect([name, service.healthcheck !== undefined || inImage]).toEqual([name, true]);
    }
    expect(GUIDE).toContain("Once both `server` and `web` report `healthy`");
    expect(GUIDE).toContain("Her iki servis (`server` ve `web`) `healthy`");
  });
});
