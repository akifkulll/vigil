/**
 * The bridge from profit to operating cash flow (#62; decisions 0013 and 0018), read from the indirect-method cash
 * flow statement (role 520003, general and holding templates).
 *
 *   net profit (`net_profit`, income statement row 59 in 2026/2)
 *   profit in the cash flow statement (`cash_flow_profit`, row 3); a difference from net profit is shown as its own line
 *   + non-cash adjustments (row 6 — no canonical item yet, read by number), with D&A (`depreciation_amortization`, row 7) shown separately
 *   + working capital changes (`working_capital_change`, row 65), by component (decision 0013)
 *   = cash from operations (`cash_generated_from_operations`, row 102)
 *   + payments and receipts (rows 103-118 — no canonical items yet, read by number), each reported row shown
 *   + inflation effect (row 119 — no canonical item yet, read by number)
 *   = operating cash flow (`operating_cash_flow`, row 2)
 *
 * A row the company left empty is "not reported", never zero. The bridge says whether it closes with the filed
 * subtotals; it does not repair a filing that does not.
 */
import { INCOME_STATEMENT_ROLES } from "./formulas.ts";
import type { ParsedFiling } from "./parser.ts";
import { collect, type Input, notReported, ok, type Result } from "./result.ts";
import { canonicalFact, defaultRowMaps, resolveRows } from "./row-map.ts";

export const CASH_FLOW_ROLE = "520003";

/**
 * The values of one column of one statement, by row number. Rows the company left empty are absent: the parser
 * does not emit empty cells.
 */
export function rowValues(filing: ParsedFiling, role: string, column: string): Map<number, bigint> {
  const out = new Map<number, bigint>();
  for (const f of filing.facts) {
    if (f.role_code !== role || f.column_class !== column) continue;
    out.set(Number(f.row_id.split("-").pop()), f.normalized_value_tl);
  }
  return out;
}

/**
 * Working capital rows of the cash flow statement named by decision 0013, core items first.
 * Core items have canonical names in `packages/core/maps/` (#410); the remaining four (rows 75, 83, 89, 98) have no
 * canonical item yet and stay by row number for now.
 */
export const WORKING_CAPITAL_COMPONENTS = [
  { code: "trade_receivables", item: "change_trade_receivables", row: 68, core: true },
  { code: "inventories", item: "change_inventories", row: 81, core: true },
  { code: "trade_payables", item: "change_trade_payables", row: 84, core: true },
  { code: "contract_assets", item: null, row: 75, core: false },
  { code: "prepaid_expenses", item: null, row: 83, core: false },
  { code: "contract_liabilities", item: null, row: 89, core: false },
  { code: "customer_advances", item: null, row: 98, core: false },
] as const;

/**
 * Payment and receipt rows between cash from operations (102) and the inflation effect (119).
 * Most of these lines have no canonical item in `packages/core/maps/` yet, so they stay by row number for now (#410).
 */
export const OPERATING_PAYMENT_ROWS: readonly number[] = Array.from({ length: 16 }, (_, k) => 103 + k);

export interface BridgeLine {
  /** Cash flow statement row, or null for a line computed by Vigil. */
  row: number | null;
  code: string;
  value: Result<bigint>;
}

export interface CashFlowBridge {
  net_profit: Result<bigint>;
  profit_in_cash_flow: BridgeLine;
  /** Cash flow profit − income statement net profit; 0 when they agree. */
  profit_difference: Result<bigint>;
  non_cash_adjustments: BridgeLine;
  d_and_a: BridgeLine;
  working_capital_change: BridgeLine;
  /** Decision 0013 components; each one not reported when its row is empty. */
  working_capital_components: BridgeLine[];
  /** Working capital total − the reported components: the rows decision 0013 calls "other". */
  working_capital_other: Result<bigint>;
  cash_from_operations: BridgeLine;
  /** Reported rows 103-118, in row order. */
  payments: BridgeLine[];
  inflation_effect: BridgeLine;
  operating_cash_flow: BridgeLine;
  /**
   * Whether the filed subtotals add up: row 3 + 6 + 65 = 102 and 102 + Σ103-119 = 2, with empty rows counting as
   * nothing. Null when row 3, 6, 65, 102 or 2 is not reported.
   */
  closes: boolean | null;
}

const line = (cf: ReadonlyMap<number, bigint>, row: number, code: string): BridgeLine => {
  const v = cf.get(row);
  return { row, code, value: v === undefined ? notReported() : ok(v) };
};

interface BridgeParts {
  netProfit: Input<bigint>;
  profit: BridgeLine;
  nonCash: BridgeLine;
  dAndA: BridgeLine;
  wc: BridgeLine;
  components: BridgeLine[];
  cashFromOps: BridgeLine;
  payments: BridgeLine[];
  inflation: BridgeLine;
  operatingCashFlow: BridgeLine;
}

function buildBridge(parts: BridgeParts): CashFlowBridge {
  const np = collect({ net_profit: parts.netProfit });
  const net_profit: Result<bigint> = "values" in np ? ok(np.values.net_profit) : np;
  const diff = collect({ profit_in_cash_flow: parts.profit.value, net_profit });
  const wcTotal = collect({ working_capital_change: parts.wc.value });
  const named = parts.components.reduce((s, c) => s + (c.value.status === "ok" ? c.value.value : 0n), 0n);

  const sub = [
    parts.profit.value,
    parts.nonCash.value,
    parts.wc.value,
    parts.cashFromOps.value,
    parts.operatingCashFlow.value,
  ];
  let closes: boolean | null = null;
  if (sub.every((v) => v.status === "ok")) {
    const [p, adj, w, cfo102, cfo] = sub.map((v) => (v as { status: "ok"; value: bigint }).value) as [
      bigint,
      bigint,
      bigint,
      bigint,
      bigint,
    ];
    const rest =
      parts.payments.reduce((s, r) => s + (r.value.status === "ok" ? r.value.value : 0n), 0n) +
      (parts.inflation.value.status === "ok" ? parts.inflation.value.value : 0n);
    closes = p + adj + w === cfo102 && cfo102 + rest === cfo;
  }

  return {
    net_profit,
    profit_in_cash_flow: parts.profit,
    profit_difference: "values" in diff ? ok(diff.values.profit_in_cash_flow - diff.values.net_profit) : diff,
    non_cash_adjustments: parts.nonCash,
    d_and_a: parts.dAndA,
    working_capital_change: parts.wc,
    working_capital_components: parts.components,
    working_capital_other: "values" in wcTotal ? ok(wcTotal.values.working_capital_change - named) : wcTotal,
    cash_from_operations: parts.cashFromOps,
    payments: parts.payments,
    inflation_effect: parts.inflation,
    operating_cash_flow: parts.operatingCashFlow,
    closes,
  };
}

/** The bridge for one column of the cash flow statement (by row number) and the net profit of the same period. */
export function cashFlowBridge(cf: ReadonlyMap<number, bigint>, netProfit: Input<bigint>): CashFlowBridge {
  return buildBridge({
    netProfit,
    profit: line(cf, 3, "profit_in_cash_flow"),
    nonCash: line(cf, 6, "non_cash_adjustments"),
    dAndA: line(cf, 7, "d_and_a"),
    wc: line(cf, 65, "working_capital_change"),
    components: WORKING_CAPITAL_COMPONENTS.map((c) => line(cf, c.row, c.code)),
    cashFromOps: line(cf, 102, "cash_from_operations"),
    payments: OPERATING_PAYMENT_ROWS.filter((r) => cf.has(r)).map((r) => line(cf, r, `operating_cash_flow_row_${r}`)),
    inflation: line(cf, 119, "inflation_effect"),
    operatingCashFlow: line(cf, 2, "cfo"),
  });
}

/**
 * The bridge for one column of a parsed filing, resolving every row that has a canonical item through the row maps
 * (#410). Rows without a canonical item in `packages/core/maps/` (non-cash adjustments subtotal row 6, non-core
 * working capital rows 75/83/89/98, operating payment rows 103–118, and inflation effect row 119) stay by row number
 * for now. When `netProfit` is omitted, `net_profit` is resolved from the income statement in the same column.
 */
export function cashFlowBridgeFromFiling(
  filing: ParsedFiling,
  column: string,
  netProfit?: Input<bigint>,
): CashFlowBridge {
  const resolved = resolveRows(filing, defaultRowMaps());
  const byRow = rowValues(filing, CASH_FLOW_ROLE, column);
  const canonicalLine = (item: string, fallbackRow: number, code: string): BridgeLine => {
    const fact = canonicalFact(filing, resolved, item, column, [CASH_FLOW_ROLE]);
    if (fact !== undefined) {
      return { row: Number(fact.row_id.split("-").pop()), code, value: ok(fact.normalized_value_tl) };
    }
    const mapped = resolved.items.get(item)?.find((r) => r.role_code === CASH_FLOW_ROLE);
    return { row: mapped?.row ?? fallbackRow, code, value: notReported() };
  };

  let resolvedNetProfit = netProfit;
  if (resolvedNetProfit === undefined) {
    const npFact = canonicalFact(filing, resolved, "net_profit", column, INCOME_STATEMENT_ROLES);
    resolvedNetProfit = npFact === undefined ? notReported() : ok(npFact.normalized_value_tl);
  }

  return buildBridge({
    netProfit: resolvedNetProfit,
    profit: canonicalLine("cash_flow_profit", 3, "profit_in_cash_flow"),
    // Rows without a canonical item yet stay by row number for now (#410).
    nonCash: line(byRow, 6, "non_cash_adjustments"),
    dAndA: canonicalLine("depreciation_amortization", 7, "d_and_a"),
    wc: canonicalLine("working_capital_change", 65, "working_capital_change"),
    components: WORKING_CAPITAL_COMPONENTS.map((c) =>
      c.item !== null ? canonicalLine(c.item, c.row, c.code) : line(byRow, c.row, c.code),
    ),
    cashFromOps: canonicalLine("cash_generated_from_operations", 102, "cash_from_operations"),
    payments: OPERATING_PAYMENT_ROWS.filter((r) => byRow.has(r)).map((r) =>
      line(byRow, r, `operating_cash_flow_row_${r}`),
    ),
    inflation: line(byRow, 119, "inflation_effect"),
    operatingCashFlow: canonicalLine("operating_cash_flow", 2, "cfo"),
  });
}
