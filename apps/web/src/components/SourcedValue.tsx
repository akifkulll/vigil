"use client";

/**
 * A value from the API with where it came from (#234). Every number leads back to KAP: the value is a button, and its
 * popover gives the disclosure, statement, row, column, period and a link to the filing. The popover is the browser's
 * own (`popover="auto"`), so the button opens it with Enter or Space and Escape closes it.
 *
 * A computed value shows its formula instead, an empty cell says so, and a value that cannot be computed gives its
 * reason. Tables (#237) and finding cards (#247) show values only through this component.
 */
import type { Source, Value } from "@vigil/api-types";
import { useId } from "react";
import { formatDateRange, formatPeriod } from "../lib/format.ts";
import { formatValue, statementOfTable, type ValueFormat } from "../lib/values.ts";

/** `2026-08-17T16:05:18Z` -> `17.08.2026 19:05` in Istanbul time, as KAP shows it. */
function publishedText(at: string): string {
  return new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(at));
}

function SourceDetails({ source, period }: { source: Source; period: Value["period"] }) {
  const consolidation = source.report.consolidation === "consolidated" ? "konsolide" : "solo";
  return (
    <dl className="source-details">
      <dt>Bildirim</dt>
      <dd>
        {source.document_id} · {source.company_code} · {source.report.year} {source.report.quarter}. çeyrek ·{" "}
        {consolidation}
      </dd>
      <dt>Tablo</dt>
      <dd>{statementOfTable(source.table)}</dd>
      <dt>Satır</dt>
      <dd>
        {source.row_label} <code>{source.row}</code>
      </dd>
      <dt>Sütun</dt>
      <dd>
        {source.period_label} <code>{source.column}</code>
      </dd>
      {period && (
        <>
          <dt>Dönem</dt>
          <dd>{formatPeriod(period)}</dd>
        </>
      )}
      <dt>Dosyadaki değer</dt>
      <dd>
        {source.shown_value} ({source.scale})
      </dd>
      {source.published_at && (
        <>
          <dt>Yayın</dt>
          <dd>{publishedText(source.published_at)}</dd>
        </>
      )}
    </dl>
  );
}

function Details({ value }: { value: Value }) {
  if (value.status === "not_computable") {
    return (
      <>
        <p>{value.reason.message}</p>
        {value.reason.needs.length > 0 && <p>Gereken veri: {value.reason.needs.join(", ")}</p>}
      </>
    );
  }
  if (value.status === "not_reported") {
    return <p>Şirket bu hücreyi boş bırakmış.</p>;
  }
  if (value.source) {
    return (
      <>
        <SourceDetails source={value.source} period={value.period} />
        <p>
          <a href={value.source.url} target="_blank" rel="noreferrer">
            KAP'ta aç
          </a>
        </p>
      </>
    );
  }
  if (value.calculation) {
    return (
      <>
        <p>
          Hesaplanan değer: <code>{value.calculation.formula}</code>
        </p>
        {value.period && <p>{formatPeriod(value.period)}</p>}
      </>
    );
  }
  return value.period?.start ? <p>{formatDateRange(value.period.start, value.period.end)}</p> : null;
}

/** A value that opens its source. `label` names it for screen readers, e.g. the row and column. */
export function SourcedValue({ value, label, format }: { value: Value; label: string; format?: ValueFormat }) {
  const id = useId();
  const text = formatValue(value, format);
  // Screen readers get the unit even when the table shows it once.
  const spoken = formatValue(value, { ...format, bare: false });
  return (
    <>
      <button
        type="button"
        className="sourced-value"
        popoverTarget={id}
        aria-label={`${label}: ${spoken}, kaynağı göster`}
        data-status={value.status}
      >
        {text}
      </button>
      <div id={id} popover="auto" role="dialog" aria-label={`${label} kaynağı`} className="popover">
        <Details value={value} />
      </div>
    </>
  );
}
