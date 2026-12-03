/**
 * `GET /v1/openapi.json` (#228): an OpenAPI 3.1 description generated from the routes the Hono app has, at the time
 * of the request, so it cannot list a route the server does not serve or miss one it does. Paths and methods come
 * from the app; the shared error shape (docs/API.md "Errors") is the same for every operation. A test compares the
 * served list with the endpoint table of docs/API.md, the contract of #161, so CI fails when they part.
 */
import pkg from "../../../../package.json";

export interface RouteEntry {
  method: string;
  path: string;
}

/** Hono's `:param` → OpenAPI's `{param}`. */
export const openApiPath = (path: string) => path.replace(/:(\w+)/g, "{$1}");

/** The routes that belong in the description: `/v1` endpoints with a real method, each once. */
export function describedRoutes(routes: readonly RouteEntry[]): RouteEntry[] {
  const seen = new Set<string>();
  const out: RouteEntry[] = [];
  for (const r of routes) {
    const method = r.method.toUpperCase();
    if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) continue;
    if (!r.path.startsWith("/v1/") || r.path.includes("*")) continue;
    const path = openApiPath(r.path);
    const key = `${method} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ method, path });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

const ERROR = { $ref: "#/components/responses/Error" };

export function openApiDocument(routes: readonly RouteEntry[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const { method, path } of describedRoutes(routes)) {
    const item = paths[path] ?? {
      parameters: Array.from(path.matchAll(/\{(\w+)\}/g), ([, name]) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
    };
    paths[path] = item;
    item[method.toLowerCase()] = {
      operationId: `${method.toLowerCase()}${path.replace(/[{}]/g, "").replace(/[^A-Za-z0-9]+(.)?/g, (_, ch: string | undefined) => (ch ?? "").toUpperCase())}`,
      responses: {
        "2XX": { description: "Başarılı; yanıtın biçimi docs/API.md ve packages/api-types içinde." },
        default: ERROR,
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Vigil API",
      version: pkg.version,
      description:
        "Yalnızca 127.0.0.1 üzerinden (karar 0008). Biçimler: docs/API.md; tipler: packages/api-types. " +
        "Bu belge sunucunun o an sunduğu yollardan üretilir.",
    },
    servers: [{ url: "/" }],
    paths,
    components: {
      responses: {
        Error: {
          description: "Ortak hata biçimi",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "details"],
              properties: {
                code: { enum: ["invalid_request", "not_found", "conflict", "not_ready", "internal"] },
                message: { type: "string" },
                details: { type: "object" },
              },
            },
          },
        },
      },
    },
  };
}
