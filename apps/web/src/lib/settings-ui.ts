/**
 * Pure domain helpers for the Settings page (#173, #252, #253):
 * - LLM provider catalog, suggested defaults, write-only payload construction.
 * - Byte and quarter formatting.
 */
import type { LlmProvider, LlmSettingsUpdate } from "@vigil/api-types";

export type ProviderChoice = "none" | LlmProvider;

export interface ProviderOption {
  value: ProviderChoice;
  label: string;
  description: string;
  defaultModel: string;
  defaultBaseUrl: string;
  needsApiKey: boolean;
  usesBaseUrl: boolean;
  baseUrlPlaceholder: string;
  privacyNote: string;
}

export const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434";

export const LLM_PROVIDER_OPTIONS: readonly ProviderOption[] = [
  {
    value: "none",
    label: "Kapalı (varsayılan)",
    description: "LLM özellikleri kullanılmaz; tüm finansal hesaplamalar yerel olarak çalışır.",
    defaultModel: "",
    defaultBaseUrl: "",
    needsApiKey: false,
    usesBaseUrl: false,
    baseUrlPlaceholder: "",
    privacyNote: "LLM kapalıyken hiçbir veri dış servise gönderilmez.",
  },
  {
    value: "anthropic",
    label: "Anthropic",
    description: "Kendi Anthropic API anahtarınızla Claude modellerini kullanır.",
    defaultModel: "claude-sonnet-4-5",
    defaultBaseUrl: "",
    needsApiKey: true,
    usesBaseUrl: false,
    baseUrlPlaceholder: "",
    privacyNote:
      "Bulgu açıklaması istendiğinde ilgili bulgu verileri Anthropic sunucularına gönderilir. API anahtarınız yalnızca bu bilgisayarda saklanır ve yalnızca seçilen sağlayıcıya gönderilir.",
  },
  {
    value: "gemini",
    label: "Google Gemini",
    description: "Kendi Google Gemini API anahtarınızla çalışır.",
    defaultModel: "gemini-2.5-flash",
    defaultBaseUrl: "",
    needsApiKey: true,
    usesBaseUrl: false,
    baseUrlPlaceholder: "",
    privacyNote:
      "Bulgu açıklaması istendiğinde ilgili bulgu verileri Google Gemini sunucularına gönderilir. API anahtarınız yalnızca bu bilgisayarda saklanır ve yalnızca seçilen sağlayıcıya gönderilir.",
  },
  {
    value: "openai_compatible",
    label: "OpenAI uyumlu servis (OpenRouter, OpenCode, Groq vb.)",
    description: "OpenAI uyumlu HTTP API sunan herhangi bir sağlayıcı (ücretsiz katmanlar dahil).",
    defaultModel: "openai/gpt-4o-mini",
    defaultBaseUrl: "",
    needsApiKey: true,
    usesBaseUrl: true,
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
    privacyNote:
      "Bulgu açıklaması istendiğinde ilgili bulgu verileri belirttiğiniz adrese gönderilir. API anahtarınız yalnızca bu bilgisayarda saklanır ve yalnızca seçilen sağlayıcıya gönderilir.",
  },
  {
    value: "ollama",
    label: "Ollama (yerel)",
    description: "Bilgisayarınızda çalışan yerel model; API anahtarı gerekmez.",
    defaultModel: "qwen3:8b",
    defaultBaseUrl: OLLAMA_DEFAULT_URL,
    needsApiKey: false,
    usesBaseUrl: true,
    baseUrlPlaceholder: OLLAMA_DEFAULT_URL,
    privacyNote: "Ollama yerel olarak çalışır; hiçbir bulgu verisi veya dosya bilgisayarınızdan dışarı çıkmaz.",
  },
];

export function providerMeta(choice: ProviderChoice): ProviderOption {
  return LLM_PROVIDER_OPTIONS.find((p) => p.value === choice) ?? (LLM_PROVIDER_OPTIONS[0] as ProviderOption);
}

export function defaultModelForProvider(provider: LlmProvider): string {
  return providerMeta(provider).defaultModel;
}

export function providerNeedsApiKey(choice: ProviderChoice): boolean {
  return providerMeta(choice).needsApiKey;
}

export function providerUsesBaseUrl(choice: ProviderChoice): boolean {
  return providerMeta(choice).usesBaseUrl;
}

export interface LlmFormState {
  provider: ProviderChoice;
  model: string;
  baseUrl: string;
  apiKey: string;
  clearApiKey: boolean;
}

/**
 * Build the `SettingsUpdate["llm"]` payload from the form state.
 * - `none` → `null` (turns LLM off and deletes any saved key).
 * - Leaving `apiKey` blank keeps an existing saved key for the same provider (`api_key` omitted).
 * - Setting `clearApiKey` sends `api_key: null`.
 * - `ollama` never sends an API key.
 */
export function buildLlmUpdatePayload(form: LlmFormState): LlmSettingsUpdate | null {
  if (form.provider === "none") return null;

  const payload: LlmSettingsUpdate = {
    provider: form.provider,
    model: form.model.trim(),
  };

  if (providerUsesBaseUrl(form.provider)) {
    const trimmedUrl = form.baseUrl.trim();
    if (trimmedUrl.length > 0) {
      payload.base_url = trimmedUrl;
    } else if (form.provider === "ollama") {
      payload.base_url = OLLAMA_DEFAULT_URL;
    }
  }

  if (providerNeedsApiKey(form.provider)) {
    const trimmedKey = form.apiKey.trim();
    if (form.clearApiKey) {
      payload.api_key = null;
    } else if (trimmedKey.length > 0) {
      payload.api_key = trimmedKey;
    }
  }

  return payload;
}

const GB = 1_000_000_000;
const MB = 1_000_000;

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace(".", ",")} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  return "< 1 MB";
}

export function formatQuarter(quarter: string): string {
  const m = /^(\d{4})-([1-4])$/.exec(quarter);
  if (!m) return quarter;
  return `${m[1]} · ${m[2]}. çeyrek`;
}
