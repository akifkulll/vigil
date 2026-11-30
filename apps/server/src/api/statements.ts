/**
 * `GET /v1/reports/{document_id}/statements/{statement}?view=` (#220, docs/API.md "Statement"): one statement of a
 * report as rows of Values, every value with its source cell in `facts`.
 *
 * The filing carries no indentation, so the hierarchy is the one the filing's labels show: KAP writes totals and
 * subtotals in capitals (`TOPLAM VARLIKLAR`, `TİCARİ FAALİYETLERDEN BRÜT KAR (ZARAR)`). Those rows are `subtotal`,
 * level 0; the line items under them are level 1.
 */
import type { Period, Statement, StatementColumn, StatementName, StatementRow } from "@vigil/api-types";
import type { Database } from "../db.ts";
import type { Routes } from "./app.ts";
import { factPeriod, factValue, loadFacts, loadReportMeta, type StoredFact } from "./reports.ts";
import {
  invalidRequest,
  parseDocumentId,
  parseStatementName,
  parseStatementView,
  type StatementView,
} from "./validation.ts";

/** API statement -> `facts.statement_type` (the parser's role classification). */
export const STATEMENT_TYPES: Readonly<Record<StatementName, readonly string[]>> = {
  balance_sheet: ["BALANCE_SHEET"],
  income_statement: ["INCOME_STATEMENT"],
  comprehensive_income: ["COMPREHENSIVE_INCOME"],
  cash_flow: ["CASH_FLOW_DIRECT", "CASH_FLOW_INDIRECT"],
  // Not extracted by the parser yet (a matrix of equity components): always empty.
  equity_changes: ["EQUITY_CHANGES"],
};

/** Statements whose values cover a duration, so they have cumulative and 3-month columns. */
const DURATION: ReadonlySet<StatementName> = new Set(["income_statement", "comprehensive_income", "cash_flow"]);

/** A total or subtotal: the label has letters and is written in capitals (Turkish casing). */
export function isSubtotalLabel(label: string): boolean {
  return /\p{L}/u.test(label) && label === label.toLocaleUpperCase("tr-TR");
}

const columnOrder = (column: string) => Number(column.replace(/\D+/g, "")) || 0;
const rowOrder = (rowId: string) => Number(rowId.slice(rowId.lastIndexOf("-row-") + 5));

function inView(f: StoredFact, statement: StatementName, view: StatementView): boolean {
  if (!DURATION.has(statement)) return true;
  return view === "three_month" ? f.period_type === "Q_STANDALONE" : f.period_type !== "Q_STANDALONE";
}

export function statementRoutes(db: Database): Routes {
  return (v1) => {
    v1.get("/reports/:document_id/statements/:statement", async (c) => {
      const documentId = parseDocumentId(c.req.param("document_id"));
      const statement = parseStatementName(c.req.param("statement"));
      const view = parseStatementView(c.req.query("view"));
      if (view === "three_month" && !DURATION.has(statement)) {
        invalidRequest("view", `${statement} için 3 aylık görünüm yok; yalnızca gelir tablosu ve nakit akışı için.`, {
          statement,
        });
      }
      const meta = await loadReportMeta(db, documentId);
      // Facts without a period (a column the parser could not date) are left out: a statement column has a period.
      const facts = (await loadFacts(db, BigInt(documentId), STATEMENT_TYPES[statement])).filter(
        (f) => factPeriod(f) !== undefined && inView(f, statement, view),
      );

      const columns = new Map<string, StatementColumn>();
      for (const f of facts) {
        if (!columns.has(f.column_class)) {
          columns.set(f.column_class, {
            id: f.column_class,
            period: factPeriod(f) as Period,
            comparative: f.is_comparative,
          });
        }
      }
      const orderedColumns = [...columns.values()].sort((a, b) => columnOrder(a.id) - columnOrder(b.id));

      const byRow = new Map<string, StoredFact[]>();
      for (const f of facts) byRow.set(f.row_id, [...(byRow.get(f.row_id) ?? []), f]);
      const rowsOut: StatementRow[] = [...byRow.values()]
        .sort((a, b) => {
          const [x, y] = [a[0] as StoredFact, b[0] as StoredFact];
          return x.role_code.localeCompare(y.role_code) || rowOrder(x.row_id) - rowOrder(y.row_id);
        })
        .map((cells) => {
          const first = cells[0] as StoredFact;
          const subtotal = isSubtotalLabel(first.label_tr);
          const values: StatementRow["values"] = {};
          for (const col of orderedColumns) {
            const f = cells.find((x) => x.column_class === col.id);
            // An empty cell: the company left it blank.
            values[col.id] =
              f === undefined
                ? { status: "not_reported", value: null, unit: "TRY", period: col.period }
                : factValue(meta, f);
          }
          return { row: first.row_id, label: first.label_tr, level: subtotal ? 0 : 1, subtotal, values };
        });

      const body: Statement = { document_id: meta.document_id, statement, columns: orderedColumns, rows: rowsOut };
      return c.json(body);
    });
  };
}
