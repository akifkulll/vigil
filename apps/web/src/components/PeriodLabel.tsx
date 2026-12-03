/**
 * Period type label (#235): mixing cumulative and 3-month figures is the most common mistake, so every period is
 * labelled explicitly. Supports `short` (for column headers and badges) and `full` (using `formatPeriod` from #174
 * when dates are available, or a descriptive Turkish label for the type alone).
 */
import type { Period, PeriodType } from "@vigil/api-types";
import { formatPeriod } from "../lib/format.ts";

export type PeriodLabelForm = "short" | "full";

export const PERIOD_TYPE_LABELS: Readonly<Record<PeriodType, { short: string; full: string }>> = {
  point_in_time: { short: "Dönem sonu", full: "Belirli bir tarih itibarıyla" },
  cumulative: { short: "Kümülatif", full: "Kümülatif (yıl başından itibaren)" },
  three_month: { short: "3 aylık", full: "3 aylık (tek çeyrek)" },
  ttm: { short: "Son 12 ay", full: "Son 12 ay (son dört çeyreğin toplamı)" },
};

export type PeriodLabelProps =
  | {
      /** Period object with dates; when present, `full` uses `formatPeriod` (#174). */
      period: Pick<Period, "start" | "end" | "type">;
      type?: PeriodType;
      form?: PeriodLabelForm;
    }
  | {
      period?: undefined;
      /** Period type when no `period` object is passed. */
      type: PeriodType;
      form?: PeriodLabelForm;
    };

export function PeriodLabel({ period, type, form = "short" }: PeriodLabelProps) {
  const resolvedType = period?.type ?? type;
  if (!resolvedType) return null;

  const text = form === "full" && period ? formatPeriod(period) : PERIOD_TYPE_LABELS[resolvedType][form];
  const tooltip = period ? formatPeriod(period) : PERIOD_TYPE_LABELS[resolvedType].full;

  return (
    <span className="badge period-label" data-period-type={resolvedType} data-form={form} title={tooltip}>
      {text}
    </span>
  );
}
