/**
 * Calling the model the user chose in the settings (#253, #42). Vigil is not tied to one company: the same request
 * goes to Anthropic, Google Gemini, any OpenAI-compatible service or a local Ollama, over plain HTTP, with no SDK.
 * With no provider set, LLM features are off and nothing here is called.
 *
 * The key is sent only to the provider it belongs to, and never appears in an error message.
 */
import type { StoredLlmSettings } from "./settings.ts";

export class LlmError extends Error {
  override name = "LlmError";
}

export interface LlmRequest {
  system: string;
  prompt: string;
  /** Upper bound on the answer's length, in tokens. */
  maxTokens?: number;
  /** Ask for a JSON object; providers that can enforce it do. */
  json?: boolean;
}

export const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434";
const ANTHROPIC_URL = "https://api.anthropic.com";
const GEMINI_URL = "https://generativelanguage.googleapis.com";

const trimSlash = (u: string) => u.replace(/\/+$/, "");

function needKey(s: StoredLlmSettings): string {
  if (s.api_key === null || s.api_key === "") throw new LlmError(`${s.provider}: no API key in the settings`);
  return s.api_key;
}

/** The HTTP request for one completion. Pure, so the request shape of every provider can be tested. */
export function llmHttpRequest(s: StoredLlmSettings, r: LlmRequest): { url: string; init: RequestInit } {
  const maxTokens = r.maxTokens ?? 1024;
  const json = { "content-type": "application/json" };
  switch (s.provider) {
    case "anthropic":
      return {
        url: `${trimSlash(s.base_url ?? ANTHROPIC_URL)}/v1/messages`,
        init: {
          method: "POST",
          headers: { ...json, "x-api-key": needKey(s), "anthropic-version": "2023-06-01" },
          body: JSON.stringify({
            model: s.model,
            max_tokens: maxTokens,
            system: r.system,
            messages: [{ role: "user", content: r.prompt }],
          }),
        },
      };
    case "gemini":
      return {
        url: `${trimSlash(s.base_url ?? GEMINI_URL)}/v1beta/models/${encodeURIComponent(s.model)}:generateContent`,
        init: {
          method: "POST",
          headers: { ...json, "x-goog-api-key": needKey(s) },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: r.system }] },
            contents: [{ role: "user", parts: [{ text: r.prompt }] }],
            generationConfig: {
              maxOutputTokens: maxTokens,
              ...(r.json ? { responseMimeType: "application/json" } : {}),
            },
          }),
        },
      };
    case "openai_compatible": {
      if (s.base_url === null) throw new LlmError("openai_compatible: no base_url in the settings");
      const auth: Record<string, string> = s.api_key ? { authorization: `Bearer ${s.api_key}` } : {};
      return {
        url: `${trimSlash(s.base_url)}/chat/completions`,
        init: {
          method: "POST",
          headers: { ...json, ...auth },
          body: JSON.stringify({
            model: s.model,
            max_tokens: maxTokens,
            messages: [
              { role: "system", content: r.system },
              { role: "user", content: r.prompt },
            ],
            ...(r.json ? { response_format: { type: "json_object" } } : {}),
          }),
        },
      };
    }
    case "ollama":
      return {
        url: `${trimSlash(s.base_url ?? OLLAMA_DEFAULT_URL)}/api/chat`,
        init: {
          method: "POST",
          headers: json,
          body: JSON.stringify({
            model: s.model,
            stream: false,
            messages: [
              { role: "system", content: r.system },
              { role: "user", content: r.prompt },
            ],
            options: { num_predict: maxTokens, temperature: 0 },
            ...(r.json ? { format: "json" } : {}),
          }),
        },
      };
  }
}

/** The answer's text from a provider's response body. */
export function llmResponseText(provider: StoredLlmSettings["provider"], body: unknown): string {
  // biome-ignore lint/suspicious/noExplicitAny: provider responses are read defensively below
  const b = body as any;
  let text: unknown;
  if (provider === "anthropic")
    text = Array.isArray(b?.content)
      ? b.content
          .filter((c: { type?: string }) => c?.type === "text")
          .map((c: { text?: string }) => c.text ?? "")
          .join("")
      : undefined;
  else if (provider === "gemini")
    text = Array.isArray(b?.candidates?.[0]?.content?.parts)
      ? b.candidates[0].content.parts
          .filter((p: { thought?: boolean }) => p.thought !== true)
          .map((p: { text?: string }) => p.text ?? "")
          .join("")
      : undefined;
  else if (provider === "openai_compatible") text = b?.choices?.[0]?.message?.content;
  else text = b?.message?.content;
  if (typeof text !== "string") throw new LlmError(`${provider}: no text in the response`);
  return text;
}

export interface CompleteOptions {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  /** Tries for a busy provider (HTTP 429 or 5xx), the first included. Default 4. */
  attempts?: number;
  /** Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** Statuses that say "try again later": rate limits and a busy or failing server. */
const RETRY = new Set([429, 500, 502, 503, 504]);

/**
 * Wait before try `n` (1 = the first retry): Retry-After when the provider gives it (at most a minute); else a minute
 * for a rate limit (429: per-minute quotas), 2, 4, 8 s for a busy server.
 */
export function retryDelayMs(n: number, retryAfter: string | null, status = 503): number {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 60) * 1000;
  return status === 429 ? 60_000 : 2000 * 2 ** (n - 1);
}

/** One completion with the configured provider. A busy provider is asked again, with a growing wait. */
export async function complete(s: StoredLlmSettings, r: LlmRequest, options: CompleteOptions = {}): Promise<string> {
  const { url, init } = llmHttpRequest(s, r);
  const doFetch = options.fetch ?? ((u: string, i: RequestInit) => fetch(u, i));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const attempts = options.attempts ?? 4;
  for (let n = 1; ; n++) {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(options.timeoutMs ?? 120_000) });
    } catch (e) {
      throw new LlmError(`${s.provider}: request failed: ${(e as Error).message}`);
    }
    const text = await res.text();
    if (RETRY.has(res.status) && n < attempts) {
      await sleep(retryDelayMs(n, res.headers.get("retry-after"), res.status));
      continue;
    }
    if (!res.ok) throw new LlmError(`${s.provider}: HTTP ${res.status}: ${text.slice(0, 200)}`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new LlmError(`${s.provider}: the response is not JSON`);
    }
    return llmResponseText(s.provider, body);
  }
}
