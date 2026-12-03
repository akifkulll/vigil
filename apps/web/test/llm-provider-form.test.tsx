/**
 * The LLM provider form (#253), tested apart from its author (CONTRIBUTING rule 5). Written from the issue:
 * provider choice (none by default, Anthropic, Gemini, OpenAI-compatible, Ollama); a model name with a suggested
 * default; an address field for OpenAI-compatible services and Ollama (default http://127.0.0.1:11434); a key field
 * only for providers that need one, write-only, never shown again after saving; a "Bağlantıyı dene" button; and an
 * explanation of where data goes. Turkish UI wording follows docs/legal.md.
 */
import { describe, expect, test } from "bun:test";
import type { LlmProvider, Settings } from "@vigil/api-types";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsManager } from "../src/components/SettingsManager.tsx";
import {
  buildLlmUpdatePayload,
  LLM_PROVIDER_OPTIONS,
  OLLAMA_DEFAULT_URL,
  providerMeta,
  providerNeedsApiKey,
  providerUsesBaseUrl,
} from "../src/lib/settings-ui.ts";

const PROVIDERS: LlmProvider[] = ["anthropic", "gemini", "openai_compatible", "ollama"];
const KEYED: LlmProvider[] = ["anthropic", "gemini", "openai_compatible"];

const settings = (llm: Settings["llm"]): Settings => ({ data_dir: "/data", quarters: ["2026-2"], llm });
const page = (llm: Settings["llm"]) =>
  renderToStaticMarkup(<SettingsManager initialSettings={settings(llm)} initialStorage={null} />);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const saved = (provider: LlmProvider): Settings["llm"] => ({
  provider,
  model: providerMeta(provider).defaultModel,
  base_url:
    provider === "openai_compatible" ? "https://llm.example/v1" : provider === "ollama" ? OLLAMA_DEFAULT_URL : null,
  api_key_set: provider !== "ollama",
});

describe("the choice of provider", () => {
  test("off is the first choice and the default, then the four provider types", () => {
    expect(LLM_PROVIDER_OPTIONS.map((p) => p.value)).toEqual(["none", ...PROVIDERS]);
    const html = page(null);
    expect(text(html)).toContain("LLM özellikleri şu an kapalı");
  });

  test.each(PROVIDERS)("%s has a suggested model the user can change", (p) => {
    expect(providerMeta(p).defaultModel.trim().length).toBeGreaterThan(0);
    const html = page(saved(p));
    expect(html).toContain(`value="${providerMeta(p).defaultModel}"`);
    expect(html).not.toMatch(/<input[^>]*value="[^"]*"[^>]*readonly/i);
  });

  test("an address only for OpenAI-compatible services and Ollama; Ollama's default is the local one", () => {
    expect(PROVIDERS.filter(providerUsesBaseUrl)).toEqual(["openai_compatible", "ollama"]);
    expect(providerMeta("ollama").defaultBaseUrl).toBe("http://127.0.0.1:11434");
    expect(page(saved("anthropic"))).not.toContain("Sağlayıcı adresi");
    expect(page(saved("openai_compatible"))).toContain("Sağlayıcı adresi");
  });
});

describe("the key", () => {
  test("a key field only for the providers that need one", () => {
    expect(PROVIDERS.filter(providerNeedsApiKey)).toEqual(KEYED);
    expect(page(saved("ollama"))).not.toContain('type="password"');
  });

  test.each(KEYED)("%s: a saved key is never in the page; the field starts empty and is not autofilled", (p) => {
    const html = page(saved(p));
    const field = /<input[^>]*type="password"[^>]*>/.exec(html)?.[0] ?? "";
    expect(field).not.toBe("");
    expect(field).toContain('value=""');
    expect(field).toMatch(/autocomplete="off"/i);
    expect(text(html)).toContain("Kayıtlı anahtar mevcut");
  });

  test("the payload sends a key only when one is typed, removes it only when asked, and never for Ollama", () => {
    const form = { model: "m", baseUrl: "", apiKey: "", clearApiKey: false };
    expect(buildLlmUpdatePayload({ ...form, provider: "anthropic" })).toEqual({ provider: "anthropic", model: "m" });
    expect(buildLlmUpdatePayload({ ...form, provider: "anthropic", apiKey: "  k  " })?.api_key).toBe("k");
    expect(buildLlmUpdatePayload({ ...form, provider: "anthropic", clearApiKey: true })?.api_key).toBeNull();
    expect(buildLlmUpdatePayload({ ...form, provider: "ollama", apiKey: "k" })).toEqual({
      provider: "ollama",
      model: "m",
      base_url: OLLAMA_DEFAULT_URL,
    });
    expect(buildLlmUpdatePayload({ ...form, provider: "none" })).toBeNull();
  });
});

describe("where the data goes", () => {
  test.each(["anthropic", "gemini", "openai_compatible"] as const)(
    "%s: finding data goes to the provider; the key stays on this computer",
    (p) => {
      const note = providerMeta(p).privacyNote.toLocaleLowerCase("tr-TR");
      expect(note).toContain("gönderilir");
      expect(note).toContain("bu bilgisayarda");
      expect(text(page(saved(p)))).toContain(providerMeta(p).privacyNote);
    },
  );

  test("Ollama: nothing leaves the computer", () => {
    expect(providerMeta("ollama").privacyNote.toLocaleLowerCase("tr-TR")).toMatch(/bilgisayar/);
    expect(providerMeta("ollama").privacyNote.toLocaleLowerCase("tr-TR")).not.toContain("sunucularına gönderilir");
  });
});

describe("the page", () => {
  test.each(PROVIDERS)("%s: a 'Bağlantıyı dene' button", (p) => {
    expect(text(page(saved(p)))).toContain("Bağlantıyı dene");
  });

  test("Turkish wording: no 'sinyal', no directive words (docs/legal.md)", () => {
    for (const p of [null, ...PROVIDERS.map(saved)]) {
      expect(text(page(p)).toLocaleLowerCase("tr-TR")).not.toMatch(/sinyal|tavsiye|hedef fiyat/);
    }
  });
});
