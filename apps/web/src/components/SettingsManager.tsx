"use client";

/**
 * Settings page interactive manager (#173, #252, #253):
 * 1. Quarters & disk usage per quarter with two-step removal confirmation (#252).
 * 2. Optional LLM provider (none, Anthropic, Gemini, OpenAI-compatible, Ollama) with write-only API key,
 *    "Bağlantıyı dene" test request, and clear privacy/off notices (#253).
 * 3. Rebuild DuckDB from the Zova archive with explicit confirmation (#173, #162).
 */
import type { LlmTestResult, QuarterRemoved, RebuildResult, Settings, StorageSummary } from "@vigil/api-types";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import { ApiClientError, api } from "../lib/api.ts";
import {
  buildLlmUpdatePayload,
  defaultModelForProvider,
  formatQuarter,
  formatStorageBytes,
  LLM_PROVIDER_OPTIONS,
  OLLAMA_DEFAULT_URL,
  type ProviderChoice,
  providerMeta,
  providerNeedsApiKey,
  providerUsesBaseUrl,
} from "../lib/settings-ui.ts";
import { Badge, Button, Table } from "./primitives.tsx";

export interface SettingsManagerProps {
  initialSettings: Settings | null;
  initialStorage: StorageSummary | null;
}

export function SettingsManager({ initialSettings, initialStorage }: SettingsManagerProps) {
  const quartersHeadingId = useId();
  const llmHeadingId = useId();
  const rebuildHeadingId = useId();
  const providerId = useId();
  const modelId = useId();
  const baseUrlId = useId();
  const apiKeyId = useId();
  const addQuarterId = useId();

  const [settings, setSettings] = useState<Settings | null>(initialSettings);
  const [storage, setStorage] = useState<StorageSummary | null>(initialStorage);

  // Quarter management (#252)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [removingQuarter, setRemovingQuarter] = useState<string | null>(null);
  const [quarterNotice, setQuarterNotice] = useState<string | null>(null);
  const [quarterError, setQuarterError] = useState<string | null>(null);
  const [newQuarter, setNewQuarter] = useState("");
  const [addingQuarter, setAddingQuarter] = useState(false);

  // Optional LLM provider form (#253)
  const initialProvider: ProviderChoice = initialSettings?.llm?.provider ?? "none";
  const [provider, setProvider] = useState<ProviderChoice>(initialProvider);
  const [model, setModel] = useState<string>(initialSettings?.llm?.model ?? "");
  const [baseUrl, setBaseUrl] = useState<string>(initialSettings?.llm?.base_url ?? "");
  const [apiKey, setApiKey] = useState<string>("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [savingLlm, setSavingLlm] = useState(false);
  const [llmNotice, setLlmNotice] = useState<string | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);

  // Database rebuild (#173, #162)
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildResult, setRebuildResult] = useState<RebuildResult | null>(null);
  const [rebuildError, setRebuildError] = useState<string | null>(null);

  const selectedMeta = providerMeta(provider);
  const savedKeyForProvider = Boolean(settings?.llm?.api_key_set && settings.llm.provider === provider && !clearApiKey);

  const handleProviderChange = (next: ProviderChoice) => {
    setProvider(next);
    setApiKey("");
    setClearApiKey(false);
    setTestResult(null);
    setLlmNotice(null);
    setLlmError(null);
    if (next === "none") {
      setModel("");
      setBaseUrl("");
    } else if (settings?.llm?.provider === next) {
      setModel(settings.llm.model);
      setBaseUrl(settings.llm.base_url ?? (next === "ollama" ? OLLAMA_DEFAULT_URL : ""));
    } else {
      setModel(defaultModelForProvider(next));
      setBaseUrl(next === "ollama" ? OLLAMA_DEFAULT_URL : "");
    }
  };

  const handleRemoveQuarter = async (quarter: string) => {
    setRemovingQuarter(quarter);
    setQuarterError(null);
    setQuarterNotice(null);
    try {
      const removed: QuarterRemoved = await api.removeQuarter(quarter);
      const [nextStorage, nextSettings] = await Promise.all([api.storage(), api.settings()]);
      setStorage(nextStorage);
      setSettings(nextSettings);
      setConfirmRemove(null);
      setQuarterNotice(
        `${formatQuarter(removed.quarter)} kaldırıldı (${removed.removed_files} dosya, ${removed.removed_reports} rapor; ${formatStorageBytes(removed.freed_bytes)} alan açıldı).`,
      );
    } catch (cause) {
      setQuarterError(cause instanceof ApiClientError ? cause.message : "Dönem kaldırılamadı.");
    } finally {
      setRemovingQuarter(null);
    }
  };

  const handleAddQuarter = async (e: FormEvent) => {
    e.preventDefault();
    const q = newQuarter.trim();
    if (!q) return;
    setAddingQuarter(true);
    setQuarterError(null);
    setQuarterNotice(null);
    try {
      const merged = [...new Set([...(settings?.quarters ?? []), q])].sort();
      const saved = await api.updateSettings({ quarters: merged });
      await api.startDownload({ quarters: [q] });
      setSettings(saved);
      setNewQuarter("");
      setQuarterNotice(
        `${formatQuarter(q)} indirme kuyruğuna eklendi. Canlı ilerlemeyi İlk kurulum sayfasından izleyebilirsiniz.`,
      );
    } catch (cause) {
      setQuarterError(cause instanceof ApiClientError ? cause.message : "Dönem eklenemedi.");
    } finally {
      setAddingQuarter(false);
    }
  };

  const handleSaveLlm = async (e: FormEvent) => {
    e.preventDefault();
    setSavingLlm(true);
    setLlmError(null);
    setLlmNotice(null);
    setTestResult(null);
    try {
      const llmPayload = buildLlmUpdatePayload({ provider, model, baseUrl, apiKey, clearApiKey });
      const saved = await api.updateSettings({ llm: llmPayload });
      setSettings(saved);
      // Clear the write-only input immediately after save so no key stays in the DOM.
      setApiKey("");
      setClearApiKey(false);
      setLlmNotice(
        saved.llm === null
          ? "LLM özellikleri kapatıldı."
          : `${providerMeta(saved.llm.provider).label} ayarları kaydedildi.`,
      );
    } catch (cause) {
      setLlmError(cause instanceof ApiClientError ? cause.message : "Ayarlar kaydedilemedi.");
    } finally {
      setSavingLlm(false);
    }
  };

  const handleTestLlm = async () => {
    if (provider === "none") return;
    setTestingLlm(true);
    setLlmError(null);
    setTestResult(null);
    try {
      const payload = buildLlmUpdatePayload({ provider, model, baseUrl, apiKey, clearApiKey });
      if (!payload) return;
      const result = await api.testLlm(payload);
      setTestResult(result);
    } catch (cause) {
      setLlmError(cause instanceof ApiClientError ? cause.message : "Bağlantı testi başarısız oldu.");
    } finally {
      setTestingLlm(false);
    }
  };

  const handleRebuild = async () => {
    setRebuilding(true);
    setRebuildError(null);
    setRebuildResult(null);
    try {
      const res = await api.rebuildDatabase();
      setRebuildResult(res);
      setConfirmRebuild(false);
      const nextStorage = await api.storage();
      setStorage(nextStorage);
    } catch (cause) {
      setRebuildError(cause instanceof ApiClientError ? cause.message : "Veritabanı yeniden oluşturulamadı.");
    } finally {
      setRebuilding(false);
    }
  };

  const storedQuarters = storage?.quarters ?? [];

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h1>Ayarlar</h1>
          <p className="muted">
            Yerel veri klasörü, saklanan KAP dönemleri, isteğe bağlı LLM sağlayıcısı ve veritabanı bakımı.
          </p>
        </div>
        {settings && <Badge>{settings.data_dir}</Badge>}
      </div>

      {/* 1. Quarters & Disk Usage (#252) */}
      <section className="panel" aria-labelledby={quartersHeadingId}>
        <div className="panel-header">
          <div>
            <h2 id={quartersHeadingId}>Dönemler ve disk kullanımı</h2>
            <p className="muted">Bilgisayarınızda saklanan KAP dönemlerini ve kullandıkları disk alanını yönetin.</p>
          </div>
          <Link href="/kurulum" className="button">
            İlk kurulum / Toplu dönem seçimi
          </Link>
        </div>

        <dl className="disk-metrics">
          <div>
            <dt>Toplam kullanılan alan</dt>
            <dd>{storage ? formatStorageBytes(storage.total_bytes) : "—"}</dd>
          </div>
          <div>
            <dt>Boş disk alanı</dt>
            <dd>{storage?.free_bytes == null ? "Ölçülemedi" : formatStorageBytes(storage.free_bytes)}</dd>
          </div>
          <div>
            <dt>Kayıtlı dönem</dt>
            <dd>{storedQuarters.length}</dd>
          </div>
        </dl>

        {quarterNotice && <output className="notice">{quarterNotice}</output>}
        {quarterError && (
          <output className="notice notice-error" role="alert">
            {quarterError}
          </output>
        )}

        {storedQuarters.length === 0 ? (
          <p className="muted">Henüz indirilmiş dönem bulunmuyor. İlk kurulum sayfasından dönem indirebilirsiniz.</p>
        ) : (
          <Table caption="Saklanan dönemler ve disk kullanımı">
            <thead>
              <tr>
                <th scope="col">Dönem</th>
                <th scope="col">Ham dosya</th>
                <th scope="col">Yüklü rapor</th>
                <th scope="col">Disk kullanımı</th>
                <th scope="col">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {storedQuarters.map((q) => (
                <tr key={q.quarter}>
                  <td>
                    <strong>{formatQuarter(q.quarter)}</strong>
                  </td>
                  <td>{q.files}</td>
                  <td>{q.reports}</td>
                  <td>{formatStorageBytes(q.size_bytes)}</td>
                  <td>
                    {confirmRemove === q.quarter ? (
                      <div className="button-row">
                        <Button
                          className="button-danger"
                          disabled={removingQuarter === q.quarter}
                          onClick={() => handleRemoveQuarter(q.quarter)}
                        >
                          {removingQuarter === q.quarter ? "Kaldırılıyor..." : "Evet, kaldır"}
                        </Button>
                        <Button onClick={() => setConfirmRemove(null)} disabled={removingQuarter === q.quarter}>
                          Vazgeç
                        </Button>
                      </div>
                    ) : (
                      <Button onClick={() => setConfirmRemove(q.quarter)}>Kaldır</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        <form className="inline-form" onSubmit={handleAddQuarter}>
          <label htmlFor={addQuarterId} className="search-label">
            Yeni dönem indir
          </label>
          <input
            id={addQuarterId}
            type="text"
            className="text-input"
            value={newQuarter}
            onChange={(e) => setNewQuarter(e.target.value)}
            placeholder="YYYY-Q (ör. 2026-2)"
            pattern="^\d{4}-[1-4]$"
          />
          <Button type="submit" disabled={addingQuarter || newQuarter.trim().length === 0}>
            {addingQuarter ? "Ekleniyor..." : "İndirmeyi başlat"}
          </Button>
        </form>
      </section>

      {/* 2. Optional LLM Provider (#253) */}
      <section className="panel" aria-labelledby={llmHeadingId}>
        <div className="panel-header">
          <div>
            <h2 id={llmHeadingId}>İsteğe bağlı LLM sağlayıcısı</h2>
            <p className="muted">
              Bulgu açıklamaları için kendi sağlayıcınızı veya yerel bir Ollama modelini seçebilirsiniz.
            </p>
          </div>
          <Badge>{provider === "none" ? "Kapalı" : selectedMeta.label}</Badge>
        </div>

        {provider === "none" && (
          <output className="notice">
            LLM özellikleri şu an kapalı. Vigil tüm metrikleri ve bulguları LLM kullanmadan yerel olarak hesaplar.
          </output>
        )}

        {llmNotice && <output className="notice">{llmNotice}</output>}
        {llmError && (
          <output className="notice notice-error" role="alert">
            {llmError}
          </output>
        )}

        <form className="settings-form" onSubmit={handleSaveLlm}>
          <div className="form-field">
            <label htmlFor={providerId}>Sağlayıcı</label>
            <select
              id={providerId}
              className="text-input"
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as ProviderChoice)}
            >
              {LLM_PROVIDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="muted field-help">{selectedMeta.description}</p>
          </div>

          {provider !== "none" && (
            <>
              <div className="form-field">
                <label htmlFor={modelId}>Model adı</label>
                <input
                  id={modelId}
                  type="text"
                  className="text-input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={selectedMeta.defaultModel}
                  required
                />
              </div>

              {providerUsesBaseUrl(provider) && (
                <div className="form-field">
                  <label htmlFor={baseUrlId}>Sağlayıcı adresi (URL)</label>
                  <input
                    id={baseUrlId}
                    type="url"
                    className="text-input"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={selectedMeta.baseUrlPlaceholder}
                    required={provider === "openai_compatible"}
                  />
                </div>
              )}

              {providerNeedsApiKey(provider) && (
                <div className="form-field">
                  <label htmlFor={apiKeyId}>API anahtarı</label>
                  <input
                    id={apiKeyId}
                    type="password"
                    className="text-input"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (e.target.value.length > 0) setClearApiKey(false);
                    }}
                    autoComplete="off"
                    placeholder={savedKeyForProvider ? "Değiştirmek için yeni anahtar girin" : "API anahtarınız"}
                  />
                  {savedKeyForProvider && (
                    <div className="button-row">
                      <span className="muted field-help">Kayıtlı anahtar mevcut (güvenlik nedeniyle gösterilmez).</span>
                      <Button onClick={() => setClearApiKey(true)}>Kayıtlı anahtarı sil</Button>
                    </div>
                  )}
                  {clearApiKey && <p className="muted field-help">Kaydettiğinizde mevcut anahtar kaldırılacak.</p>}
                </div>
              )}
            </>
          )}

          <p className="notice">{selectedMeta.privacyNote}</p>

          {testResult && (
            <output className={testResult.ok ? "notice" : "notice notice-error"}>
              {testResult.ok
                ? `Bağlantı doğrulandı (${testResult.provider} · ${testResult.model}).`
                : `Bağlantı kurulamadı: ${testResult.message}`}
            </output>
          )}

          <div className="button-row">
            <Button type="submit" className="button-primary" disabled={savingLlm}>
              {savingLlm ? "Kaydediliyor..." : "Ayarları kaydet"}
            </Button>
            {provider !== "none" && (
              <Button onClick={handleTestLlm} disabled={testingLlm || model.trim().length === 0}>
                {testingLlm ? "Deneniyor..." : "Bağlantıyı dene"}
              </Button>
            )}
          </div>
        </form>
      </section>

      {/* 3. Rebuild Database (#173, #162) */}
      <section className="panel" aria-labelledby={rebuildHeadingId}>
        <div className="panel-header">
          <div>
            <h2 id={rebuildHeadingId}>Veritabanını yeniden oluştur</h2>
            <p className="muted">
              DuckDB veritabanı Zova arşivinden türetilir. KAP&apos;tan yeniden indirme yapmadan tüm rapor, metrik ve
              bulguları baştan hesaplayabilirsiniz.
            </p>
          </div>
        </div>

        {rebuildError && (
          <output className="notice notice-error" role="alert">
            {rebuildError}
          </output>
        )}

        {rebuildResult && (
          <output className="notice">
            Yeniden oluşturma tamamlandı: {rebuildResult.loaded} / {rebuildResult.disclosures} bildirim yüklendi,{" "}
            {rebuildResult.findings} bulgu hesaplandı
            {rebuildResult.failed > 0 ? `, ${rebuildResult.failed} dosya okunamadı` : ""}.
          </output>
        )}

        {confirmRebuild ? (
          <div className="confirm-box">
            <p>
              DuckDB veritabanındaki tüm tablolar Zova arşivinden yeniden oluşturulacak. Devam etmek istiyor musunuz?
            </p>
            <div className="button-row">
              <Button className="button-primary" onClick={handleRebuild} disabled={rebuilding}>
                {rebuilding ? "Yeniden oluşturuluyor..." : "Onayla ve yeniden oluştur"}
              </Button>
              <Button onClick={() => setConfirmRebuild(false)} disabled={rebuilding}>
                Vazgeç
              </Button>
            </div>
          </div>
        ) : (
          <div className="button-row">
            <Button onClick={() => setConfirmRebuild(true)}>Veritabanını yeniden oluştur</Button>
          </div>
        )}
      </section>
    </div>
  );
}
