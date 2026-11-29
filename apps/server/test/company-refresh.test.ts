/**
 * Company metadata kept up to date (#399): the disclosures of the days the latest reports were published and the
 * sector reading, then one update. KAP is replaced by functions that answer in the shape of `disclosures.ts` and
 * `sectors.ts`; expected values are written by hand from the fixtures.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshCompanyMetadata } from "../src/company-refresh.ts";
import { close, type Database, rows } from "../src/db.ts";
import type { Disclosure, DisclosureQuery } from "../src/disclosures.ts";
import type { CompanySector, SectorReading } from "../src/sectors.ts";
import { migrateStore } from "../src/store-schema.ts";
import { openStore, type Store } from "../src/zova.ts";
import { BANK, GENERAL, HOLDING, loadedDatabase } from "./fixtures/index.ts";

const disclosure = (id: number, oid: string, codes: string[], title: string): Disclosure => ({
  disclosure_id: id,
  disclosure_oid: `d-${id}`,
  published_at: "2026-08-17T19:05:18",
  stock_codes: codes,
  mkk_member_oid: oid,
  company_title: title,
  title: "Finansal Rapor",
  disclosure_class: "FR",
  year: 2026,
  quarter: 2,
  is_changed: null,
  related_disclosure_oid: null,
  is_late: false,
});
const sector = (oid: string, main: string, sub: string | null): CompanySector => ({
  mkk_member_oid: oid,
  stock_codes: "X",
  title: "X",
  main_sector_no: "1.",
  main_sector_name: main,
  main_sector_oid: `M-${main}`,
  sector_no: sub === null ? null : "1.1.",
  sector_name: sub,
  sector_oid: sub === null ? null : `S-${sub}`,
});

const DISCLOSURES = [
  disclosure(GENERAL.disclosureId, "a".repeat(32), ["TSTGN"], "TEST GENEL SANAYİ A.Ş."),
  disclosure(HOLDING.disclosureId, "b".repeat(32), ["TSTHD"], "IŞIK HOLDİNG A.Ş."),
  disclosure(BANK.disclosureId, "c".repeat(32), ["TSTBN"], "TEST BANKASI A.Ş."),
];
const READING: SectorReading = {
  id: 1,
  read_at: "2026-11-29T06:00:00.000Z",
  classification_id: "test",
  companies: [sector("a".repeat(32), "İMALAT", "ANA METAL SANAYİ"), sector("b".repeat(32), "MALİ KURULUŞLAR", null)],
};

let dir: string;
let store: Store;
let db: Database;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vigil-company-refresh-"));
  store = openStore(dir);
  migrateStore(store);
  db = await loadedDatabase();
});
afterEach(() => {
  close(db);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const metadata = async () =>
  rows(db, "SELECT company_code, mkk_member_oid, title, main_sector_name FROM companies ORDER BY company_code");

describe("refreshCompanyMetadata", () => {
  test("asks for the FR disclosures of the publication days, then fills member id, title and sector", async () => {
    const queries: DisclosureQuery[] = [];
    const u = await refreshCompanyMetadata(db, store, {
      listDisclosures: async (q) => {
        queries.push(q);
        return DISCLOSURES;
      },
      refreshSectors: async () => ({ reading: READING, fetched: true }),
    });
    // The fixtures were published 17, 18 and 19 August 2026 (Istanbul).
    expect(queries).toEqual([{ from: "2026-08-17", to: "2026-08-19", classes: ["FR"] }]);
    expect(u.rows).toHaveLength(3);
    expect(u.missing).toEqual([]);
    expect(u.without_sector).toEqual(["TSTBN"]);
    expect(u.sectors_read_at).toBe("2026-11-29T06:00:00.000Z");
    expect(await metadata()).toEqual([
      { company_code: "TSTBN", mkk_member_oid: "c".repeat(32), title: "TEST BANKASI A.Ş.", main_sector_name: null },
      {
        company_code: "TSTGN",
        mkk_member_oid: "a".repeat(32),
        title: "TEST GENEL SANAYİ A.Ş.",
        main_sector_name: "İMALAT",
      },
      {
        company_code: "TSTHD",
        mkk_member_oid: "b".repeat(32),
        title: "IŞIK HOLDİNG A.Ş.",
        main_sector_name: "MALİ KURULUŞLAR",
      },
    ]);
  });

  test("the update goes through the given write function, the KAP reads do not", async () => {
    const order: string[] = [];
    await refreshCompanyMetadata(db, store, {
      listDisclosures: async () => {
        order.push("disclosures");
        return DISCLOSURES;
      },
      refreshSectors: async () => {
        order.push("sectors");
        return { reading: READING, fetched: false };
      },
      write: async (name, fn) => {
        order.push(`write: ${name}`);
        return fn();
      },
    });
    expect(order).toEqual(["disclosures", "sectors", "write: update company metadata"]);
  });

  test("a KAP error writes nothing; what was there stays", async () => {
    const ok = {
      listDisclosures: async () => DISCLOSURES,
      refreshSectors: async () => ({ reading: READING, fetched: true }),
    };
    await refreshCompanyMetadata(db, store, ok);
    const before = await metadata();
    const down = () => Promise.reject(new Error("KAP is not answering"));
    await expect(refreshCompanyMetadata(db, store, { ...ok, listDisclosures: down })).rejects.toThrow("not answering");
    await expect(refreshCompanyMetadata(db, store, { ...ok, refreshSectors: down })).rejects.toThrow("not answering");
    expect(await metadata()).toEqual(before);
  });

  test("no reports: no disclosure request, nothing to update", async () => {
    await rows(db, "DELETE FROM facts");
    await rows(db, "DELETE FROM check_results");
    await rows(db, "DELETE FROM reports");
    let asked = false;
    const u = await refreshCompanyMetadata(db, store, {
      listDisclosures: async () => {
        asked = true;
        return [];
      },
      refreshSectors: async () => ({ reading: READING, fetched: false }),
    });
    expect(asked).toBe(false);
    expect(u.rows).toEqual([]);
  });
});

describe("reclassified companies (#37)", () => {
  const opts = (types = new Map<string, { type: "real_sector" | "financial" }>()) => ({
    listDisclosures: async () => DISCLOSURES,
    refreshSectors: async () => ({ reading: READING, fetched: false }),
    findings: { companyTypes: types },
  });

  test("the companies whose classification changed are listed, once", async () => {
    // Before: no company has a sector. After: TSTGN and TSTHD do; TSTBN has none and no reviewed type.
    expect((await refreshCompanyMetadata(db, store, opts())).reclassified).toEqual(["TSTGN", "TSTHD"]);
    expect((await refreshCompanyMetadata(db, store, opts())).reclassified).toEqual([]);
  });

  test("a company KAP does not classify is classified by its reviewed type once its member id is known", async () => {
    const types = new Map([["c".repeat(32), { type: "financial" as const }]]);
    expect((await refreshCompanyMetadata(db, store, opts(types))).reclassified).toEqual(["TSTBN", "TSTGN", "TSTHD"]);
  });
});
