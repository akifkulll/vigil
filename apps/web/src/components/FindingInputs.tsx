import type { Calculation, Source, Value } from "@vigil/api-types";
import { statementOfTable } from "../lib/values.ts";
import { Table } from "./primitives.tsx";
import { SourcedValue } from "./SourcedValue.tsx";

interface Input {
  id: string;
  label: string;
  value: Value;
}

const inputsOf = (calculation: Calculation): Input[] => calculation.steps.flatMap((s) => ("value" in s ? [s] : []));
const sourceOf = (value: Value): Source | undefined => (value.status === "not_computable" ? undefined : value.source);

/**
 * The inputs of a finding (#248): every value the calculation reads, each opening its KAP cell (#234), with the
 * table, row and column it was read from and a link to its disclosure on KAP. The disclosures the inputs come from
 * are also listed once, so the filing itself is one click away.
 */
export function FindingInputs({ calculation }: { calculation: Calculation }) {
  const inputs = inputsOf(calculation);
  if (inputs.length === 0) return <p className="muted">Bu hesaplamanın okunan girdisi yok.</p>;
  const disclosures = new Map<string, string>();
  for (const { value } of inputs) {
    const source = sourceOf(value);
    if (source) disclosures.set(source.document_id, source.url);
  }
  return (
    <>
      <Table caption="Bulgunun girdileri ve kaynakları">
        <thead>
          <tr>
            <th scope="col">Girdi</th>
            <th scope="col" className="statement-amount">
              Değer
            </th>
            <th scope="col">Kaynak</th>
          </tr>
        </thead>
        <tbody>
          {inputs.map(({ id, label, value }) => {
            const source = sourceOf(value);
            return (
              <tr key={id} data-input={id}>
                <th scope="row">
                  {label} <code>{id}</code>
                </th>
                <td className="statement-amount">
                  <SourcedValue value={value} label={label} />
                </td>
                <td>
                  {source ? (
                    <>
                      {statementOfTable(source.table)} · {source.row_label} · {source.period_label} ·{" "}
                      <a href={source.url} target="_blank" rel="noreferrer">
                        KAP {source.document_id}
                      </a>
                    </>
                  ) : (
                    <span className="muted">Kaynak hücre yok</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {disclosures.size > 0 && (
        <ul className="finding-disclosures">
          {[...disclosures].map(([documentId, url]) => (
            <li key={documentId}>
              <a href={url} target="_blank" rel="noreferrer">
                KAP bildirimi {documentId}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
