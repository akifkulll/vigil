/**
 * Compute a report's findings after it is loaded (#210, processor #166) and store them with `writeFindings` (#185,
 * #186): S1 (`gross_margin_change`), S2 (`profit_cash_divergence`) and S3 (`restated_comparatives`), with every step
 * and every input's source (#72), under the configuration's `version` (#69, `config_versions` #187).
 *
 * A report is read from its own rows in DuckDB (`reports`, `facts`, `check_results`), so its findings always match the
 * stored report and can be recomputed for any loaded report without reading Zova again.
 *
 * **Blocking checks (decisions 0003, 0006; `docs/SCHEMA.md`).** A report produces no findings when:
 * - it has any failing blocking check in `check_results` (`severity = 'blocking' AND status = 'fail'`), known filing
 *   errors included; or
 * - it has values (`facts`) but no rows in `check_results` (it has not been checked).
 * Its findings under the configuration version are still written (as `[]`), so a report that had findings and later
 * becomes blocked (or fails a new threshold) loses them under that version.
 *
 * **Company type (decision 0017).** S1 and S2 need the company's classification: its KAP main sector in `companies`
 * (#399 keeps it current), or else its reviewed entry in `data/company-types.json` (#296). A company with neither gets
 * no S1 or S2 ("company type not classified"). When a classification changes, the company's findings are computed
 * again (`recomputeCompanyFindings`).
 */
import {
  type CompanyClassification,
  type CompanyTypeEntry,
  classifyCompany,
  detectCashProfitQualityDivergence,
  detectGrossMarginDeviation,
  detectRestatementTripwire,
  type IsoDate,
  loadCompanyTypes,
  type ParsedFiling,
  type ParsedFinancialFact,
  type PeriodType,
  type SignalObject,
  type StatementType,
  type VigilConfig,
} from "@vigil/core";
import { loadConfig, storeActiveConfig, storeConfigVersion } from "./config.ts";
import { type Database, rows } from "./db.ts";
import { type FindingsWrite, writeFindings } from "./findings-store.ts";

/** A loaded report and its check status, rebuilt from `reports`, `facts` and `check_results`. */
export interface LoadedReport {
  filing: ParsedFiling;
  /** The company's classification for the real-sector rule (decision 0017). */
  company: CompanyClassification;
  /** True when the report fails a blocking check, or has values without any check rows (`docs/SCHEMA.md`). */
  blocked: boolean;
}

/** Read a loaded report and its blocking status from DuckDB; null when the report is not loaded. */
export async function readLoadedFiling(
  db: Database,
  disclosureId: number,
  types?: ReadonlyMap<string, Pick<CompanyTypeEntry, "type">>,
): Promise<LoadedReport | null> {
  const id = BigInt(disclosureId);
  const [r] = await rows(
    db,
    `SELECT company_code, raw_ticker_group, year, quarter, consolidation_type, template_family, scale_unit,
       scale_multiplier::VARCHAR AS scale_multiplier, has_tms29_monetary_item, filepath,
       strftime(published_at, '%Y-%m-%dT%H:%M:%S') AS published_at
     FROM reports WHERE disclosure_id = $1`,
    [id],
  );
  if (r === undefined) return null;

  const factRows = await rows(
    db,
    `SELECT row_id, column_class, role_code, statement_type, label_tr, footnote_ref, period_type, period_label,
       strftime(period_start, '%Y-%m-%d') AS period_start, strftime(period_end, '%Y-%m-%d') AS period_end,
       is_comparative, raw_value::VARCHAR AS raw_value, scale_unit, scale_multiplier::VARCHAR AS scale_multiplier,
       normalized_value_tl::VARCHAR AS normalized_value_tl
     FROM facts WHERE disclosure_id = $1
     ORDER BY role_code, CAST(split_part(row_id, '-row-', 2) AS INTEGER),
       CAST(split_part(column_class, 'col-order-class-', 2) AS INTEGER), row_id, column_class`,
    [id],
  );

  const company_code = String(r.company_code);
  const raw_ticker_group = String(r.raw_ticker_group);
  const year = Number(r.year);
  const quarter = Number(r.quarter);
  const consolidation_type = String(r.consolidation_type);
  const template_family = String(r.template_family);
  const roleSet = new Set<string>();
  let period_start: IsoDate | null = null;
  let period_end: IsoDate | null = null;

  const facts: ParsedFinancialFact[] = factRows.map((f) => {
    const role_code = String(f.role_code);
    roleSet.add(role_code);
    const is_restated_comparative = Boolean(f.is_comparative);
    const start = f.period_start === null ? null : (String(f.period_start) as IsoDate);
    const end = f.period_end === null ? null : (String(f.period_end) as IsoDate);
    if (!is_restated_comparative && start !== null && end !== null) {
      if (period_start === null || start < period_start || (start === period_start && end < (period_end as IsoDate))) {
        period_start = start;
        period_end = end;
      }
    }
    return {
      company_code,
      raw_ticker_group,
      disclosure_id: disclosureId,
      year,
      quarter,
      consolidation_type,
      template_family,
      role_code,
      statement_type: String(f.statement_type) as StatementType,
      row_id: String(f.row_id),
      label_tr: String(f.label_tr),
      footnote_ref: f.footnote_ref === null ? null : String(f.footnote_ref),
      column_class: String(f.column_class),
      period_type: String(f.period_type) as PeriodType,
      period_label: String(f.period_label),
      is_restated_comparative,
      raw_value: BigInt(String(f.raw_value)),
      scale_unit: String(f.scale_unit),
      scale_multiplier: BigInt(String(f.scale_multiplier)),
      normalized_value_tl: BigInt(String(f.normalized_value_tl)),
      period_start: start,
      period_end: end,
    };
  });

  const [checkCounts] = await rows(
    db,
    `SELECT count(*) AS total,
       count(*) FILTER (severity = 'blocking' AND status = 'fail') AS blocking_failed
     FROM check_results WHERE disclosure_id = $1`,
    [id],
  );
  const totalChecks = Number(checkCounts?.total ?? 0);
  const blockingFailed = Number(checkCounts?.blocking_failed ?? 0);
  const blocked = blockingFailed > 0 || (facts.length > 0 && totalChecks === 0);

  const filepath = String(r.filepath);
  return {
    filing: {
      file_name: filepath.split(/[\\/]/).pop() ?? filepath,
      company_code,
      raw_ticker_group,
      disclosure_id: disclosureId,
      year,
      quarter,
      scale_unit: String(r.scale_unit),
      scale_multiplier: BigInt(String(r.scale_multiplier)),
      consolidation_type,
      template_family,
      role_codes: [...roleSet],
      has_tms29_monetary_item: Boolean(r.has_tms29_monetary_item),
      facts,
      published_at: r.published_at === null ? null : String(r.published_at),
      period_start,
      period_end,
      title_disagreements: 0,
      titles_without_text: 0,
    },
    blocked,
    company: await companyClassification(db, company_code, types),
  };
}

/** Run S1–S3 on one filing; returns the findings in rule order (S1, S2, S3). Empty when `blocked` is true. */
export function computeReportFindings(
  filing: ParsedFiling,
  config: VigilConfig,
  options: { blocked?: boolean; company: CompanyClassification },
): SignalObject[] {
  if (options.blocked) return [];
  return [
    detectGrossMarginDeviation(filing, config, options.company),
    detectCashProfitQualityDivergence(filing, config, options.company),
    detectRestatementTripwire(filing, config),
  ].filter((s): s is SignalObject => s !== null);
}

let reviewedTypes: ReadonlyMap<string, CompanyTypeEntry> | null = null;
/** The reviewed company types (`data/company-types.json`, #296), read once. */
export function companyTypes(): ReadonlyMap<string, CompanyTypeEntry> {
  reviewedTypes ??= loadCompanyTypes();
  return reviewedTypes;
}

/** A company's classification from its row in `companies` and the reviewed company types (decision 0017). */
export async function companyClassification(
  db: Database,
  companyCode: string,
  types: ReadonlyMap<string, Pick<CompanyTypeEntry, "type">> = companyTypes(),
): Promise<CompanyClassification> {
  const [c] = await rows(db, "SELECT main_sector_name, mkk_member_oid FROM companies WHERE company_code = $1", [
    companyCode,
  ]);
  if (c === undefined) return null;
  return classifyCompany(
    c.main_sector_name === null ? null : String(c.main_sector_name),
    c.mkk_member_oid === null ? null : String(c.mkk_member_oid),
    types,
  );
}

export interface FindingsRefreshOptions {
  /** Thresholds to run the rules with; defaults to the active configuration file (`config/vigil.json`, #69). */
  config?: VigilConfig;
  now?: Date;
  /** The reviewed company types; `data/company-types.json` by default (tests replace it). */
  companyTypes?: ReadonlyMap<string, Pick<CompanyTypeEntry, "type">>;
}

/**
 * Load (or use `options.config`) and store the configuration version in `config_versions` (#187) once.
 * Callers running over many reports (`loadInto`, `rebuildDatabase`) call this once and pass `storeConfig: false`.
 */
export async function prepareFindingsConfig(db: Database, options: FindingsRefreshOptions = {}): Promise<VigilConfig> {
  if (options.config !== undefined) {
    const text = JSON.stringify(options.config, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 2);
    await storeConfigVersion(db, text, options.config.version, { now: options.now });
    return options.config;
  }
  const config = loadConfig();
  await storeActiveConfig(db, { now: options.now });
  return config;
}

/**
 * Compute and store the findings of one loaded report under the configuration's `version` (#210).
 * A report that fails a blocking check (or has values without check rows) gets no findings. Returns null when the
 * report is not loaded.
 */
export async function computeAndStoreFindings(
  db: Database,
  disclosureId: number,
  options: FindingsRefreshOptions & { storeConfig?: boolean } = {},
): Promise<FindingsWrite | null> {
  const config =
    options.config !== undefined && options.storeConfig === false
      ? options.config
      : await prepareFindingsConfig(db, options);
  const loaded = await readLoadedFiling(db, disclosureId, options.companyTypes);
  if (loaded === null) return null;
  const signals = computeReportFindings(loaded.filing, config, { blocked: loaded.blocked, company: loaded.company });
  return writeFindings(db, [disclosureId], signals, { configVersion: config.version, now: options.now });
}

/**
 * Compute again the findings of every loaded report of these companies, after their classification changed (#37).
 * Returns the number of reports.
 */
export async function recomputeCompanyFindings(
  db: Database,
  companyCodes: readonly string[],
  options: FindingsRefreshOptions = {},
): Promise<number> {
  if (companyCodes.length === 0) return 0;
  const config = await prepareFindingsConfig(db, options);
  const ids = await rows(
    db,
    "SELECT disclosure_id FROM reports WHERE list_contains($1::VARCHAR[], company_code) ORDER BY disclosure_id",
    [JSON.stringify(companyCodes)],
  );
  for (const r of ids) {
    await computeAndStoreFindings(db, Number(r.disclosure_id), { ...options, config, storeConfig: false });
  }
  return ids.length;
}
