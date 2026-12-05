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
  const [resolvedQuery, setResolvedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const requestIdRef = useRef(0);
  const optionRefs = useRef<(HTMLAnchorElement | null)[]>([]);

  const trimmed = query.trim();

  useEffect(() => {
    setResults([]);
    setResolvedQuery("");
    setActiveIndex(-1);

    if (trimmed === "") {
      requestIdRef.current += 1;
      setLoading(false);
      setFailed(false);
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
        setResolvedQuery(trimmed);
        setActiveIndex(-1);
      } catch {
        if (requestIdRef.current !== requestId) return;
        setResults([]);
        setResolvedQuery(trimmed);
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

  const closeAndReset = () => {
    setOpen(false);
    setActiveIndex(-1);
    setQuery("");
  };

  const goTo = (company: Company, index?: number) => {
    const href = companyPath(company.code);
    if (onNavigate) {
      closeAndReset();
      onNavigate(href);
      return;
    }
    const link = index !== undefined ? optionRefs.current[index] : null;
    if (link) {
      link.click();
      return;
    }
    closeAndReset();
    window.location.assign(href);
  };

  const currentResults = !loading && !failed && resolvedQuery === trimmed ? results : [];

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
      if (currentResults.length > 0) setActiveIndex((i) => (i + 1) % currentResults.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open && trimmed !== "") setOpen(true);
      if (currentResults.length > 0) setActiveIndex((i) => (i <= 0 ? currentResults.length - 1 : i - 1));
      return;
    }
    if (e.key === "Enter" && trimmed !== "") {
      if (currentResults.length === 0) return;
      const chosenIndex = activeIndex >= 0 ? activeIndex : 0;
      const chosen = currentResults[chosenIndex];
      if (chosen) {
        e.preventDefault();
        goTo(chosen, chosenIndex);
      }
    }
  };

  const showDropdown = open && trimmed !== "";
  const showListbox = showDropdown && currentResults.length > 0;
  const statusMessage = !showDropdown
    ? ""
    : loading
      ? "Aranıyor…"
      : failed
        ? "Arama şu an yapılamıyor."
        : resolvedQuery === trimmed && currentResults.length === 0
          ? "Eşleşen şirket bulunamadı."
          : "";
  const activeOptionId =
    showListbox && activeIndex >= 0 && currentResults[activeIndex] ? `${optionPrefix}-${activeIndex}` : undefined;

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
        aria-expanded={showListbox}
        aria-controls={showListbox ? listboxId : undefined}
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
      <output className={statusMessage ? "header-search-status muted" : "sr-only"} aria-live="polite">
        {statusMessage}
      </output>
      {showListbox && (
        <div id={listboxId} role="listbox" aria-label="Şirket arama sonuçları" className="header-search-results">
          {currentResults.map((company, index) => {
            const selected = index === activeIndex;
            return (
              <Link
                key={company.code}
                ref={(el) => {
                  optionRefs.current[index] = el;
                }}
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
                    goTo(company, index);
                  } else {
                    closeAndReset();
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
