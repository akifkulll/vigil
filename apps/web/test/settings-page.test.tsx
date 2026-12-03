/**
 * Settings page (#173, #252, #253): disk usage per quarter with removal confirmation,
 * optional LLM provider form (none, Anthropic, Gemini, OpenAI-compatible, Ollama) with write-only API key
 * and "Bağlantıyı dene" button, clear off/privacy notices, and database rebuild confirmation.
 */
import { describe, expect, test } from "bun:test";
import type { Settings, StorageSummary } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsManager } from "../src/components/SettingsManager.tsx";
import {
  buildLlmUpdatePayload,
  defaultModelForProvider,
  LLM_PROVIDER_OPTIONS,
  providerNeedsApiKey,
  providerUsesBaseUrl,
} from "../src/lib/settings-ui.ts";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("settings-ui helpers (#253)", () => {
  test("exposes all four LLM providers plus off (none) with defaults", () => {
    expect(LLM_PROVIDER_OPTIONS.map((p) => p.value)).toEqual([
      "none",
      "anthropic",
      "gemini",
      "openai_compatible",
      "ollama",
    ]);
    expect(defaultModelForProvider("anthropic").length).toBeGreaterThan(0);
    expect(defaultModelForProvider("gemini").length).toBeGreaterThan(0);
    expect(defaultModelForProvider("openai_compatible").length).toBeGreaterThan(0);
    expect(defaultModelForProvider("ollama").length).toBeGreaterThan(0);
    expect(providerNeedsApiKey("ollama")).toBe(false);
    expect(providerNeedsApiKey("anthropic")).toBe(true);
    expect(providerUsesBaseUrl("ollama")).toBe(true);
    expect(providerUsesBaseUrl("openai_compatible")).toBe(true);
    expect(providerUsesBaseUrl("anthropic")).toBe(false);
  });

  test("builds write-only LLM payloads: omits unchanged key, sends null when cleared, null when off", () => {
    expect(
      buildLlmUpdatePayload({ provider: "none", model: "", baseUrl: "", apiKey: "", clearApiKey: false }),
    ).toBeNull();

    expect(
      buildLlmUpdatePayload({
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        baseUrl: "",
        apiKey: "",
        clearApiKey: false,
      }),
    ).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
    });

    expect(
      buildLlmUpdatePayload({
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        baseUrl: "",
        apiKey: "",
        clearApiKey: true,
      }),
    ).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      api_key: null,
    });

    expect(
      buildLlmUpdatePayload({
        provider: "ollama",
        model: "qwen3:8b",
        baseUrl: "http://127.0.0.1:11434",
        apiKey: "ignored",
        clearApiKey: false,
      }),
    ).toEqual({
      provider: "ollama",
      model: "qwen3:8b",
      base_url: "http://127.0.0.1:11434",
    });
  });
});

describe("SettingsManager component (#173, #252, #253)", () => {
  const storage: StorageSummary = {
    total_bytes: 2_300_000_000,
    free_bytes: 40_000_000_000,
    quarters: [
      { quarter: "2026-2", files: 520, reports: 518, size_bytes: 1_200_000_000 },
      { quarter: "2026-1", files: 510, reports: 505, size_bytes: 1_100_000_000 },
    ],
  };

  test("renders disk usage per quarter, clear notice when LLM is off, and rebuild section", () => {
    const settings: Settings = { data_dir: "/data", quarters: ["2026-1", "2026-2"], llm: null };
    const html = renderToStaticMarkup(<SettingsManager initialSettings={settings} initialStorage={storage} />);
    const shown = text(html);

    expect(shown).toContain("2026 · 2. çeyrek");
    expect(shown).toContain("1,2 GB");
    expect(shown).toContain("2,3 GB");
    expect(shown).toContain("40,0 GB");
    expect(shown).toContain("Kaldır");
    expect(shown).toContain("LLM özellikleri şu an kapalı");
    expect(shown).toContain("Veritabanını yeniden oluştur");
    expect(html).not.toContain('type="password"');
  });

  test("renders hosted provider fields with write-only key indicator, test button, and data-flow notice", () => {
    const settings: Settings = {
      data_dir: "/data",
      quarters: ["2026-2"],
      llm: { provider: "anthropic", model: "claude-sonnet-4-5", base_url: null, api_key_set: true },
    };
    const html = renderToStaticMarkup(<SettingsManager initialSettings={settings} initialStorage={storage} />);
    const shown = text(html);

    expect(shown).toContain("Bağlantıyı dene");
    expect(shown).toContain("Kayıtlı anahtar mevcut");
    expect(shown).toContain("yalnızca seçilen sağlayıcıya");
    expect(html).toContain('type="password"');
    expect(html).not.toContain("base_url");
  });

  test("renders Ollama without an API key input and explains local privacy", () => {
    const settings: Settings = {
      data_dir: "/data",
      quarters: ["2026-2"],
      llm: { provider: "ollama", model: "qwen3:8b", base_url: "http://127.0.0.1:11434", api_key_set: false },
    };
    const html = renderToStaticMarkup(<SettingsManager initialSettings={settings} initialStorage={storage} />);
    const shown = text(html);

    expect(html).toContain("http://127.0.0.1:11434");
    expect(html).not.toContain('type="password"');
    expect(shown).toContain("bilgisayarınızdan dışarı çıkmaz");
    expect(shown).toContain("Bağlantıyı dene");
  });
});
