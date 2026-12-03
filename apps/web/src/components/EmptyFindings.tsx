import Link from "next/link";
import type { FindingListQuery } from "../lib/finding-filters.ts";
import { FINDING_DEFINITIONS } from "../lib/methodology.ts";

const quarterText = (q: string) => q.replace(/^(\d{4})-([1-4])$/, "$1 yılının $2. çeyreğinde");

/**
 * The finding list with nothing in it (#242). No finding is a valid result, not an error: the rules have thresholds
 * and no quota, so a quarter where nothing passed them is said plainly, with a link to the thresholds that were
 * applied: the selected rule's own definition, or every definition when no rule is selected.
 */
export function EmptyFindings({ query }: { query: FindingListQuery }) {
  const rule = FINDING_DEFINITIONS.find((d) => d.id === query.rule);
  const where = query.quarter ? quarterText(query.quarter) : "Yüklü dönemlerde";
  const filtered = Boolean(query.rule || query.template);
  return (
    <section className="notice" aria-label="Bulgu yok">
      <p>
        {[where, filtered ? "seçili filtrelere uyan" : null, "eşikleri aşan bir değişim yok."]
          .filter(Boolean)
          .join(" ")}
      </p>
      <p className="muted">
        Bu bir hata değildir. Vigil her dönem bulgu üretmek zorunda değildir; bir değişim yalnızca kuralının eşiğini
        aştığında bulgu olarak listelenir.
      </p>
      <p>
        {rule ? (
          <Link href={`/metodoloji#${rule.id}`}>{rule.title}: eşikler ve formül</Link>
        ) : (
          <Link href="/metodoloji#bulgular">Bulgu eşikleri ve metodoloji</Link>
        )}
      </p>
    </section>
  );
}
