/**
 * Keep the company metadata (#189) up to date (#399): what `bun run companies` does, for the running server too.
 *
 * The financial-report disclosures of the days the companies' latest reports were published give each company its KAP
 * member id, codes and title (#163); the sector reading (#295, read again when a day old) gives its KAP sector by
 * member id (decision 0017). A KAP error is thrown before anything is written, so the metadata already there stays.
 *
 * S1 and S2 depend on the classification (#37), so the findings of every company whose classification changed are
 * computed again in the same write.
 */
import { classifyCompany } from "@vigil/core";
import { type CompanyUpdate, latestReports, publicationRange, updateCompanies } from "./companies.ts";
import { type Database, rows } from "./db.ts";
import { type Disclosure, type DisclosureQuery, type ListOptions, listDisclosures } from "./disclosures.ts";
import type { KapClient } from "./kap.ts";
import { companyTypes, type FindingsRefreshOptions, recomputeCompanyFindings } from "./report-findings.ts";
import { refreshSectors } from "./sectors.ts";
import type { Store } from "./zova.ts";

export interface CompanyRefreshOptions {
  kap?: KapClient;
  now?: () => Date;
  /** Replaceable in tests. */
  listDisclosures?: (query: DisclosureQuery, options: ListOptions) => Promise<Disclosure[]>;
  /** Replaceable in tests. */
  refreshSectors?: typeof refreshSectors;
  /**
   * Runs the database write. The server passes its write queue, so the KAP reads (which can take minutes with the
   * polite-access spacing, #199) do not hold up other writes; only the update waits its turn.
   */
  write?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  /** For computing the findings again; the active configuration and the reviewed company types by default. */
  findings?: FindingsRefreshOptions;
}

export interface CompanyRefresh extends CompanyUpdate {
  /** When the sector reading used was read (UTC ISO). */
  sectors_read_at: string;
  /** Companies whose classification for the real-sector rule changed; their findings were computed again. */
  reclassified: string[];
}

/** Each company's classification for the real-sector rule, as text, so two readings can be compared. */
async function classifications(db: Database, options: FindingsRefreshOptions): Promise<Map<string, string>> {
  const types = options.companyTypes ?? companyTypes();
  const out = new Map<string, string>();
  for (const c of await rows(db, "SELECT company_code, main_sector_name, mkk_member_oid FROM companies")) {
    const k = classifyCompany(
      c.main_sector_name === null ? null : String(c.main_sector_name),
      c.mkk_member_oid === null ? null : String(c.mkk_member_oid),
      types,
    );
    out.set(String(c.company_code), JSON.stringify(k));
  }
  return out;
}

/**
 * Read the disclosures and the sector reading, then write every company's metadata in one transaction. Callers that
 * share the database with other writers run it through their write queue.
 */
export async function refreshCompanyMetadata(
  db: Database,
  store: Store,
  options: CompanyRefreshOptions = {},
): Promise<CompanyRefresh> {
  const list = options.listDisclosures ?? listDisclosures;
  const sectors = options.refreshSectors ?? refreshSectors;
  const range = publicationRange(await latestReports(db));
  // Both reads come first: a KAP error leaves the database as it was.
  const disclosures =
    range === null ? [] : await list({ ...range, classes: ["FR"] }, { kap: options.kap, now: options.now });
  const { reading } = await sectors(store, { kap: options.kap, now: options.now });
  const write = options.write ?? ((_name, fn) => fn());
  const findings = options.findings ?? {};
  return write("update company metadata", async () => {
    const before = await classifications(db, findings);
    const update = await updateCompanies(db, disclosures, reading);
    const after = await classifications(db, findings);
    const reclassified = [...after].filter(([code, k]) => before.get(code) !== k).map(([code]) => code);
    await recomputeCompanyFindings(db, reclassified.sort(), findings);
    return { ...update, sectors_read_at: reading.read_at, reclassified };
  });
}
