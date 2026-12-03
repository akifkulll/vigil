import Link from "next/link";
import { STATEMENT_VIEWS, type StatementView } from "../lib/company-page.ts";
import { PERIOD_TYPE_LABELS } from "./PeriodLabel.tsx";

/**
 * The 3-month / cumulative toggle of the company page (#245). Each option is a link that asks the API for the other
 * view (`?gosterim=`): 3-month values come from the 3-month columns as filed, never computed in the browser. The
 * selected view is said in full under the toggle, and the column labels of the table change with it.
 */
export function ViewToggle({ selected, href }: { selected: StatementView; href: (id: string) => string }) {
  return (
    <div className="view-toggle">
      <nav aria-label="Dönem gösterimi" className="segmented">
        {STATEMENT_VIEWS.map((v) => (
          <Link
            key={v.id}
            href={href(v.id)}
            aria-current={v.view === selected ? "true" : undefined}
            className={v.view === selected ? "button button-primary" : "button"}
          >
            {v.label}
          </Link>
        ))}
      </nav>
      <p className="muted">Gösterilen: {PERIOD_TYPE_LABELS[selected].full}</p>
    </div>
  );
}
