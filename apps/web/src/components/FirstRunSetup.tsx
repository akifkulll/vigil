"use client";

/**
 * First-run setup screen (#165, #250, #251):
 * - Quarter picker with per-quarter disk estimate, total estimate, and server free space (#250).
 * - Saves selected quarters via `PUT /v1/settings` (#226) and starts `POST /v1/downloads` (#227).
 * - Follows live download progress via SSE `GET /v1/downloads/events`, preserving errors per quarter
 *   and continuing seamlessly after a page reload (#251).
 */
import type { DownloadEvent, DownloadState, Meta, Settings } from "@vigil/api-types";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ApiClientError, api } from "../lib/api.ts";
import {
  applyDownloadEvent,
  buildQuarterOptions,
  ESTIMATED_BYTES_PER_QUARTER,
  estimateDiskBytes,
  FIRST_KAP_QUARTER,
  formatBytes,
  formatQuarterLabel,
  initialProgressMap,
  type QuarterProgress,
  RECOMMENDED_START_QUARTER,
} from "../lib/first-run.ts";
import { Badge, Button } from "./primitives.tsx";

export interface FirstRunSetupProps {
  meta: Meta | null;
  settings: Settings | null;
  downloadState: DownloadState | null;
  /** Optional explicit quarter list (useful in tests). */
  availableQuarters?: readonly string[];
}

const STATUS_LABELS: Record<QuarterProgress["status"], string> = {
  pending: "Sırada",
  running: "İndiriliyor",
  done: "Tamamlandı",
  incomplete: "Eksik tamamlandı",
  failed: "Hata",
};

function parseEventData(raw: string): DownloadEvent | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DownloadEvent> | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") return null;
    return parsed as DownloadEvent;
  } catch {
    return null;
  }
}

export function FirstRunSetup({ meta, settings, downloadState, availableQuarters }: FirstRunSetupProps) {
  const quartersHeadingId = useId();
  const progressHeadingId = useId();
  const [showOlder, setShowOlder] = useState(false);

  const recommendedQuarters = useMemo(
    () => (availableQuarters ? [...availableQuarters] : buildQuarterOptions({ from: RECOMMENDED_START_QUARTER })),
    [availableQuarters],
  );
  const allQuarters = useMemo(
    () => (availableQuarters ? [...availableQuarters] : buildQuarterOptions({ from: FIRST_KAP_QUARTER })),
    [availableQuarters],
  );
  const visibleQuarters = showOlder ? allQuarters : recommendedQuarters;

  const loadedQuarters = useMemo(() => meta?.quarters.map((q) => q.quarter) ?? [], [meta]);
  const loadedSet = useMemo(() => new Set(loadedQuarters), [loadedQuarters]);

  const initialSelected = useMemo(() => {
    if (settings && settings.quarters.length > 0) return settings.quarters;
    if (loadedQuarters.length > 0) return loadedQuarters;
    // Pre-select the latest 4 quarters for an empty installation so the user sees a realistic estimate immediately.
    return recommendedQuarters.slice(0, 4);
  }, [settings, loadedQuarters, recommendedQuarters]);

  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [progress, setProgress] = useState<Record<string, QuarterProgress>>(() =>
    initialProgressMap(settings?.quarters ?? [], meta?.quarters ?? [], downloadState),
  );
  const [freeBytes, setFreeBytes] = useState<number | null>(downloadState?.free_bytes ?? null);
  const [running, setRunning] = useState<boolean>(downloadState?.running ?? false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [streamNotice, setStreamNotice] = useState<string | null>(null);
  const [progressVisible, setProgressVisible] = useState<boolean>(
    () =>
      Boolean(downloadState?.running) ||
      (downloadState?.quarters.length ?? 0) > 0 ||
      Object.keys(initialProgressMap(settings?.quarters ?? [], meta?.quarters ?? [], downloadState)).length > 0,
  );
  const sourceRef = useRef<EventSource | null>(null);

  const estimatedBytes = useMemo(() => estimateDiskBytes(selected, loadedQuarters), [selected, loadedQuarters]);
  const lowDiskSpace = freeBytes !== null && estimatedBytes > freeBytes;

  const progressRows = useMemo(
    () => Object.values(progress).sort((a, b) => b.quarter.localeCompare(a.quarter)),
    [progress],
  );

  const hasReadyData = useMemo(
    () => loadedQuarters.length > 0 || progressRows.some((r) => r.status === "done" || r.stored > 0),
    [loadedQuarters, progressRows],
  );

  const allSelectedFinished = useMemo(
    () =>
      progressRows.length > 0 &&
      progressRows.every((r) => r.status === "done" || r.status === "incomplete" || r.status === "failed"),
    [progressRows],
  );

  const closeStream = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const next = await api.downloads();
      setRunning(next.running);
      setFreeBytes(next.free_bytes);
      setProgress((prev) => {
        const merged = { ...prev };
        for (const row of next.quarters) {
          const existing = merged[row.quarter];
          const errors = existing ? [...existing.errors] : [];
          if (row.error && !errors.includes(row.error)) errors.push(row.error);
          merged[row.quarter] = {
            quarter: row.quarter,
            status: row.status,
            done: Math.max(existing?.done ?? 0, row.files_stored),
            total: Math.max(existing?.total ?? 0, row.files_stored + row.files_failed),
            stored: row.files_stored,
            failed: row.files_failed,
            errors,
          };
        }
        return merged;
      });
    } catch {
      // Keep current client state if the poll fails transiently.
    }
  }, []);

  const connectStream = useCallback(() => {
    if (typeof EventSource === "undefined") return;
    closeStream();
    setStreamNotice(null);
    const es = new EventSource(api.downloadEventsUrl());
    sourceRef.current = es;

    const handle = (raw: string) => {
      const event = parseEventData(raw);
      if (!event) return;
      setProgressVisible(true);
      setProgress((prev) => applyDownloadEvent(prev, event));
      if (event.type === "done") {
        void refreshState();
      }
    };

    const onEvent = (e: Event) => {
      const msg = e as MessageEvent<string>;
      handle(msg.data);
    };

    es.addEventListener("progress", onEvent);
    es.addEventListener("error", (e) => {
      const msg = e as MessageEvent<string>;
      if (typeof msg.data === "string" && msg.data.length > 0) {
        handle(msg.data);
      } else if (es.readyState === EventSource.CLOSED) {
        setStreamNotice("Canlı bağlantı kapandı. İndirme sunucuda sürer; sayfayı yenileyerek durumu görebilirsiniz.");
      }
    });
    es.addEventListener("done", onEvent);
    es.onmessage = onEvent;
  }, [closeStream, refreshState]);

  const hasPending = running || progressRows.some((r) => r.status === "pending" || r.status === "running");

  // Resume live progress automatically when reloading a page with an active or unfinished download (#251).
  useEffect(() => {
    if (hasPending) {
      connectStream();
    }
    return () => closeStream();
  }, [closeStream, connectStream, hasPending]);

  useEffect(() => {
    if (allSelectedFinished && !running) {
      closeStream();
    }
  }, [allSelectedFinished, running, closeStream]);

  const toggleQuarter = (quarter: string) => {
    setSelected((prev) => (prev.includes(quarter) ? prev.filter((q) => q !== quarter) : [...prev, quarter]));
  };

  const handleStart = async () => {
    if (selected.length === 0) return;
    setActionError(null);
    setSubmitting(true);
    const ordered = [...selected].sort();
    try {
      await api.updateSettings({ quarters: ordered });
      const started = await api.startDownload({ quarters: ordered });
      setRunning(started.running);
      setProgressVisible(true);
      setProgress((prev) => {
        const next = { ...prev };
        for (const q of ordered) {
          if (!next[q] || next[q].status === "failed" || next[q].status === "incomplete") {
            next[q] = {
              quarter: q,
              status: "pending",
              done: 0,
              total: 0,
              stored: 0,
              failed: 0,
              errors: [],
            };
          }
        }
        return next;
      });
      connectStream();
      void refreshState();
    } catch (cause) {
      const message = cause instanceof ApiClientError ? cause.message : "İndirme başlatılamadı.";
      setActionError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h1>İlk kurulum</h1>
          <p className="muted">
            Vigil tüm verileri bilgisayarınızda tutar. İndirmek istediğiniz KAP dönemlerini seçin; ham dosyalar dönem
            başına yaklaşık {formatBytes(ESTIMATED_BYTES_PER_QUARTER)} alan kullanır.
          </p>
        </div>
        {hasReadyData && (
          <Link href="/bulgular" className="button button-primary">
            Bulgulara git
          </Link>
        )}
      </div>

      {actionError && (
        <output className="notice notice-error" role="alert">
          {actionError}
        </output>
      )}

      <section className="panel" aria-labelledby={quartersHeadingId}>
        <div className="panel-header">
          <div>
            <h2 id={quartersHeadingId}>Dönem seçimi</h2>
            <p className="muted">
              İstediğiniz çeyrekleri işaretleyin; sonradan Ayarlar sayfasından değiştirebilirsiniz.
            </p>
          </div>
          <div className="button-row">
            <Button onClick={() => setSelected(recommendedQuarters.slice(0, 4))}>Son 4 çeyrek</Button>
            <Button onClick={() => setSelected(recommendedQuarters)}>2023/4 – son dönem</Button>
            <Button onClick={() => setSelected([])}>Temizle</Button>
          </div>
        </div>

        <fieldset className="quarter-fieldset">
          <legend className="sr-only">İndirilecek KAP dönemleri</legend>
          <ul className="quarter-grid">
            {visibleQuarters.map((quarter) => {
              const checked = selected.includes(quarter);
              const alreadyLoaded = loadedSet.has(quarter);
              return (
                <li key={quarter}>
                  <label className="quarter-option" data-checked={checked}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleQuarter(quarter)}
                      disabled={submitting}
                    />
                    <span className="quarter-option-main">
                      <strong>{formatQuarterLabel(quarter)}</strong>
                      <span className="muted quarter-option-size">
                        {alreadyLoaded ? "Yüklü" : `~${formatBytes(ESTIMATED_BYTES_PER_QUARTER)}`}
                      </span>
                    </span>
                    {alreadyLoaded && <Badge>İndirildi</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>

        {!availableQuarters && (
          <div>
            <Button onClick={() => setShowOlder((v) => !v)}>
              {showOlder ? "Yalnızca 2023/4 sonrasını göster" : "Daha eski dönemleri göster (2009–2023)"}
            </Button>
          </div>
        )}

        <div className="disk-summary" aria-live="polite">
          <dl className="disk-metrics">
            <div>
              <dt>Seçili dönem</dt>
              <dd>{selected.length} dönem</dd>
            </div>
            <div>
              <dt>Tahmini disk gereksinimi</dt>
              <dd>{formatBytes(estimatedBytes)}</dd>
            </div>
            <div>
              <dt>Boş disk alanı</dt>
              <dd>{freeBytes === null ? "Ölçülemedi" : formatBytes(freeBytes)}</dd>
            </div>
          </dl>

          {lowDiskSpace && (
            <output className="notice notice-warning">
              Boş disk alanı tahmini gereksinimden az. Daha az dönem seçebilir veya diskte yer açabilirsiniz.
            </output>
          )}

          <div className="button-row">
            <Button className="button-primary" onClick={handleStart} disabled={submitting || selected.length === 0}>
              {submitting
                ? "Başlatılıyor..."
                : running
                  ? "Yeni seçimleri kuyruğa ekle"
                  : "Seçimi kaydet ve indirmeyi başlat"}
            </Button>
            {progressRows.length > 0 && (
              <Button onClick={() => setProgressVisible((v) => !v)}>
                {progressVisible ? "İlerleme panelini gizle" : "İlerleme panelini aç"}
              </Button>
            )}
          </div>
        </div>
      </section>

      {progressRows.length > 0 && progressVisible && (
        <section className="panel" aria-labelledby={progressHeadingId} aria-live="polite">
          <div className="panel-header">
            <div>
              <h2 id={progressHeadingId}>İndirme durumu</h2>
              <p className="muted">
                Dönemler sırayla indirilir. Bu sayfayı kapatıp yeniden açsanız bile indirme sunucuda devam eder.
              </p>
            </div>
            <Badge>{running ? "Devam ediyor" : "Güncel"}</Badge>
          </div>

          {streamNotice && <p className="muted">{streamNotice}</p>}

          <ul className="progress-list">
            {progressRows.map((row) => (
              <li key={row.quarter} className="progress-item">
                <div className="progress-item-header">
                  <strong>{formatQuarterLabel(row.quarter)}</strong>
                  <Badge>{STATUS_LABELS[row.status]}</Badge>
                </div>
                {row.status === "running" && (
                  <progress
                    className="progress-bar"
                    max={row.total > 0 ? row.total : undefined}
                    value={row.total > 0 ? row.done : undefined}
                    aria-label={`${formatQuarterLabel(row.quarter)} indirme ilerlemesi`}
                  />
                )}
                <p className="muted progress-item-meta">
                  {row.status === "pending" && "Sırada bekliyor."}
                  {row.status === "running" &&
                    (row.total > 0
                      ? `${row.done} / ${row.total} dosya kaydedildi.`
                      : "Toplu arşiv dosyası KAP sunucusundan indiriliyor...")}
                  {row.status === "done" && `${row.stored} dosya kaydedildi.`}
                  {row.status === "incomplete" &&
                    `${row.stored} dosya kaydedildi, ${row.failed} dosya alınamadı. Diğer dönemler devam eder.`}
                  {row.status === "failed" && "Bu dönem indirilemedi. Diğer dönemler devam eder."}
                </p>
                {row.errors.length > 0 && (
                  <ul className="error-list">
                    {row.errors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>

          {hasReadyData && (
            <div className="button-row">
              <Link href="/bulgular" className="button button-primary">
                Bulgulara git
              </Link>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
