/**
 * Explicit "not computable" state (#84): missing or invalid inputs must never look like zero or blank.
 * Shows why a value cannot be computed and what data would be needed. Used standalone on metric views
 * and inside `SourcedValue` (#234) popovers.
 */
import type { Reason, ReasonCode } from "@vigil/api-types";

/** Turkish fallback descriptions for every API `ReasonCode`, used when a reason has no message. */
export const REASON_LABELS: Readonly<Record<ReasonCode, string>> = {
  missing_input: "Gerekli kalem raporda bulunamadı.",
  zero_denominator: "Payda sıfır olduğu için oran hesaplanamadı.",
  template_not_supported: "Bu şablon türü desteklenmiyor.",
  period_mismatch: "Karşılaştırılacak dönemler uyuşmuyor.",
  blocked_by_check: "Veri kontrolü geçmediği için hesaplama yapılmadı.",
  not_applicable: "Bu metrik bu şirket şablonuna uygulanmaz.",
};

export interface NotComputableProps {
  reason: Reason;
  /** Show the "Hesaplanamaz" status badge. Set `false` when the trigger already displays it (e.g. inside `SourcedValue`). */
  showStatus?: boolean;
}

export function NotComputable({ reason, showStatus = true }: NotComputableProps) {
  const message = reason.message.trim() || REASON_LABELS[reason.code];
  return (
    <div className="not-computable" data-reason-code={reason.code}>
      {showStatus && <span className="badge not-computable-status">Hesaplanamaz</span>}
      <p className="not-computable-reason">{message}</p>
      {reason.needs.length > 0 && <p className="not-computable-needs">Gereken veri: {reason.needs.join(", ")}</p>}
    </div>
  );
}
