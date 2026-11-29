/**
 * The provider layer (#42, #253): the request each provider expects and the text read from its answer. Expected
 * shapes are written by hand from each provider's public API: Anthropic Messages, Gemini generateContent, OpenAI
 * chat completions, Ollama /api/chat.
 */
import { describe, expect, test } from "bun:test";
import { complete, LlmError, llmHttpRequest, llmResponseText, OLLAMA_DEFAULT_URL, retryDelayMs } from "../src/llm.ts";
import type { StoredLlmSettings } from "../src/settings.ts";

const KEY = "sk-test-not-a-real-key";
const settings = (s: Partial<StoredLlmSettings>): StoredLlmSettings => ({
  provider: "ollama",
  model: "m",
  base_url: null,
  api_key: null,
  ...s,
});
const REQ = { system: "sys", prompt: "hello", maxTokens: 50, json: true };
const body = (init: RequestInit) => JSON.parse(init.body as string);
const headers = (init: RequestInit) => init.headers as Record<string, string>;

describe("requests", () => {
  test("anthropic: messages API, key in x-api-key, system apart from the messages", () => {
    const { url, init } = llmHttpRequest(settings({ provider: "anthropic", model: "claude-x", api_key: KEY }), REQ);
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers(init)["x-api-key"]).toBe(KEY);
    expect(headers(init)["anthropic-version"]).toBe("2023-06-01");
    expect(body(init)).toEqual({
      model: "claude-x",
      max_tokens: 50,
      system: "sys",
      messages: [{ role: "user", content: "hello" }],
    });
  });

  test("gemini: generateContent for the model, key in x-goog-api-key, JSON asked for", () => {
    const { url, init } = llmHttpRequest(settings({ provider: "gemini", model: "gemini-x", api_key: KEY }), REQ);
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
    expect(url).not.toContain(KEY);
    expect(headers(init)["x-goog-api-key"]).toBe(KEY);
    expect(body(init)).toEqual({
      systemInstruction: { parts: [{ text: "sys" }] },
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
      generationConfig: { maxOutputTokens: 50, responseMimeType: "application/json" },
    });
  });

  test("openai_compatible: chat completions at the given address, bearer key when there is one", () => {
    const s = settings({ provider: "openai_compatible", model: "x/y", base_url: "https://openrouter.ai/api/v1/" });
    const withKey = llmHttpRequest({ ...s, api_key: KEY }, REQ);
    expect(withKey.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(headers(withKey.init).authorization).toBe(`Bearer ${KEY}`);
    expect(body(withKey.init)).toEqual({
      model: "x/y",
      max_tokens: 50,
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
      response_format: { type: "json_object" },
    });
    expect(headers(llmHttpRequest(s, REQ).init).authorization).toBeUndefined();
  });

  test("ollama: local address by default, no key, no streaming, JSON format", () => {
    const { url, init } = llmHttpRequest(settings({ model: "qwen" }), REQ);
    expect(url).toBe(`${OLLAMA_DEFAULT_URL}/api/chat`);
    expect(OLLAMA_DEFAULT_URL).toBe("http://127.0.0.1:11434");
    expect(body(init)).toEqual({
      model: "qwen",
      stream: false,
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
      options: { num_predict: 50, temperature: 0 },
      format: "json",
    });
    expect(llmHttpRequest(settings({ base_url: "http://host:1/" }), REQ).url).toBe("http://host:1/api/chat");
  });

  test("a hosted provider without a key, or openai_compatible without an address, is an error", () => {
    expect(() => llmHttpRequest(settings({ provider: "anthropic" }), REQ)).toThrow(LlmError);
    expect(() => llmHttpRequest(settings({ provider: "gemini", api_key: "" }), REQ)).toThrow("no API key");
    expect(() => llmHttpRequest(settings({ provider: "openai_compatible", api_key: KEY }), REQ)).toThrow("base_url");
  });
});

describe("answers", () => {
  test("the text of each provider's answer", () => {
    expect(
      llmResponseText("anthropic", {
        content: [{ type: "text", text: "a" }, { type: "tool_use" }, { type: "text", text: "b" }],
      }),
    ).toBe("ab");
    expect(
      llmResponseText("gemini", {
        candidates: [{ content: { parts: [{ text: "g" }, { text: "x", thought: true }, { text: "h" }] } }],
      }),
    ).toBe("gh");
    expect(llmResponseText("openai_compatible", { choices: [{ message: { content: "o" } }] })).toBe("o");
    expect(llmResponseText("ollama", { message: { role: "assistant", content: "l" } })).toBe("l");
  });

  test("an answer without text is an error", () => {
    for (const p of ["anthropic", "gemini", "openai_compatible", "ollama"] as const)
      expect(() => llmResponseText(p, { error: "x" })).toThrow(LlmError);
  });
});

describe("complete", () => {
  const s = settings({ provider: "anthropic", model: "claude-x", api_key: KEY });

  test("sends the request and returns the text", async () => {
    const seen: string[] = [];
    const text = await complete(s, REQ, {
      fetch: async (url) => {
        seen.push(url);
        return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }));
      },
    });
    expect(text).toBe("ok");
    expect(seen).toEqual(["https://api.anthropic.com/v1/messages"]);
  });

  test("an HTTP error names the status, never the key", async () => {
    const err = await complete(s, REQ, {
      fetch: async () => new Response('{"error":"invalid x-api-key"}', { status: 401 }),
    }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.message).toContain("HTTP 401");
    expect(err.message).not.toContain(KEY);
  });

  test("a network failure or a body that is not JSON is an LlmError", async () => {
    const down = complete(s, REQ, {
      fetch: () => Promise.reject(new Error("connection refused")),
    });
    await expect(down).rejects.toThrow("connection refused");
    await expect(complete(s, REQ, { fetch: async () => new Response("<html>") })).rejects.toThrow("not JSON");
  });

  test("a busy provider is asked again, waiting Retry-After or 2, 4 s", async () => {
    const statuses = [503, 429, 503, 200];
    const waits: number[] = [];
    const text = await complete(s, REQ, {
      fetch: async () => {
        const status = statuses.shift() as number;
        return status === 200
          ? new Response(JSON.stringify({ content: [{ type: "text", text: "late" }] }))
          : new Response("{}", { status, headers: status === 429 ? { "retry-after": "7" } : {} });
      },
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(text).toBe("late");
    expect(waits).toEqual([2000, 7000, 8000]);
  });

  test("after the last try the error is reported; a 4xx other than 429 is not retried", async () => {
    let calls = 0;
    const busy = complete(s, REQ, {
      attempts: 3,
      fetch: async () => {
        calls++;
        return new Response("{}", { status: 503 });
      },
      sleep: async () => {},
    });
    await expect(busy).rejects.toThrow("HTTP 503");
    expect(calls).toBe(3);
    calls = 0;
    const bad = complete(s, REQ, {
      fetch: async () => {
        calls++;
        return new Response("{}", { status: 400 });
      },
      sleep: async () => {},
    });
    await expect(bad).rejects.toThrow("HTTP 400");
    expect(calls).toBe(1);
  });

  test("retryDelayMs: Retry-After in seconds, at most a minute; else doubling from 2 s", () => {
    expect([1, 2, 3].map((n) => retryDelayMs(n, null))).toEqual([2000, 4000, 8000]);
    expect(retryDelayMs(1, "3")).toBe(3000);
    expect(retryDelayMs(1, "600")).toBe(60_000);
    expect(retryDelayMs(2, "Wed, 21 Oct 2026 07:28:00 GMT")).toBe(4000);
    // A rate limit without Retry-After: a minute, for per-minute quotas.
    expect(retryDelayMs(1, null, 429)).toBe(60_000);
    expect(retryDelayMs(1, "5", 429)).toBe(5000);
  });
});
