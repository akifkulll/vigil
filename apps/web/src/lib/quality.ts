import type { Quality } from "@vigil/api-types";

/** Turkish labels of a report's quality status, shared by the quality page (#171) and the company page (#243). */
export const QUALITY_LABELS: Readonly<Record<Quality, string>> = {
  pass: "Geçti",
  fail: "Geçemedi",
  known_error: "Bilinen hata",
  not_checked: "Kontrol edilmedi",
  parse_error: "Okunamadı",
  no_values: "Değer yok",
};

/** Statuses a reader should notice before trusting the numbers: the checks failed, or the file could not be read. */
export const needsAttention = (quality: Quality) =>
  quality === "fail" || quality === "parse_error" || quality === "no_values";
