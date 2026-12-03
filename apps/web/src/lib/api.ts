/**
 * The web app's only way to reach the Vigil API (#232, docs/API.md). Pages and components call these functions;
 * nothing else in `src` calls `fetch` (a test guards it).
 *
 * - Typed by `@vigil/api-types`, so a contract change breaks the type check here.
 * - Errors: every failure becomes an `ApiClientError` with the API's error code; network failures and bad
 *   responses get their own codes, so pages handle one type.
 * - Amounts stay strings in responses; read them with `toBigInt` (one place), never `Number()`.
 */
import {
  type Company,
  type CompanyDetail,
  type DownloadRequest,
  type DownloadStarted,
  type DownloadState,
  type ErrorCode,
  type ErrorResponse,
  type FactVersionsResponse,
  type Finding,
  type FindingDetail,
  type FindingFilters,
  type Health,
  type ListParams,
  type ListResponse,
  type LlmSettingsUpdate,
  type LlmTestResult,
  type Meta,
  type MetricsResponse,
  parseAmount,
  type QualityResponse,
  type QuarterRemoved,
  type RebuildResult,
  type Report,
  type Settings,
  type SettingsUpdate,
  type Statement,
  type StatementName,
  type StorageSummary,
  type Value,
  type VersionSelector,
} from "@vigil/api-types";
import { mockApiEnabled, mockApiPath } from "./mock-mode.ts";

/** The server listens on 127.0.0.1 only (decision 0008). */
export const DEFAULT_API_URL = "http://127.0.0.1:8787";

export type ClientErrorCode = ErrorCode | "network" | "bad_response";

export class ApiClientError extends Error {
  override name = "ApiClientError";
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly status: number | null,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  baseUrl?: string;
  /** Replaceable in tests. */
  fetch?: Fetch;
}

/** Query parameters: any object whose values are strings, numbers or undefined. */
type Query = { [key: string]: string | number | undefined } | object;

function queryString(q: Query = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q) as [string, unknown][])
    if (v !== undefined && v !== "") params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : "";
}

const seg = (s: string) => encodeURIComponent(s);

function isErrorResponse(x: unknown): x is ErrorResponse {
  const e = (x as ErrorResponse | null)?.error;
  return typeof e === "object" && e !== null && typeof e.code === "string" && typeof e.message === "string";
}

export function createClient(options: ClientOptions = {}) {
  const base = (options.baseUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const doFetch: Fetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function request<T>(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    let resp: Response;
    try {
      resp = await doFetch(`${base}${path}`, {
        method,
        headers:
          body === undefined
            ? { Accept: "application/json" }
            : { Accept: "application/json", "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new ApiClientError("network", `Vigil sunucusuna ulaşılamadı: ${(e as Error).message}`, null);
    }
    let data: unknown;
    try {
      data = await resp.json();
    } catch {
      throw new ApiClientError("bad_response", `Sunucudan beklenmeyen yanıt (HTTP ${resp.status}).`, resp.status);
    }
    if (!resp.ok) {
      if (isErrorResponse(data)) {
        throw new ApiClientError(data.error.code, data.error.message, resp.status, data.error.details);
      }
      throw new ApiClientError("bad_response", `Sunucudan beklenmeyen yanıt (HTTP ${resp.status}).`, resp.status);
    }
    return data as T;
  }

  const get = <T>(path: string, q?: Query) => request<T>("GET", path + queryString(q));

  return {
    health: () => get<Health>("/v1/health"),
    ready: () => get<Health>("/v1/ready"),
    meta: () => get<Meta>("/v1/meta"),
    companies: (q: { q?: string } & ListParams = {}) => get<ListResponse<Company>>("/v1/companies", q),
    company: (code: string) => get<CompanyDetail>(`/v1/companies/${seg(code)}`),
    metrics: (code: string, q: { period?: string; version?: VersionSelector } = {}) =>
      get<MetricsResponse>(`/v1/companies/${seg(code)}/metrics`, q),
    factVersions: (
      code: string,
      row: string,
      q: { period_end?: string; period_start?: string; currency_part?: string; consolidation?: string } = {},
    ) => get<FactVersionsResponse>(`/v1/companies/${seg(code)}/facts/${seg(row)}/versions`, q),
    report: (documentId: string) => get<Report>(`/v1/reports/${seg(documentId)}`),
    statement: (documentId: string, statement: StatementName, q: { view?: "cumulative" | "three_month" } = {}) =>
      get<Statement>(`/v1/reports/${seg(documentId)}/statements/${statement}`, q),
    findings: (q: FindingFilters = {}) => get<ListResponse<Finding>>("/v1/findings", q),
    finding: (id: string) => get<FindingDetail>(`/v1/findings/${seg(id)}`),
    quality: (q: { quarter?: string } = {}) => get<QualityResponse>("/v1/quality", q),
    settings: () => get<Settings>("/v1/settings"),
    updateSettings: (update: SettingsUpdate) => request<Settings>("PUT", "/v1/settings", update),
    testLlm: (llm?: LlmSettingsUpdate) => request<LlmTestResult>("POST", "/v1/settings/llm/test", llm),
    storage: () => get<StorageSummary>("/v1/storage"),
    removeQuarter: (quarter: string) => request<QuarterRemoved>("DELETE", `/v1/quarters/${seg(quarter)}`),
    rebuildDatabase: () => request<RebuildResult>("POST", "/v1/rebuild"),
    downloads: () => get<DownloadState>("/v1/downloads"),
    startDownload: (req: DownloadRequest) => request<DownloadStarted>("POST", "/v1/downloads", req),
    /** URL for the server-sent download events (#227); open it with `EventSource`. */
    downloadEventsUrl: () => `${base}/v1/downloads/events`,
  };
}

export type ApiClient = ReturnType<typeof createClient>;

/**
 * The API's address (#261, #435):
 * - in the browser, the web app's own origin: `/v1/...` goes to the route handler in `app/v1/[...path]`, which
 *   forwards it to the API (`proxyApiRequest`). A page on 127.0.0.1:3000 calling 127.0.0.1:8787 would be cross-origin,
 *   and the API sends no CORS headers on purpose: only this app may call it from a browser.
 * - on the web server (server components and the proxy), `VIGIL_API_URL` if set, read at run time: in docker-compose
 *   the server's address on the compose network (`http://server:8787`), because 127.0.0.1 in the web container is the
 *   web container itself. Otherwise 127.0.0.1:8787.
 */
export function pickApiUrl(p: { onServer: boolean; serverUrl?: string }): string {
  if (!p.onServer) return "";
  return p.serverUrl || DEFAULT_API_URL;
}

/** The client the app uses. */
export const api: ApiClient = createClient({
  baseUrl: mockApiEnabled
    ? mockApiPath
    : pickApiUrl({ onServer: typeof window === "undefined", serverUrl: process.env.VIGIL_API_URL }),
  // The browser uses the Next route handler. Server components call the same mock without an HTTP round trip.
  fetch:
    mockApiEnabled && typeof window === "undefined"
      ? async (input, init) => {
          const { handleMockRequest } = await import("./mock-api.ts");
          return handleMockRequest(new Request(new URL(input, "http://127.0.0.1"), init));
        }
      : undefined,
});

/** The one place an amount string becomes a bigint. `null` unless the value is `ok`. */
export function toBigInt(v: Value): bigint | null {
  return v.status === "ok" ? parseAmount(v.value) : null;
}

// ---- The same-origin proxy (#435) -------------------------------------------------------------------------------

/** Request headers the API reads. Nothing else is forwarded: no cookies, no browser headers. */
const FORWARDED_REQUEST_HEADERS = ["accept", "content-type", "last-event-id"] as const;
/** Response headers passed back. The body is re-streamed, so length and encoding are the proxy's own. */
const FORWARDED_RESPONSE_HEADERS = ["content-type", "cache-control", "retry-after"] as const;

function proxyError(status: number, code: ErrorCode, message: string): Response {
  const body: ErrorResponse = { error: { code, message, details: {} } };
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

/** True when a browser says the request comes from another site. A request without `Origin` is not a browser's. */
function crossSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/**
 * Forward a browser's `/v1/...` request to the API at `apiUrl` and stream the answer back (#435), server-sent events
 * included. Writes from another site are refused, so a page elsewhere cannot use the browser to change settings or
 * start downloads. The API being down gives the API's own error shape, `not_ready`.
 */
export async function proxyApiRequest(request: Request, apiUrl: string, send: Fetch): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && crossSite(request)) {
    return proxyError(403, "invalid_request", "Bu istek başka bir siteden geldiği için reddedildi.");
  }
  const url = new URL(request.url);
  const target = `${apiUrl.replace(/\/+$/, "")}${url.pathname}${url.search}`;
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  let upstream: Response;
  try {
    upstream = await send(target, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer(),
      // A closed page closes the API's event stream too.
      signal: request.signal,
      redirect: "manual",
      // Next.js's fetch would otherwise try to cache the answer, reading the whole body before returning.
      cache: "no-store",
    });
  } catch {
    return proxyError(503, "not_ready", "Vigil sunucusuna ulaşılamadı.");
  }
  const out = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) out.set(name, value);
  }
  // Proxies in front of the app must not hold back server-sent events.
  if (out.get("content-type")?.startsWith("text/event-stream")) out.set("X-Accel-Buffering", "no");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
