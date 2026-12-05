/**
 * Fixture API server for Playwright E2E tests (#259): starts the real Vigil server (`apps/server`) against a
 * temporary data directory seeded with the hand-checked KATMR 2026/2 golden filing, company metadata, computed
 * metrics, and its S1 finding. Shuts down and cleans up its temp folder on SIGINT/SIGTERM.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectGrossMarginDeviation } from "../../../packages/core/src/signals.ts";
import { katmrFromGolden } from "../../../packages/core/test/helpers.ts";
import { loadConfig } from "../../server/src/config.ts";
import { loadFiling, rows } from "../../server/src/db.ts";
import { writeFindings } from "../../server/src/findings-store.ts";
import { computeAndStore } from "../../server/src/report-metrics.ts";
import { startServer } from "../../server/src/server.ts";

const port = Number(process.env.VIGIL_E2E_API_PORT ?? "8787");
const dataDir = mkdtempSync(join(tmpdir(), "vigil-e2e-"));

const server = await startServer({
  dataDir,
  port,
  host: "127.0.0.1",
  collect: false,
});

const STATEMENT_TYPE_MAP: Record<string, "BALANCE_SHEET" | "INCOME_STATEMENT" | "CASH_FLOW_INDIRECT"> = {
  balance_sheet: "BALANCE_SHEET",
  income_statement: "INCOME_STATEMENT",
  cash_flow: "CASH_FLOW_INDIRECT",
};

const rawKatmr = katmrFromGolden();
const katmr = {
  ...rawKatmr,
  facts: rawKatmr.facts.map((f) => ({
    ...f,
    statement_type: STATEMENT_TYPE_MAP[f.statement_type] ?? f.statement_type,
  })),
};
const config = loadConfig();

await loadFiling(server.db, katmr);
await rows(
  server.db,
  `UPDATE companies
   SET title = 'KATMERCİLER ARAÇ ÜSTÜ EKİPMAN SANAYİ VE TİCARET A.Ş.',
       main_sector_name = 'İMALAT',
       sector_name = 'OTOMOTİV',
       search_key = 'katmr katmerciler arac ustu ekipman sanayi ve ticaret a s'
   WHERE company_code = 'KATMR'`,
);
await computeAndStore(server.db, katmr.disclosure_id);

const s1 = detectGrossMarginDeviation(katmr, config, { source: "kap_sector", main_sector: "İMALAT" });
if (s1 === null) throw new Error("Expected KATMR 2026/2 golden filing to produce an S1 finding.");
await writeFindings(server.db, [katmr.disclosure_id], [s1], { configVersion: config.version });

console.log(`Vigil E2E fixture server ready at ${server.url}`);

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  try {
    await server.stop({ timeoutMs: 5_000 });
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    process.exit(0);
  }
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
