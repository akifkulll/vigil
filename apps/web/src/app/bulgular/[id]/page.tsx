import type { FindingDetail } from "@vigil/api-types";
import type { Metadata } from "next";
import Link from "next/link";
import { CalculationSteps } from "../../../components/CalculationSteps.tsx";
import { FindingInputs } from "../../../components/FindingInputs.tsx";
import { ApiClientError, api } from "../../../lib/api.ts";
import { methodologyHref, ruleCode } from "../../../lib/methodology.ts";
import { formatValue } from "../../../lib/values.ts";

export const metadata: Metadata = { title: "Bulgu" };
export const dynamic = "force-dynamic";

/** Thresholds as `name = value`, numbers in Turkish digits grouping; the names are the configuration's. */
const thresholdText = (value: string | number) =>
  /^-?\d+$/.test(String(value)) ? new Intl.NumberFormat("tr-TR").format(BigInt(value)) : String(value);

/**
 * Finding card (#83, #247): what changed, and the calculation step by step so anyone can redo it: each input with
 * its value (which opens its KAP cell), then each formula with its result, under the rule code and the version of
 * the thresholds it was computed with. The inputs follow in a table, each with its KAP cell and disclosure (#248).
 * Worded as a change ("değişim"), never as a warning or advice.
 */
export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let data: FindingDetail | null = null;
  let error: string | null = null;
  try {
    data = await api.finding(id);
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
    error = cause.message;
  }

  return (
    <div className="page-stack">
      <h1>{data?.title ?? `Bulgu ${id}`}</h1>
      {error && (
        <output className="notice notice-error" role="alert">
          {error}
        </output>
      )}
      {data && (
        <>
          <p>{data.headline}</p>
          <dl className="finding-facts">
            <div>
              <dt>Şirket</dt>
              <dd>
                <Link href={`/sirketler/${encodeURIComponent(data.company_code)}`}>{data.company_code}</Link>
              </dd>
            </div>
            <div>
              <dt>Dönem</dt>
              <dd>
                {data.year} · {data.quarter}. çeyrek
              </dd>
            </div>
            <div>
              <dt>Kural</dt>
              <dd>
                {ruleCode(data.rule)} · <code>{data.rule}</code>
              </dd>
            </div>
            <div>
              <dt>Değişim</dt>
              <dd>{formatValue(data.size)}</dd>
            </div>
          </dl>

          <section className="page-stack" aria-label="Hesaplama">
            <h2>Hesaplama</h2>
            <p>
              Formül: <code>{data.calculation.formula}</code>
            </p>
            <CalculationSteps calculation={data.calculation} result={data.size} />
          </section>

          <section className="page-stack" aria-label="Girdiler">
            <h2>Girdiler</h2>
            <FindingInputs calculation={data.calculation} />
          </section>

          <section className="page-stack" aria-label="Eşikler">
            <h2>Eşikler</h2>
            <p className="muted">
              Eşik sürümü <code>{data.config_version}</code>. Bir değişim bu eşikleri aştığı için listelenir.
            </p>
            <ul className="finding-thresholds">
              {Object.entries(data.thresholds).map(([name, value]) => (
                <li key={name}>
                  <code>{name}</code> = {thresholdText(value)}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      <p>
        <Link href={methodologyHref(data?.methodology_url)}>Metodoloji: bu bulgu nasıl hesaplanır?</Link>
      </p>
    </div>
  );
}
