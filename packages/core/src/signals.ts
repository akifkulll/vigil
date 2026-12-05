/**
 * Rule-based findings (prototype, docs/VIGIL.md §9). Code names S1-S3; user-facing text calls them findings
 * ("bulgu"), never signals (docs/legal.md). Thresholds are prototype values pending the Phase 2 decisions.
 */
import type { CompanyType, CompanyTypeEntry } from "./company-types.ts";
import type { VigilConfig } from "./config.ts";
import type { ParsedFiling, ParsedFinancialFact } from "./parser.ts";
import { type Calculation, readValue } from "./provenance.ts";
import { canonicalFact, defaultRowMaps, resolveRows } from "./row-map.ts";
import { pyRound } from "./text.ts";

/**
 * KAP's main sector for banks, insurers, brokerages, investment trusts and every holding and investment company
 * (decision 0017). Its companies get no real-sector findings; holdings wait for their own methodology (#95).
 */
export const FINANCIAL_MAIN_SECTOR = "MALİ KURULUŞLAR";

/**
 * What a company is, for the real-sector rule (decision 0017): its KAP main sector, matched by `mkkMemberOid`; for a
 * company KAP does not classify, its entry in `data/company-types.json` (#296); null when it has neither.
 */
export type CompanyClassification =
  | { source: "kap_sector"; main_sector: string }
  | { source: "company_types"; type: CompanyType }
  | null;

/** The classification of a company from its KAP main sector, or else its reviewed company-types entry. */
export function classifyCompany(
  mainSector: string | null,
  mkkMemberOid: string | null,
  types: ReadonlyMap<string, Pick<CompanyTypeEntry, "type">>,
): CompanyClassification {
  if (mainSector !== null && mainSector.trim() !== "") return { source: "kap_sector", main_sector: mainSector.trim() };
  const entry = mkkMemberOid === null ? undefined : types.get(mkkMemberOid);
  return entry === undefined ? null : { source: "company_types", type: entry.type };
}

export interface EvidenceItem {
  metric: string;
  label_tr: string;
  row_id: string;
  disclosure_id: number;
  column_class: string;
  period_label: string;
  raw_value: bigint;
  scale_unit: string;
  normalized_value_tl: bigint;
}

export interface SignalObject {
  signal_id: string;
  company_code: string;
  raw_ticker_group: string;
  period: string;
  disclosure_id: number;
  signal_type: "GROSS_MARGIN_DEVIATION" | "CASH_PROFIT_QUALITY_DIVERGENCE" | "RETROSPECTIVE_RESTATEMENT_TRIPWIRE";
  neutral_title: string;
  severity_rank_score: number;
  summary_metrics: Record<string, number | bigint | boolean | string>;
  evidence_chain: EvidenceItem[];
  formula: string;
  /** Every value the finding uses with its source, and the steps from them to the result (#72, `docs/API.md`). */
  calculation: Calculation;
  llm_constraints: { allow_price_commentary: boolean; allow_external_causal_claims: boolean };
}

/** A rule's definition: its methodology page and the configuration version it ran under (#69). */
function definition(id: string, config: VigilConfig): Calculation["definition"] {
  return { id, version: config.version, url: `/methodology/${id}` };
}

const LLM_CONSTRAINTS = { allow_price_commentary: false, allow_external_causal_claims: false } as const;
const INCOME_ROLES = ["310003", "310000", "310002"] as const;
const CASH_FLOW_ROLES = ["520003", "510011"] as const;

const abs = (n: bigint) => (n < 0n ? -n : n);

/**
 * Whether a filing is eligible for real-sector findings (decision 0017): the general template, a company that is not
 * financial by its KAP main sector or its reviewed type, and financial-sector revenue (row 6) and cost (row 17) each at
 * most the configured share of commercial revenue. The reason says why not, for the finding page.
 */
export function isRealSectorFiling(
  filing: ParsedFiling,
  config: VigilConfig,
  company: CompanyClassification,
): [boolean, string] {
  if (filing.template_family !== "general") return [false, `template_family=${filing.template_family}`];
  if (company === null) return [false, "company type not classified"];
  if (company.source === "kap_sector" && company.main_sector === FINANCIAL_MAIN_SECTOR) {
    return [false, `KAP main sector: ${FINANCIAL_MAIN_SECTOR}`];
  }
  if (company.source === "company_types" && company.type !== "real_sector") {
    return [false, `company type: ${company.type}`];
  }

  // Financial-sector revenue or cost above the configured share of commercial revenue.
  const maxShare = config.real_sector.max_financial_row_share_of_revenue;
  // By canonical item, not row number (#408); the reasons keep the 2026/2 row numbers they have always named.
  const rows = resolveRows(filing, defaultRowMaps());
  for (const role of INCOME_ROLES) {
    const get = (item: string) => canonicalFact(filing, rows, item, "col-order-class-4", [role]);
    const rev = get("revenue");
    const finRev = get("finance_sector_revenue");
    const finCost = get("finance_sector_cost");
    // As in the original implementation: the threshold share * revenue is a double; values stay below 2^53.
    const revVal = rev ? Number(abs(rev.normalized_value_tl)) : 0;
    const material = (f: ParsedFinancialFact) => revVal === 0 || Number(abs(f.normalized_value_tl)) > maxShare * revVal;
    if (finRev && abs(finRev.normalized_value_tl) > 0n && material(finRev)) {
      return [false, "material_financial_sector_revenue_row_6"];
    }
    if (finCost && abs(finCost.normalized_value_tl) > 0n && material(finCost)) {
      return [false, "material_financial_sector_cost_row_17"];
    }
  }
  return [true, "real_sector"];
}

function evidence(metric: string, f: ParsedFinancialFact): EvidenceItem {
  return {
    metric,
    label_tr: f.label_tr,
    row_id: f.row_id,
    disclosure_id: f.disclosure_id,
    column_class: f.column_class,
    period_label: f.period_label,
    raw_value: f.raw_value,
    scale_unit: f.scale_unit,
    normalized_value_tl: f.normalized_value_tl,
  };
}

/**
 * S1: 3-month commercial gross margin (gross_profit_commercial / revenue; rows 5 and 3 in 2026/2) against the same quarter of the prior year, restated
 * (col-order-class-6 vs col-order-class-7). Thresholds: X and the revenue floor from the configuration (#69).
 */
export function detectGrossMarginDeviation(
  filing: ParsedFiling,
  config: VigilConfig,
  company: CompanyClassification,
): SignalObject | null {
  if (!isRealSectorFiling(filing, config, company)[0]) return null;
  const { min_three_month_revenue_tl: minRevenueTl, x_min_abs_delta_bps: minAbsDeltaBps } = config.s1_gross_margin;
  // Rows by canonical item, not by number (#408): numbers shift between periods and variants.
  const rows = resolveRows(filing, defaultRowMaps());
  for (const role of INCOME_ROLES) {
    const get = (item: string, col: string) => canonicalFact(filing, rows, item, col, [role]);
    const revC = get("revenue", "col-order-class-6");
    const revP = get("revenue", "col-order-class-7");
    const cogsC = get("cost_of_sales", "col-order-class-6");
    const cogsP = get("cost_of_sales", "col-order-class-7");
    const gpC = get("gross_profit_commercial", "col-order-class-6");
    const gpP = get("gross_profit_commercial", "col-order-class-7");
    if (!(revC && revP && cogsC && cogsP && gpC && gpP)) continue;
    if (cogsC.normalized_value_tl === 0n || cogsP.normalized_value_tl === 0n) continue;
    if (revC.normalized_value_tl < minRevenueTl || revP.normalized_value_tl < minRevenueTl) continue;

    const marginC = Number(gpC.normalized_value_tl) / Number(revC.normalized_value_tl);
    const marginP = Number(gpP.normalized_value_tl) / Number(revP.normalized_value_tl);
    if (!(marginC >= -1 && marginC <= 1 && marginP >= -1 && marginP <= 1)) continue;

    const deltaBps = pyRound((marginC - marginP) * 10_000);
    if (Math.abs(deltaBps) < minAbsDeltaBps) return null;

    return {
      signal_id: `sig_${filing.year}_${filing.quarter}_${filing.company_code}_gross_margin_deviation`,
      company_code: filing.company_code,
      raw_ticker_group: filing.raw_ticker_group,
      period: `${filing.year}-Q${filing.quarter}`,
      disclosure_id: filing.disclosure_id,
      signal_type: "GROSS_MARGIN_DEVIATION",
      neutral_title: "Ticari Brüt Marj YoY Solo Çeyrek Sapması",
      severity_rank_score: pyRound(Math.abs(deltaBps) / 1000, 2),
      summary_metrics: {
        current_q_standalone_margin: pyRound(marginC, 6),
        prior_year_q_standalone_restated_margin: pyRound(marginP, 6),
        delta_bps: deltaBps,
        current_q_revenue_tl: revC.normalized_value_tl,
        prior_year_q_revenue_restated_tl: revP.normalized_value_tl,
      },
      evidence_chain: [
        evidence("commercial_gross_profit_current_q", gpC),
        evidence("revenue_current_q", revC),
        evidence("commercial_gross_profit_prior_year_q_restated", gpP),
        evidence("revenue_prior_year_q_restated", revP),
      ],
      formula: "commercial_gross_profit (row-5) / revenue (row-3) [col-6 vs col-7]",
      calculation: {
        formula: "(gross_profit_q / revenue_q - gross_profit_q_prior / revenue_q_prior) * 10000",
        definition: definition("gross_margin_change", config),
        steps: [
          { id: "gross_profit_q", label: `Brüt kâr, 3 aylık, ${filing.year}`, value: readValue(filing, gpC) },
          { id: "revenue_q", label: `Hasılat, 3 aylık, ${filing.year}`, value: readValue(filing, revC) },
          {
            id: "gross_profit_q_prior",
            label: `Brüt kâr, 3 aylık, ${filing.year - 1} (yeniden düzenlenmiş)`,
            value: readValue(filing, gpP),
          },
          {
            id: "revenue_q_prior",
            label: `Hasılat, 3 aylık, ${filing.year - 1} (yeniden düzenlenmiş)`,
            value: readValue(filing, revP),
          },
          {
            id: "margin_q",
            label: `Brüt marj, ${filing.year} Ç${filing.quarter}`,
            formula: "gross_profit_q / revenue_q",
            result: pyRound(marginC, 6).toFixed(6),
          },
          {
            id: "margin_q_prior",
            label: `Brüt marj, ${filing.year - 1} Ç${filing.quarter}`,
            formula: "gross_profit_q_prior / revenue_q_prior",
            result: pyRound(marginP, 6).toFixed(6),
          },
          {
            id: "change_bps",
            label: "Değişim (baz puan)",
            formula: "(margin_q - margin_q_prior) * 10000",
            result: String(deltaBps),
          },
        ],
      },
      llm_constraints: { ...LLM_CONSTRAINTS },
    };
  }
  return null;
}

/**
 * S2: year-to-date net profit (`net_profit`, row 59 in 2026/2) at least `min_net_profit_ytd_tl` while operating cash
 * flow (`operating_cash_flow`, row 2 in 2026/2) is at most `max_operating_cash_flow_ytd_tl` (the configuration, #69),
 * with the IAS 29 net monetary position (`net_monetary_position_gain`, row 52 in 2026/2) shown separately.
 */
export function detectCashProfitQualityDivergence(
  filing: ParsedFiling,
  config: VigilConfig,
  company: CompanyClassification,
): SignalObject | null {
  if (!isRealSectorFiling(filing, config, company)[0]) return null;
  const { min_net_profit_ytd_tl: minNetProfitTl, max_operating_cash_flow_ytd_tl: maxOperatingCfTl } =
    config.s2_profit_cash;
  // Rows by canonical item, not by number (#409): numbers shift between periods and variants.
  const rows = resolveRows(filing, defaultRowMaps());
  const netProfit = canonicalFact(filing, rows, "net_profit", "col-order-class-4", INCOME_ROLES);
  const opCf = canonicalFact(filing, rows, "operating_cash_flow", "col-order-class-4", CASH_FLOW_ROLES);
  if (!netProfit || !opCf) return null;
  const monetaryPos = canonicalFact(filing, rows, "net_monetary_position_gain", "col-order-class-4", [
    netProfit.role_code,
  ]);

  const np = netProfit.normalized_value_tl;
  const ocf = opCf.normalized_value_tl;
  const mon = monetaryPos ? monetaryPos.normalized_value_tl : 0n;
  if (np < minNetProfitTl || ocf > maxOperatingCfTl) return null;

  const gap = np - ocf;
  const preMonetary = np - mon;
  const chain = [evidence("net_profit_ytd", netProfit), evidence("operating_cash_flow_ytd", opCf)];
  if (monetaryPos) chain.push(evidence("tms29_net_monetary_position_ytd", monetaryPos));
  const steps: Calculation["steps"] = [
    { id: "net_profit_ytd", label: "Dönem kârı, yılbaşından itibaren", value: readValue(filing, netProfit) },
    {
      id: "operating_cash_flow_ytd",
      label: "İşletme faaliyetlerinden nakit akışı, yılbaşından itibaren",
      value: readValue(filing, opCf),
    },
    {
      id: "profit_minus_ocf",
      label: "Kâr ile işletme nakit akışı farkı",
      formula: "net_profit_ytd - operating_cash_flow_ytd",
      result: gap.toString(),
    },
  ];
  // The IAS 29 net monetary gain is not cash; a filing without the row shows no step for it.
  if (monetaryPos) {
    steps.push(
      {
        id: "net_monetary_position_ytd",
        label: "Net parasal pozisyon kazancı (TMS 29), yılbaşından itibaren",
        value: readValue(filing, monetaryPos),
      },
      {
        id: "profit_excluding_monetary_gain",
        label: "Parasal kazanç hariç dönem kârı",
        formula: "net_profit_ytd - net_monetary_position_ytd",
        result: preMonetary.toString(),
      },
    );
  }

  return {
    signal_id: `sig_${filing.year}_${filing.quarter}_${filing.company_code}_cash_profit_divergence`,
    company_code: filing.company_code,
    raw_ticker_group: filing.raw_ticker_group,
    period: `${filing.year}-Q${filing.quarter}`,
    disclosure_id: filing.disclosure_id,
    signal_type: "CASH_PROFIT_QUALITY_DIVERGENCE",
    neutral_title: "Net Kâr ve İşletme Nakit Akışı Ayrışması (TMS 29 Parasal Pozisyon İzoleli)",
    severity_rank_score: pyRound(Number(gap) / 1_000_000_000, 2),
    summary_metrics: {
      net_profit_ytd_tl: np,
      operating_cash_flow_ytd_tl: ocf,
      profit_minus_ocf_gap_tl: gap,
      tms29_net_monetary_position_ytd_tl: mon,
      profit_excluding_monetary_gain_tl: preMonetary,
      profit_driven_by_non_cash_monetary_gain: mon > 0n && preMonetary <= 0n,
    },
    evidence_chain: chain,
    formula: "net_profit_ytd (row-59) - operating_cash_flow_ytd (row-2); isolated tms29_monetary_gain (row-52)",
    calculation: {
      formula: "net_profit_ytd - operating_cash_flow_ytd",
      definition: definition("profit_cash_divergence", config),
      steps,
    },
    llm_constraints: { ...LLM_CONSTRAINTS },
  };
}

/** S3: a balance sheet with a filled third column (col-order-class-6, "Bir Önceki Dönem": restated comparatives). */
export function detectRestatementTripwire(filing: ParsedFiling, config: VigilConfig): SignalObject | null {
  // Banks, participation banks and finance companies have six-column TP / YP / Toplam balance sheets.
  if (["banks", "par-banks", "finance"].includes(filing.template_family)) return null;
  const col6 = filing.facts.filter(
    (f) => f.statement_type === "BALANCE_SHEET" && f.column_class === "col-order-class-6" && f.raw_value !== 0n,
  );
  const first = col6[0];
  if (first === undefined) return null;

  // Total assets by canonical item, not by row number (#409); fall back to the first col-6 line if absent.
  const rows = resolveRows(filing, defaultRowMaps());
  const resolvedAssets = canonicalFact(filing, rows, "total_assets", "col-order-class-6");
  const assetsC6 =
    resolvedAssets !== undefined && resolvedAssets.statement_type === "BALANCE_SHEET" && resolvedAssets.raw_value !== 0n
      ? resolvedAssets
      : first;
  const assetsC5 = filing.facts.find((f) => f.row_id === assetsC6.row_id && f.column_class === "col-order-class-5");
  const chain = [evidence("restated_opening_balance_sheet_col6", assetsC6)];
  if (assetsC5) chain.push(evidence("restated_prior_period_balance_sheet_col5", assetsC5));

  return {
    signal_id: `sig_${filing.year}_${filing.quarter}_${filing.company_code}_restatement_tripwire`,
    company_code: filing.company_code,
    raw_ticker_group: filing.raw_ticker_group,
    period: `${filing.year}-Q${filing.quarter}`,
    disclosure_id: filing.disclosure_id,
    signal_type: "RETROSPECTIVE_RESTATEMENT_TRIPWIRE",
    neutral_title: "Geçmiş Dönem Finansal Tablolarda Yeniden Düzenleme / Sınıflandırma (3. Bilanço Kolonu)",
    severity_rank_score: col6.length,
    summary_metrics: {
      restated_balance_sheet_line_count: col6.length,
      third_column_period_label: assetsC6.period_label,
    },
    evidence_chain: chain,
    formula: "count(BALANCE_SHEET.col-order-class-6 != 0) > 0 [TMS 1.40A]",
    calculation: {
      formula: "count(restated balance sheet lines)",
      definition: definition("restated_comparatives", config),
      steps: [
        // Every line with a value in the third column is an input; the count is the size of the finding.
        ...col6.map((f) => ({
          id: `restated_${f.row_id.split("-").pop()}`,
          label: `${f.label_tr} (yeniden düzenlenmiş açılış)`,
          value: readValue(filing, f),
        })),
        ...(assetsC5
          ? [
              {
                id: "total_assets_prior_period",
                label: `${assetsC5.label_tr} (önceki dönem)`,
                value: readValue(filing, assetsC5),
              },
            ]
          : []),
        {
          id: "restated_line_count",
          label: "Yeniden düzenlenmiş bilanço kalemi sayısı",
          formula: "count(restated_*)",
          result: String(col6.length),
        },
      ],
    },
    llm_constraints: { ...LLM_CONSTRAINTS },
  };
}
