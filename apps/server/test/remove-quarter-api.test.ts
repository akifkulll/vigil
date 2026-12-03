/**
 * Removing a quarter (#191), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: delete the
 * quarter's raw files from Zova and its rows from DuckDB, report how much space was freed; done when removing a
 * quarter leaves no files or rows for it. Run through the API (`DELETE /v1/quarters/{quarter}`, `GET /v1/storage`)
 * on synthetic filings (#194): two in 2026/2, one in 2026/1 whose file has the same bytes as one of 2026/2, so the
 * Zova object is shared and must stay.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ErrorResponse, QuarterRemoved, StorageSummary } from "@vigil/api-types";
import type { Hono } from "hono";
import { createApp } from "../src/api/app.ts";
import { storageRoutes } from "../src/api/storage.ts";
import { close, type Database, rows } from "../src/db.ts";
import { chooseQuarters } from "../src/quarter-downloads.ts";
import { filesByQuarter, storeRawFile } from "../src/raw-files.ts";
import { migrateStore } from "../src/store-schema.ts";
import { memoryStore, type Store } from "../src/zova.ts";
import { harnessDatabase } from "./api-harness.ts";
import { BANK, type FixtureFiling, fileName, GENERAL, kapHtml } from "./fixtures/index.ts";

/** A 2026/1 filing; its stored file has GENERAL's bytes, so both quarters point at one Zova object. */
const EARLIER: FixtureFiling = { ...GENERAL, disclosureId: 9_000_009, quarter: 1 };
const REMOVED = [GENERAL, BANK];
const KEPT = [EARLIER];
const KEY = "sk-test-remove-quarter";

let dir: string;
let raw: string;
let settingsPath: string;
let store: Store;
let db: Database;
let app: Hono;
const bytesOf = (f: FixtureFiling) => new TextEncoder().encode(kapHtml(f === EARLIER ? GENERAL : f));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vigil-remove-quarter-"));
  raw = join(dir, "raw");
  settingsPath = join(dir, "vigil.settings.json");
  writeFileSync(
    settingsPath,
    JSON.stringify({
      data_dir: dir,
      quarters: ["2026-1", "2026-2"],
      llm: { provider: "anthropic", model: "claude-haiku-5-5", base_url: null, api_key: KEY },
    }),
  );
  store = memoryStore();
  migrateStore(store);
  for (const f of [...REMOVED, ...KEPT]) {
    storeRawFile(store, bytesOf(f), { fileName: fileName(f), sourceUrl: "https://www.kap.org.tr/test" });
    // The extracted copy that `bun run download` leaves in data/raw.
    mkdirSync(join(raw, `${f.year}_${f.quarter}`), { recursive: true });
    writeFileSync(join(raw, `${f.year}_${f.quarter}`, fileName(f)), bytesOf(f));
  }
  db = await harnessDatabase([...REMOVED, ...KEPT]);
  app = createApp({ routes: [storageRoutes({ store, db, rawDir: raw, settingsPath, freeBytes: () => 1 })] });
});
afterEach(() => {
  close(db);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const remove = async (quarter: string) => {
  const r = await app.fetch(new Request(`http://127.0.0.1/v1/quarters/${quarter}`, { method: "DELETE" }));
  return { status: r.status, body: (await r.json()) as QuarterRemoved & Partial<ErrorResponse> };
};
const storage = async () =>
  (await (await app.fetch(new Request("http://127.0.0.1/v1/storage"))).json()) as StorageSummary;
const ids = (fs: FixtureFiling[]) => fs.map((f) => f.disclosureId);

/** Every DuckDB table with a `disclosure_id` column, and how many of its rows belong to `disclosures`. */
async function rowsOf(disclosures: number[]): Promise<Record<string, number>> {
  const tables = await rows(
    db,
    "SELECT DISTINCT table_name FROM information_schema.columns WHERE column_name = 'disclosure_id' AND table_schema = 'main'",
  );
  const out: Record<string, number> = {};
  for (const t of tables) {
    const name = String(t.table_name);
    const [r] = await rows(db, `SELECT count(*) AS n FROM ${name} WHERE disclosure_id IN (${disclosures.join(", ")})`);
    out[name] = Number(r?.n);
  }
  return out;
}

describe("before: the quarter is there", () => {
  test("its files, reports and derived rows exist, so the test below means something", async () => {
    expect(filesByQuarter(store, 2026, 2)).toHaveLength(2);
    const before = await rowsOf(ids(REMOVED));
    for (const table of ["reports", "facts", "check_results"]) expect(before[table]).toBeGreaterThan(0);
    expect((await storage()).quarters.map((q) => q.quarter)).toContain("2026-2");
  });
});

describe("removing 2026/2", () => {
  test("answers what was removed, and the space freed is the bytes of the objects no one else uses", async () => {
    const shared = bytesOf(GENERAL).length;
    const own = bytesOf(BANK).length;
    const rawCopies = bytesOf(GENERAL).length + bytesOf(BANK).length;
    const r = await remove("2026-2");
    expect(r.status).toBe(200);
    expect(r.body.quarter).toBe("2026-2");
    expect(r.body.removed_files).toBe(2);
    expect(r.body.removed_reports).toBe(2);
    // The extracted copies go, and of the archive only BANK's object: GENERAL's bytes are still 2026/1's file.
    expect(r.body.freed_bytes).toBe(own + rawCopies);
    expect(r.body.freed_bytes).toBeLessThan(own + shared + rawCopies);
  });

  test("leaves no file of it in Zova and no row of it in DuckDB", async () => {
    await remove("2026-2");
    expect(filesByQuarter(store, 2026, 2)).toEqual([]);
    expect(store.query("SELECT count(*) AS n FROM quarter_downloads WHERE year = 2026 AND quarter = 2")).toEqual([
      { n: 0n },
    ]);
    const left = await rowsOf(ids(REMOVED));
    expect(Object.values(left).every((n) => n === 0)).toBe(true);
    expect(Object.keys(left)).toContain("reports");
    // No finding anywhere still reads a value from it.
    const [inputs] = await rows(
      db,
      `SELECT count(*) AS n FROM finding_inputs WHERE document_id IN (${ids(REMOVED)
        .map((i) => `'${i}'`)
        .join(", ")})`,
    );
    expect(Number(inputs?.n)).toBe(0);
    expect(existsSync(join(raw, "2026_2"))).toBe(false);
  });

  test("the other quarter keeps its file, its bytes and its rows", async () => {
    await remove("2026-2");
    const [file] = filesByQuarter(store, 2026, 1);
    expect(file?.disclosure_id).toBe(EARLIER.disclosureId);
    expect(new TextDecoder().decode(store.getObject(String(file?.object_id)))).toBe(kapHtml(GENERAL));
    expect((await rowsOf(ids(KEPT))).reports).toBe(1);
    expect(existsSync(join(raw, "2026_1", fileName(EARLIER)))).toBe(true);
  });

  test("the storage list and the settings no longer have it; the rest of the settings is untouched", async () => {
    await remove("2026-2");
    expect((await storage()).quarters.map((q) => q.quarter)).toEqual(["2026-1"]);
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(settings.quarters).toEqual(["2026-1"]);
    expect(settings.llm.api_key).toBe(KEY);
  });

  test("removing it again removes nothing and frees nothing", async () => {
    await remove("2026-2");
    const again = await remove("2026-2");
    expect(again.status).toBe(200);
    expect([again.body.removed_files, again.body.removed_reports, again.body.freed_bytes]).toEqual([0, 0, 0]);
  });
});

describe("what is refused", () => {
  test("a quarter still waiting to download is not removed (409), and nothing is touched", async () => {
    chooseQuarters(store, [{ year: 2026, quarter: 2 }]);
    // chooseQuarters adds a pending row only for quarters not chosen before; make sure 2026/2 is pending.
    store.run("UPDATE quarter_downloads SET status = 'pending' WHERE year = 2026 AND quarter = 2");
    const r = await remove("2026-2");
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe("conflict");
    expect(filesByQuarter(store, 2026, 2)).toHaveLength(2);
    expect((await rowsOf(ids(REMOVED))).reports).toBe(2);
  });

  test.each(["2026-5", "2026", "x"])("%s is not a quarter (400)", async (q) => {
    const r = await remove(q);
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe("invalid_request");
  });
});
