/**
 * The same-origin proxy (#435): in the Docker setup the page is on 127.0.0.1:3000 and the API on 127.0.0.1:8787, so a
 * browser calling the API directly is cross-origin and the API (no CORS headers, on purpose) is blocked. The browser
 * calls `/v1/...` on the web app instead, and the route handler forwards it.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ErrorResponse } from "@vigil/api-types";
import { createClient, type Fetch, pickApiUrl, proxyApiRequest } from "../src/lib/api.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const PAGE = "http://127.0.0.1:3000";
const API = "http://server:8787";

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  signal: AbortSignal | null;
}

/** A fake API that records what reached it. */
function upstream(answer: (sent: Sent) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const sent: Sent[] = [];
  const send: Fetch = async (url, init) => {
    const s: Sent = {
      url,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body ? new TextDecoder().decode(init.body as ArrayBuffer) : null,
      signal: init?.signal ?? null,
    };
    sent.push(s);
    return answer(s);
  };
  return { sent, send };
}

const browser = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  new Request(`${PAGE}${path}`, { ...init, headers: { host: "127.0.0.1:3000", ...init.headers } });

describe("forwarding", () => {
  test("the path and the query go to VIGIL_API_URL unchanged", async () => {
    const { sent, send } = upstream();
    const r = await proxyApiRequest(browser("/v1/findings?rule=gross_margin_change&quarter=2026-2"), `${API}/`, send);
    expect(r.status).toBe(200);
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ["GET", `${API}/v1/findings?rule=gross_margin_change&quarter=2026-2`],
    ]);
  });

  test("a PUT keeps its body and content type; cookies and other browser headers stay behind", async () => {
    const { sent, send } = upstream();
    const body = JSON.stringify({ quarters: ["2026-2"] });
    await proxyApiRequest(
      browser("/v1/settings", {
        method: "PUT",
        body,
        headers: { "content-type": "application/json", origin: PAGE, cookie: "a=b", "user-agent": "x" },
      }),
      API,
      send,
    );
    expect(sent[0]?.method).toBe("PUT");
    expect(sent[0]?.body).toBe(body);
    expect(sent[0]?.headers).toEqual({ "content-type": "application/json" });
  });

  test("the API's status, error body and content type come back as they are", async () => {
    const error: ErrorResponse = { error: { code: "not_found", message: "Bulgu yok.", details: {} } };
    const { send } = upstream(() => Response.json(error, { status: 404 }));
    const r = await proxyApiRequest(browser("/v1/findings/x"), API, send);
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toStartWith("application/json");
    expect(await r.json()).toEqual(error);
  });

  test("DELETE is forwarded too (quarter removal, #191)", async () => {
    const { sent, send } = upstream();
    await proxyApiRequest(browser("/v1/quarters/2025-4", { method: "DELETE", headers: { origin: PAGE } }), API, send);
    expect(sent[0]?.method).toBe("DELETE");
  });
});

describe("server-sent events (#227, #251)", () => {
  test("events arrive one by one, before the stream ends, and Last-Event-ID reaches the API", async () => {
    let push: (s: string) => void = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (s) => controller.enqueue(new TextEncoder().encode(s));
      },
    });
    const { sent, send } = upstream(
      () => new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } }),
    );
    const r = await proxyApiRequest(
      browser("/v1/downloads/events", { headers: { "last-event-id": "7", accept: "text/event-stream" } }),
      API,
      send,
    );
    expect(sent[0]?.headers).toEqual({ "last-event-id": "7", accept: "text/event-stream" });
    expect(r.headers.get("content-type")).toBe("text/event-stream");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(r.headers.get("x-accel-buffering")).toBe("no");

    const reader = (r.body as ReadableStream<Uint8Array>).getReader();
    push('id: 8\nevent: progress\ndata: {"type":"progress","quarter":"2026-2","done":1,"total":3}\n\n');
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("id: 8");
    await reader.cancel();
  });

  test("a closed page closes the request to the API", async () => {
    const { sent, send } = upstream(() => new Response(new ReadableStream()));
    const page = new AbortController();
    await proxyApiRequest(new Request(`${PAGE}/v1/downloads/events`, { signal: page.signal }), API, send);
    page.abort();
    expect(sent[0]?.signal?.aborted).toBe(true);
  });
});

describe("refusing what should not pass", () => {
  test.each(["POST", "PUT", "DELETE"])("%s from another site is refused before it reaches the API", async (method) => {
    const { sent, send } = upstream();
    const r = await proxyApiRequest(
      browser("/v1/downloads", {
        method,
        body: method === "DELETE" ? undefined : "{}",
        headers: { origin: "https://evil.example" },
      }),
      API,
      send,
    );
    expect(r.status).toBe(403);
    expect(((await r.json()) as ErrorResponse).error.code).toBe("invalid_request");
    expect(sent).toEqual([]);
  });

  test("a write from the page itself, or without Origin (curl, scripts), goes through", async () => {
    const { sent, send } = upstream();
    await proxyApiRequest(
      browser("/v1/downloads", { method: "POST", body: "{}", headers: { origin: PAGE } }),
      API,
      send,
    );
    await proxyApiRequest(browser("/v1/downloads", { method: "POST", body: "{}" }), API, send);
    expect(sent).toHaveLength(2);
  });

  test("the API being down is the API's own error shape, not a crash", async () => {
    const r = await proxyApiRequest(browser("/v1/meta"), API, async () => {
      throw new TypeError("connect ECONNREFUSED");
    });
    expect(r.status).toBe(503);
    const body = (await r.json()) as ErrorResponse;
    expect(body.error.code).toBe("not_ready");
    expect(body.error.message).not.toContain("ECONNREFUSED");
  });
});

describe("the browser stays on the page's origin", () => {
  test("its client builds relative /v1 URLs, the event stream included", async () => {
    const urls: string[] = [];
    const client = createClient({
      baseUrl: pickApiUrl({ onServer: false, serverUrl: API }),
      fetch: async (url) => {
        urls.push(url);
        return Response.json({ added: [], running: false });
      },
    });
    await client.startDownload({ quarters: ["2026-2"] });
    expect(urls).toEqual(["/v1/downloads"]);
    expect(client.downloadEventsUrl()).toBe("/v1/downloads/events");
  });

  test("the route handler forwards every method the client uses, and reads VIGIL_API_URL at run time", () => {
    const route = readFileSync(join(import.meta.dir, "..", "src", "app", "v1", "[...path]", "route.ts"), "utf8");
    for (const method of ["GET", "POST", "PUT", "DELETE"]) expect(route).toContain(`handle as ${method}`);
    expect(route).toContain("process.env.VIGIL_API_URL");
    expect(route).toContain('dynamic = "force-dynamic"');
  });

  test("no API address is built into the image any more", () => {
    for (const file of ["apps/web/Dockerfile", "docker-compose.yml", "apps/web/src/lib/api.ts"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain("NEXT_PUBLIC_API_URL");
    }
  });
});
