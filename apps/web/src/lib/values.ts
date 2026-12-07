/**
 * Text for API values (#234), shared by server and client components: `SourcedValue` shows values through these, and
 * pages can call them directly (a function exported from a "use client" module cannot be called on the server).
 */
import type { Value } from "@vigil/api-types";
import {
  type AmountScale,
  formatAmount,
  formatAmountNumber,
  formatPercentage,
  formatPercentagePoints,
} from "./format.ts";

/** The statement a KAP table holds, from its role code (`general_role_310003` -> income statement). */
export function statementOfTable(table: string): string {
  const role = /_role_(\d+)$/.exec(table)?.[1] ?? "";
  if (role.startsWith("2105")) return "Nazım hesaplar";
  if (role.startsWith("21")) return "Finansal durum tablosu (bilanço)";
  if (role.startsWith("31")) return "Kâr veya zarar tablosu";
  if (role.startsWith("41") || role.startsWith("42")) return "Diğer kapsamlı gelir tablosu";
  if (role.startsWith("51") || role.startsWith("52")) return "Nakit akış tablosu";
  if (role.startsWith("61")) return "Özkaynak değişim tablosu";
  return table;
}

export interface ValueFormat {
  /** Amounts in TL, thousand or million TL. */
  scale?: AmountScale;
  /** Leave the amount's unit out, when a table shows it once. */
  bare?: boolean;
}

/** The value as text: amounts in TL, ratios as percentages, basis points as percentage points. */
export function formatValue(value: Value, { scale = "tl", bare = false }: ValueFormat = {}): string {
  if (value.status === "not_reported") return "—";
  if (value.status === "not_computable") return "Hesaplanamaz";
  switch (value.unit) {
    case "TRY":
      return bare ? formatAmountNumber(BigInt(value.value), scale) : formatAmount(BigInt(value.value), scale);
    case "ratio":
      return formatPercentage(value.value);
    case "bps": {
      if (/^-?\d+$/.test(value.value)) return formatPercentagePoints(BigInt(value.value));
      if (value.value.trim() === "") return value.value;
      const parsed = Number(value.value);
      if (!Number.isFinite(parsed)) return value.value;
      return formatPercentagePoints(BigInt(Math.round(parsed)));
    }
    case "days":
      return `${value.value} gün`;
    default:
      return value.value;
  }
}
