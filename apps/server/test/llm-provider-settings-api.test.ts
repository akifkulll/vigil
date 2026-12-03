/**
 * The LLM provider settings (#253), server side, tested apart from their author (CONTRIBUTING rule 5). Written from
 * the issue: each of the four provider types can be saved and tested; the key is write-only, stored on this computer
 * and sent only to the chosen provider; "Bağlantıyı dene" makes one short request and gives a clear error when it
 * fails. The providers are faked: every request is recorded and answered in that provider's own response shape.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ErrorResponse, LlmProvider, LlmTestResult, Settings } from "@vigil/api-types";
import type { Hono } from "hono";
import { createApp } from "../src/api/app.ts";
import { settingsRoutes } from "../src/api/settings.ts";

const KEY = "sk-test-0123456789-secret";

interface Case {
  provider: LlmProvider;
  update: Record<string, unknown>;
  /** Where the test request must go, and the header that must carry the key (none for Ollama). */
  host: string;
  keyHeader: string | null;
  answer: unknown;
}

const CASES: Case[] = [
  {
    provider: "anthropic",
    update: { provider: "anthropic", model: "claude-haiku-5-5", api_key: KEY },
    host: "api.anthropic.com",
    keyHeader: "x-api-key",
    answer: { content: [{ type: "text", text: "OK" }] },
  },
  {
    provider: "gemini",
    update: { provider: "gemini", model: "gemini-2.5-flash", api_key: KEY },
    host: "generativelanguage.googleapis.com",
    keyHeader: "x-goog-api-key",
    answer: { candidates: [{ content: { parts: [{ text: "OK" }] } }] },
  },
  {
    provider: "openai_compatible",
    update: {
      provider: "openai_compatible",
      model: "some/model",
      base_url: "https://llm.example/api/v1",
      api_key: KEY,
    },
    host: "llm.example",
    keyHeader: "authorization",
    answer: { choices: [{ message: { content: "OK" } }] },
  },
  {
    provider: "ollama",
    update: { provider: "ollama", model: "qwen3:8b" },
    host: "127.0.0.1:11434",
    keyHeader: null,
    answer: { message: { content: "OK" } },
  },
];

interface Sent {
  url: URL;
  headers: Headers;
  body: string;
}

let dir: string;
let path: string;
let sent: Sent[];
let reply: (s: Sent) => Response;
let app: Hono;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigil-llm-settings-"));
  path = join(dir, "vigil.settings.json");
  sent = [];
  reply = () => Response.json({});
  const llmFetch = async (url: string, init: RequestInit) => {
    const s = { url: new URL(url), headers: new Headers(init.headers), body: String(init.body ?? "") };
    sent.push(s);
    return reply(s);
  };
  app = createApp({ routes: [settingsRoutes(path, { llmFetch })] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function call(method: string, p: string, body?: unknown) {
  const r = await app.fetch(
    new Request(`http://127.0.0.1${p}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text) as unknown };
}
const save = (llm: unknown) => call("PUT", "/v1/settings", { llm });
const testConnection = (llm?: unknown) => call("POST", "/v1/settings/llm/test", llm);

describe.each(CASES)("$provider", (c) => {
  test("can be saved; the key is kept on disk and never sent back", async () => {
    const put = await save(c.update);
    expect(put.status).toBe(200);
    const get = await call("GET", "/v1/settings");
    for (const r of [put, get]) {
      expect(r.text).not.toContain(KEY);
      expect((r.json as Settings).llm).toMatchObject({ provider: c.provider, api_key_set: c.keyHeader !== null });
    }
    if (c.keyHeader !== null) expect(JSON.parse(readFileSync(path, "utf8")).llm.api_key).toBe(KEY);
  });

  test("can be tested: one short request, to that provider only, with the key in its header only", async () => {
    await save(c.update);
    reply = () => Response.json(c.answer);
    const r = await testConnection();
    expect(r.status).toBe(200);
    expect(r.json as LlmTestResult).toMatchObject({ ok: true, provider: c.provider });
    expect(r.text).not.toContain(KEY);

    expect(sent).toHaveLength(1);
    const [s] = sent;
    expect(s?.url.host).toBe(c.host);
    expect(s?.url.search).not.toContain(KEY);
    expect(s?.body).not.toContain(KEY);
    const carrying = [...(s?.headers.entries() ?? [])].filter(([, v]) => v.includes(KEY)).map(([k]) => k);
    expect(carrying).toEqual(c.keyHeader === null ? [] : [c.keyHeader]);
  });

  test("a failure says so clearly, and the error never repeats the key", async () => {
    await save(c.update);
    // A provider that echoes the key back in its error body, as some do.
    reply = () => Response.json({ error: { message: `invalid key ${KEY}` } }, { status: 401 });
    const r = await testConnection();
    expect(r.status).toBe(200);
    const result = r.json as LlmTestResult;
    expect(result.ok).toBe(false);
    expect(result.message.length).toBeGreaterThan(0);
    // Ollama has no key: whatever it echoes is not a secret of the user's.
    if (c.keyHeader !== null) expect(r.text).not.toContain(KEY);
  });
});

describe("testing before saving", () => {
  test("the values in the form are tested, and nothing is written", async () => {
    await save(CASES[3]?.update);
    const before = readFileSync(path, "utf8");
    reply = () => Response.json(CASES[0]?.answer);
    const r = await testConnection(CASES[0]?.update);
    expect((r.json as LlmTestResult).ok).toBe(true);
    expect(sent[0]?.url.host).toBe("api.anthropic.com");
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("a provider that cannot be reached is an ok: false answer, not an error page", async () => {
    await save(CASES[3]?.update);
    reply = () => {
      throw new TypeError("connect ECONNREFUSED 127.0.0.1:11434");
    };
    const r = await testConnection();
    expect(r.status).toBe(200);
    expect((r.json as LlmTestResult).ok).toBe(false);
  });
});

describe("what is refused", () => {
  test("testing with LLM features off asks to choose a provider first (400), and sends nothing", async () => {
    const r = await testConnection();
    expect(r.status).toBe(400);
    expect((r.json as ErrorResponse).error.code).toBe("invalid_request");
    expect(sent).toEqual([]);
  });

  test("an OpenAI-compatible service without its address is refused (400)", async () => {
    const r = await testConnection({ provider: "openai_compatible", model: "m", api_key: KEY });
    expect(r.status).toBe(400);
    expect(r.text).not.toContain(KEY);
    expect(sent).toEqual([]);
  });

  test("a body that is not a JSON object is refused (400)", async () => {
    const r = await app.fetch(new Request("http://127.0.0.1/v1/settings/llm/test", { method: "POST", body: "[1, 2]" }));
    expect(r.status).toBe(400);
  });
});
