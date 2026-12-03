import type { Calculation, CalculationStep, Metric, MetricsResponse } from "@vigil/api-types";
import { METRIC_DEFINITIONS } from "../lib/methodology.ts";
import { formatValue } from "../lib/values.ts";
import { NotComputable } from "./NotComputable.tsx";
import { PeriodLabel } from "./PeriodLabel.tsx";
import { SourcedValue } from "./SourcedValue.tsx";

/** Where a metric is defined: its row of the methodology page, or the metric table when it has no row there. */
export const metricMethodologyHref = (definitionId: string) =>
  METRIC_DEFINITIONS.some((d) => d.id === definitionId) ? `/metodoloji#${definitionId}` : "/metodoloji#olcutler";

function Step({ step, metric }: { step: CalculationStep; metric: Metric }) {
  if ("value" in step) {
    return (
      <li>
        <span className="calculation-label">{step.label}</span> <SourcedValue value={step.value} label={step.label} />
      </li>
    );
  }
  // The result step of a computed metric is the metric's own value; show it formatted next to the raw result.
  const shown = metric.value.status === "ok" && step.result === metric.value.value ? formatValue(metric.value) : null;
  return (
    <li>
      <span className="calculation-label">{step.label}</span> <code>{step.formula}</code> = {step.result}
      {shown && ` (${shown})`}
    </li>
  );
}

function Steps({ calculation, metric }: { calculation: Calculation; metric: Metric }) {
  return (
    <>
      <p>
        Formül: <code>{calculation.formula}</code> ·{" "}
        <a href={metricMethodologyHref(calculation.definition.id)}>Tanım ({calculation.definition.version})</a>
      </p>
      <ol className="calculation-steps">
        {calculation.steps.map((step) => (
          <Step key={step.id} step={step} metric={metric} />
        ))}
      </ol>
    </>
  );
}

function MetricItem({ metric }: { metric: Metric }) {
  const { value } = metric;
  const period = value.period && <PeriodLabel period={value.period} />;
  if (value.status === "not_computable") {
    // Not hidden behind a click: the reason and the missing data are what the reader needs to see.
    return (
      <li className="metric metric-not-computable" data-metric={metric.id}>
        <div className="metric-head">
          <span className="metric-label">{metric.label}</span> {period}
        </div>
        <NotComputable reason={value.reason} />
        {value.calculation && (
          <details>
            <summary>Elde olan girdiler</summary>
            <Steps calculation={value.calculation} metric={metric} />
          </details>
        )}
      </li>
    );
  }
  const calculation = value.status === "ok" ? value.calculation : undefined;
  return (
    <li className="metric" data-metric={metric.id}>
      <details>
        <summary className="metric-head">
          <span className="metric-label">{metric.label}</span> {period}{" "}
          <span className="metric-value">{formatValue(value)}</span>
        </summary>
        {calculation ? (
          <Steps calculation={calculation} metric={metric} />
        ) : (
          <p className="muted">Bu değer için hesaplama adımı yok.</p>
        )}
      </details>
    </li>
  );
}

/**
 * The company page's metrics (#246): each metric with its value; a click opens its calculation, one step per input
 * (each input opens its KAP cell, #234) then the formula. A metric that cannot be computed says so with its reason
 * and the missing data (#84), never as zero or blank.
 */
export function MetricsPanel({ metrics }: { metrics: MetricsResponse }) {
  if (metrics.metrics.length === 0) {
    return <p className="muted">Bu rapor için hesaplanmış ölçüt yok.</p>;
  }
  return (
    <ul className="metrics-panel">
      {metrics.metrics.map((metric, i) => (
        // One entry per metric and period, so the id alone is not unique.
        <MetricItem
          key={`${metric.id}-${metric.value.period?.type ?? ""}-${metric.value.period?.end ?? i}`}
          metric={metric}
        />
      ))}
    </ul>
  );
}
