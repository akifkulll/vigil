/**
 * Helpers for the company list page (#169): Turkish-character search folding, deduplication of multi-ticker
 * companies, template labels, latest-report formatting, and paginated loading from the API.
 */
import type { Company, Template } from "@vigil/api-types";
import { type ApiClient, api } from "./api.ts";

export const TEMPLATE_LABELS: Readonly<Record<Template, string>> = {
  general: "Genel",
  banks: "Banka",
  "par-banks": "Katılım bankası",
  finance: "Finans",
  holding: "Holding",
  insurance: "Sigorta",
};

const FOLD: Readonly<Record<string, string>> = {
  ı: "i",
  ş: "s",
  ğ: "g",
  ü: "u",
  ö: "o",
  ç: "c",
  â: "a",
  î: "i",
  û: "u",
};

/**
 * Fold Turkish letters and case the same way as the server (`apps/server/src/companies.ts`), so `işbank`,
 * `ISBANK` and `İş Bank` match `TÜRKİYE İŞ BANKASI A.Ş.`.
 */
export function turkishSearchKey(text: string): string {
  return text
    .toLocaleLowerCase("tr-TR")
    .normalize("NFC")
    .replace(/[ışğüöçâîû]/g, (c) => FOLD[c] ?? c)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const compactKey = (text: string): string => turkishSearchKey(text).replaceAll(" ", "");

/** Keep each company once (by primary code) and deduplicate its ticker list. */
export function dedupeCompanies(companies: readonly Company[]): Company[] {
  const byCode = new Map<string, Company>();
  for (const company of companies) {
    const existing = byCode.get(company.code);
    const codes = [...new Set([company.code, ...(existing?.codes ?? []), ...company.codes])];
    if (existing) {
      byCode.set(company.code, { ...existing, codes });
    } else {
      byCode.set(company.code, { ...company, codes });
    }
  }
  return [...byCode.values()];
}

/** Filter companies on the page by any ticker (including hyphenated groups like `ADB-ADBNK`) or company name. */
export function filterCompanies(companies: readonly Company[], query: string): Company[] {
  const term = compactKey(query);
  if (term === "") return [...companies];
  return companies.filter((company) => {
    const candidates = [company.code, ...company.codes, company.codes.join("-"), company.title ?? ""];
    return candidates.some((candidate) => compactKey(candidate).includes(term));
  });
}

export function formatLatestReport(report: Company["latest_report"]): string {
  return report ? `${report.year} · ${report.quarter}. çeyrek` : "Rapor yok";
}

const MAX_PAGES = 50;

/** Load every company from the API (real or mock) by walking `next_cursor`. */
export async function loadAllCompanies(client: Pick<ApiClient, "companies"> = api): Promise<Company[]> {
  const all: Company[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await client.companies(cursor ? { limit: 200, cursor } : { limit: 200 });
    all.push(...res.items);
    if (!res.next_cursor) break;
    cursor = res.next_cursor;
  }
  return dedupeCompanies(all);
}
