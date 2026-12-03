/**
 * A financial statement as a table (#237): rows in filed order with their hierarchy, one column per period, every
 * value through `SourcedValue` (#234) so it opens its source. The amounts are shown in one scale, named once in the
 * caption, as KAP shows its statements.
 *
 * The API marks totals and subtotals (`subtotal`, level 0) and line items (level 1, indented). Each column header names
 * its period: current or prior, cumulative, 3-month or point in time, and the dates.
 */
import type { Period, Statement, StatementColumn, StatementName } from "@vigil/api-types";
import { type AmountScale, amountUnit, formatDate, formatDateRange } from "../lib/format.ts";
import { PERIOD_TYPE_LABELS, PeriodLabel } from "./PeriodLabel.tsx";
import { SourcedValue } from "./SourcedValue.tsx";

export const STATEMENT_TITLES: Readonly<Record<StatementName, string>> = {
  balance_sheet: "Finansal durum tablosu (bilanço)",
  income_statement: "Kâr veya zarar tablosu",
  comprehensive_income: "Diğer kapsamlı gelir tablosu",
  cash_flow: "Nakit akış tablosu",
  equity_changes: "Özkaynak değişim tablosu",
};

const CURRENCY_PARTS: Readonly<Record<Period["currency_part"], string>> = { total: "", tp: "TP", yp: "YP" };

/** The header of a column, in two lines: which period, and its dates. */
export function columnHeading(column: StatementColumn): { period: string; dates: string } {
  const { period } = column;
  const which = column.comparative ? "Önceki dönem" : "Cari dönem";
  const periodType = period.type === "point_in_time" ? "" : PERIOD_TYPE_LABELS[period.type].short;
  const parts = [which, periodType, CURRENCY_PARTS[period.currency_part]].filter((p) => p !== "");
  const dates =
    period.type === "point_in_time" || period.start === null
      ? formatDate(period.end)
      : formatDateRange(period.start, period.end);
  return { period: parts.join(" · "), dates };
}

export function StatementTable({
  statement,
  scale = "tl",
}: {
  statement: Pick<Statement, "statement" | "columns" | "rows">;
  scale?: AmountScale;
}) {
  const title = STATEMENT_TITLES[statement.statement];
  if (statement.rows.length === 0) {
    return <p className="statement-empty">{title}: bu raporda değer yok.</p>;
  }
  const headings = statement.columns.map(columnHeading);
  return (
    <div className="table-scroll">
      <table className="table statement-table">
        <caption>
          {title} <span className="statement-scale">· Tutarlar {amountUnit(scale)}</span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Kalem</th>
            {statement.columns.map((column, i) => {
              const which = column.comparative ? "Önceki dönem" : "Cari dönem";
              const currency = CURRENCY_PARTS[column.period.currency_part];
              return (
                <th scope="col" key={column.id} className="statement-amount">
                  <span className="statement-period">
                    {which}
                    {column.period.type !== "point_in_time" && (
                      <>
                        {" · "}
                        <PeriodLabel period={column.period} form="short" />
                      </>
                    )}
                    {currency !== "" && ` · ${currency}`}
                  </span>
                  <span className="statement-dates">{headings[i]?.dates}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {statement.rows.map((row) => (
            <tr key={row.row} className={row.subtotal ? "statement-subtotal" : undefined}>
              <th scope="row" className="statement-label" data-level={row.level}>
                {row.label}
              </th>
              {statement.columns.map((column, i) => {
                const value = row.values[column.id];
                return (
                  <td key={column.id} className="statement-amount">
                    {value && (
                      <SourcedValue
                        value={value}
                        label={`${row.label}, ${headings[i]?.period} ${headings[i]?.dates}`}
                        format={{ scale, bare: true }}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
