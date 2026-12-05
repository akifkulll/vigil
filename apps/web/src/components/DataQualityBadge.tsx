/**
 * Data quality badge (#236): shows whether a report passed the consistency checks, has a known filing error,
 * was not checked, or failed, with a tooltip explaining why. Reuses the shared labels and attention rule from
 * `lib/quality.ts`.
 */
import type { Quality } from "@vigil/api-types";
import { needsAttention, QUALITY_LABELS } from "../lib/quality.ts";

export const QUALITY_REASONS: Readonly<Record<Quality, string>> = {
  pass: "Tüm zorunlu tutarlılık kontrolleri geçti.",
  known_error: "Kayıtlı bir KAP dosyalama hatası içeriyor (bilinen hata).",
  not_checked:
    "Bu rapor için tutarlılık kontrolleri tanımlı değil: yalnızca genel şablon kontrol edilir ya da gereken satırlar dosyada yok.",
  fail: "Zorunlu tutarlılık kontrollerinden en az biri geçemedi.",
  parse_error: "Dosya ayrıştırılamadığı için değerler okunamadı.",
  no_values: "Dosyada okunabilir finansal değer bulunamadı.",
};

export interface DataQualityBadgeProps {
  quality: Quality;
  /** Specific reason (e.g. from `/v1/quality` or a check failure); falls back to a default Turkish explanation. */
  reason?: string | null;
  /** Optional prefix before the status label, such as `"Kalite: "`. */
  prefix?: string;
}

export function DataQualityBadge({ quality, reason, prefix }: DataQualityBadgeProps) {
  const label = QUALITY_LABELS[quality];
  const tooltip = reason?.trim() || QUALITY_REASONS[quality];
  const className = needsAttention(quality) ? "badge badge-attention" : "badge";

  return (
    <span data-quality={quality} title={tooltip} className={className}>
      {prefix ? `${prefix}${label}` : label}
      <span className="sr-only">: {tooltip}</span>
    </span>
  );
}
