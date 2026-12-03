import type { Calculation, CalculationStep, Value } from "@vigil/api-types";
import { formatValue } from "../lib/values.ts";
import { SourcedValue } from "./SourcedValue.tsx";

function Step({ step, result }: { step: CalculationStep; result?: Value }) {
  if ("value" in step) {
    return (
      <li data-step={step.id}>
        <code>{step.id}</code> <span className="calculation-label">{step.label}</span> ={" "}
        <SourcedValue value={step.value} label={step.label} />
      </li>
    );
  }
  // The step whose result is the final value is shown formatted too; intermediate results have no unit to show.
  const shown = result?.status === "ok" && step.result === result.value ? formatValue(result) : null;
  return (
    <li data-step={step.id}>
      <code>{step.id}</code> <span className="calculation-label">{step.label}</span> = <code>{step.formula}</code> ={" "}
      <span className="calculation-result">{step.result}</span>
      {shown && ` (${shown})`}
    </li>
  );
}

/**
 * The steps of a calculation, in order (#246, #247): each input with its id, label and value (which opens its KAP
 * cell, #234), then each formula over earlier ids with its result. The ids are those the formulas use, so the
 * calculation can be redone by hand from the list alone. `result` is the computed value, shown formatted on the
 * step that produced it.
 */
export function CalculationSteps({ calculation, result }: { calculation: Calculation; result?: Value }) {
  return (
    <ol className="calculation-steps">
      {calculation.steps.map((step) => (
        <Step key={step.id} step={step} result={result} />
      ))}
    </ol>
  );
}
