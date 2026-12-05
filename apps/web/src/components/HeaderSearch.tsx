"use client";

/**
 * Header company search bar (#254): search-as-you-type against `GET /v1/companies?q=` (#217) from any page,
 * with Turkish-character support and full keyboard navigation (ArrowUp, ArrowDown, Enter, Escape).
 */
import type { Company } from "@vigil/api-types";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { type ApiClient, api } from "../lib/api.ts";
import { dedupeCompanies, filterCompanies } from "../lib/companies.ts";

const RESULT_LIMIT = 8;
const DEFAULT_DEBOUNCE_MS = 150;

export const companyPath = (code: string) => `/sirketler/${encodeURIComponent(code)}`;

export interface HeaderSearchProps {
  client?: Pick<ApiClient, "companies">;
  onNavigate?: (href: string) => void;
  debounceMs?: number;
}

export function HeaderSearch({ client = api, onNavigate, debounceMs = DEFAULT_DEBOUNCE_MS }: HeaderSearchProps) {
  const inputId = useId();
  const listboxId = useId();
  const optionPrefix = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Company[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const requestIdRef = useRef(0);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed === "") {
      requestIdRef.current += 1;
      setResults([]);
      setLoading(false);
      setFailed(false);
      setActiveIndex(-1);
      return;
    }

    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailed(false);

    const run = async () => {
      try {
        const res = await client.companies({ q: trimmed, limit: RESULT_LIMIT });
        if (requestIdRef.current !== requestId) return;
        const deduped = dedupeCompanies(res.items);
        const filtered = filterCompanies(deduped, trimmed);
        setResults(filtered.length > 0 ? filtered : deduped);
        setActiveIndex(-1);
      } catch {
        if (requestIdRef.current !== requestId) return;
        setResults([]);
        setFailed(true);
        setActiveIndex(-1);
      } finally {
        if (requestIdRef.current === requestId) setLoading(false);
      }
    };

    if (debounceMs <= 0) {
      void run();
      return;
    }

    const timer = setTimeout(() => void run(), debounceMs);
    return () => clearTimeout(timer);
  }, [client, debounceMs, trimmed]);

  const goTo = (company: Company) => {
    const href = companyPath(company.code);
    setOpen(false);
    setActiveIndex(-1);
    setQuery("");
    if (onNavigate) onNavigate(href);
    else window.location.assign(href);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setActiveIndex(-1);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open && trimmed !== "") setOpen(true);
      if (results.length > 0) setActiveIndex((i) => (i + 1) % results.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open && trimmed !== "") setOpen(true);
      if (results.length > 0) setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1));
      return;
    }
    if (e.key === "Enter" && trimmed !== "") {
      const chosen = activeIndex >= 0 ? results[activeIndex] : results[0];
      if (chosen) {
        e.preventDefault();
        goTo(chosen);
      }
    }
  };

  const showList = open && trimmed !== "";
  const activeOptionId = activeIndex >= 0 && results[activeIndex] ? `${optionPrefix}-${activeIndex}` : undefined;

  return (
    <div className="header-search">
      <label htmlFor={inputId} className="sr-only">
        Şirket ara
      </label>
      <input
        id={inputId}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        className="header-search-input"
        value={query}
        placeholder="Şirket ara (ör. KATMR, İş Bankası)"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (trimmed !== "") setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
      />
      {showList && (
        <div id={listboxId} role="listbox" aria-label="Şirket arama sonuçları" className="header-search-results">
          {loading && <p className="header-search-status muted">Aranıyor…</p>}
          {!loading && failed && <p className="header-search-status muted">Arama şu an yapılamıyor.</p>}
          {!loading && !failed && results.length === 0 && (
            <p className="header-search-status muted">Eşleşen şirket bulunamadı.</p>
          )}
          {!loading &&
            !failed &&
            results.map((company, index) => {
              const selected = index === activeIndex;
              return (
                <Link
                  key={company.code}
                  id={`${optionPrefix}-${index}`}
                  href={companyPath(company.code)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected}
                  className="header-search-option header-search-link"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    if (onNavigate) {
                      e.preventDefault();
                      goTo(company);
                    } else {
                      setOpen(false);
                      setActiveIndex(-1);
                      setQuery("");
                    }
                  }}
                >
                  <span className="header-search-code">{company.code}</span>
                  <span className="header-search-title muted">{company.title ?? "Unvan bilgisi yok"}</span>
                </Link>
              );
            })}
        </div>
      )}
    </div>
  );
}
