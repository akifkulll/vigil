import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Table } from "../../components/primitives.tsx";
import {
  DATA_CHECKS,
  DECISION_RECORDS,
  DECISIONS_BASE_URL,
  FINANCIAL_RULES,
  FINDING_DEFINITIONS,
  METRIC_DEFINITIONS,
  NOT_COMPUTABLE_CASES,
  WHAT_VIGIL_NEVER_DOES,
} from "../../lib/methodology.ts";

export const metadata: Metadata = { title: "Metodoloji" };

const SECTIONS = [
  { id: "sinirlar", label: "Vigil ne yapmaz?" },
  { id: "kurallar", label: "On finansal kural" },
  { id: "bulgular", label: "Bulgu tanımları (S1–S3)" },
  { id: "olcutler", label: "Ölçüt tanımları" },
  { id: "hesaplanamaz", label: "Hesaplanamayan durumlar" },
  { id: "kontroller", label: "Veri kontrolleri" },
  { id: "kararlar", label: "Yöntem kararları" },
] as const;

function Section({ anchor, title, children }: { anchor: string; title: string; children: ReactNode }) {
  return (
    <section id={anchor} className="methodology-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Methodology page (#172): rules, S1–S3 definitions, metrics, not-computable cases, data checks, and decisions. */
export default function MethodologyPage() {
  return (
    <div className="page-stack methodology">
      <div className="page-stack">
        <h1>Metodoloji</h1>
        <p className="muted">
          Vigil, Borsa İstanbul şirketlerinin Kamuyu Aydınlatma Platformu'nda (KAP) yayımladığı finansal tablolardaki
          değişimleri açık kurallarla hesaplar. Her rakam kaynak bildirimine, tablosuna, satırına ve sütununa geri
          izlenebilir.
        </p>
      </div>

      <nav aria-label="Metodoloji bölümleri" className="methodology-toc">
        <ul>
          {SECTIONS.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.label}</a>
            </li>
          ))}
        </ul>
      </nav>

      <Section anchor="sinirlar" title="Vigil ne yapmaz?">
        <ul className="methodology-list">
          {WHAT_VIGIL_NEVER_DOES.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Section>

      <Section anchor="kurallar" title="On finansal kural">
        <ol className="methodology-list">
          {FINANCIAL_RULES.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      </Section>

      <Section anchor="bulgular" title="Bulgu tanımları (S1–S3)">
        <p className="muted">
          İlk sürüm bulguları yalnızca genel şablon (sanayi, ticaret, hizmet) için çalışır. Banka, finans, holding ve
          sigorta şirketlerinin muhasebe yapısı farklı olduğu için ayrı metodoloji gerektirir.
        </p>
        <div className="methodology-cards">
          {FINDING_DEFINITIONS.map((finding) => (
            <article key={finding.id} id={finding.id} className="methodology-card">
              <h3>{finding.title}</h3>
              <dl className="methodology-dl">
                <dt>Ne ölçer</dt>
                <dd>{finding.measures}</dd>
                <dt>Formül</dt>
                <dd>{finding.formula}</dd>
                <dt>Eşikler</dt>
                <dd>{finding.thresholds}</dd>
                <dt>İlgili kararlar</dt>
                <dd>
                  {finding.decisions.map((decisionId, index) => {
                    const record = DECISION_RECORDS.find((d) => d.id === decisionId);
                    if (!record) return null;
                    return (
                      <span key={record.id}>
                        {index > 0 ? " · " : ""}
                        <a href={`${DECISIONS_BASE_URL}/${record.file}`} target="_blank" rel="noreferrer">
                          Karar {record.id}
                        </a>
                      </span>
                    );
                  })}
                </dd>
              </dl>
            </article>
          ))}
        </div>
      </Section>

      <Section anchor="olcutler" title="Ölçüt tanımları">
        <Table caption="Finansal ölçüt tanımları">
          <thead>
            <tr>
              <th scope="col">Ölçüt</th>
              <th scope="col">Tanım</th>
              <th scope="col">Not</th>
            </tr>
          </thead>
          <tbody>
            {METRIC_DEFINITIONS.map((metric) => (
              <tr key={metric.id} id={metric.id}>
                <th scope="row">{metric.name}</th>
                <td>{metric.definition}</td>
                <td>{metric.notes}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Section>

      <Section anchor="hesaplanamaz" title="Hesaplanamayan durumlar">
        <p className="muted">
          Eksik veya geçersiz bir girdi asla sıfır ya da boş hücre gibi gösterilmez. Bir ölçüt mevcut KAP verisinden
          hesaplanamıyorsa Vigil bunu açıkça &ldquo;Hesaplanamaz&rdquo; olarak işaretler, nedenini ve hangi ek verinin
          gerektiğini yazar.
        </p>
        <Table caption="Hesaplanamayan durum örnekleri">
          <thead>
            <tr>
              <th scope="col">Ölçüt veya veri</th>
              <th scope="col">Neden hesaplanamaz</th>
              <th scope="col">Gereken veri</th>
            </tr>
          </thead>
          <tbody>
            {NOT_COMPUTABLE_CASES.map((item) => (
              <tr key={item.item}>
                <th scope="row">{item.item}</th>
                <td>{item.reason}</td>
                <td>{item.needs}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Section>

      <Section anchor="kontroller" title="Veri kontrolleri">
        <p className="muted">
          Oran ve bulgu hesaplamalarından önce her rapor mutabakat ve ara toplam kontrollerinden geçirilir. Engelleyici
          kontrollerden geçmeyen raporlar bulgu üretmez.
        </p>
        <Table caption="Mutabakat ve veri kontrolleri">
          <thead>
            <tr>
              <th scope="col">Kontrol</th>
              <th scope="col">Kural</th>
              <th scope="col">Etki</th>
            </tr>
          </thead>
          <tbody>
            {DATA_CHECKS.map((check) => (
              <tr key={check.name}>
                <th scope="row">{check.name}</th>
                <td>{check.formula}</td>
                <td>{check.severity}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Section>

      <Section anchor="kararlar" title="Yöntem kararları">
        <p className="muted">
          Sonuçları etkileyen her metodoloji tercihi depodaki karar kayıtlarında (<code>docs/decisions/</code>)
          belgelenir.
        </p>
        <ul className="methodology-decisions">
          {DECISION_RECORDS.map((decision) => (
            <li key={decision.id}>
              <a href={`${DECISIONS_BASE_URL}/${decision.file}`} target="_blank" rel="noreferrer">
                {decision.id} — {decision.title}
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
