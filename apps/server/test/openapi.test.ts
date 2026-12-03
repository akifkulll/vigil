/**
 * `GET /v1/openapi.json` (#228): generated from the routes the server has; done when it lists every route. The
 * whole server is started (as `bun run start` does, without the collector), so the description covers every route
 * module that `server.ts` wires in, and the list is compared with the endpoint table of docs/API.md, the contract of
 * #161: a route added without documenting it, or documented without serving it, fails CI.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { createApp } from "../src/api/app.ts";
import { describedRoutes, openApiPath } from "../src/api/openapi.ts";
import { startServer, type VigilServer } from "../src/server.ts";

interface OpenApi {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, { operationId?: string; responses?: unknown }> & { parameters?: unknown[] }>;
}

const ROOT = join(import.meta.dir, "..", "..", "..");
const METHODS = ["get", "post", "put", "delete", "patch"];

/** Every `METHOD /v1/path` written in the endpoint table of docs/API.md, query strings dropped. */
function documented(): string[] {
  const api = readFileSync(join(ROOT, "docs", "API.md"), "utf8");
  const table = /## Endpoints\r?\n([\s\S]*?)\r?\n\r?\n/.exec(api)?.[1] ?? "";
  const out = new Set<string>();
  for (const m of table.matchAll(/`(GET|POST|PUT|DELETE|PATCH) (\/v1\/[^`?\s]*)[^`]*`/g)) out.add(`${m[1]} ${m[2]}`);
  return [...out].sort();
}

const served = (doc: OpenApi) =>
  Object.entries(doc.paths)
    .flatMap(([path, item]) =>
      Object.keys(item)
        .filter((k) => METHODS.includes(k))
        .map((m) => `${m.toUpperCase()} ${path}`),
    )
    .sort();

let dir: string;
let server: VigilServer;
let doc: OpenApi;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "vigil-openapi-"));
  server = await startServer({ dataDir: dir, port: 0, collect: false, refreshCompanies: null, log: () => {} });
  const r = await fetch(`${server.url}/v1/openapi.json`);
  expect(r.status).toBe(200);
  doc = (await r.json()) as OpenApi;
});
afterAll(async () => {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("the served description", () => {
  test("is OpenAPI 3.1, named and versioned as the app", () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toMatchObject({ title: "Vigil API", version });
  });

  test("lists every route of docs/API.md, and nothing else", () => {
    const table = documented();
    expect(table.length).toBeGreaterThan(15);
    expect(served(doc)).toEqual(table);
  });

  test("path parameters are declared, operation ids are unique, errors use the shared shape", () => {
    const ids: string[] = [];
    for (const [path, item] of Object.entries(doc.paths)) {
      const names = Array.from(path.matchAll(/\{(\w+)\}/g), (m) => m[1] ?? "");
      expect((item.parameters ?? []).map((p) => (p as { name: string }).name)).toEqual(names);
      for (const m of METHODS) {
        const op = item[m];
        if (!op) continue;
        ids.push(String(op.operationId));
        expect(op.responses).toMatchObject({ default: { $ref: "#/components/responses/Error" } });
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("generated from the routes", () => {
  test("a route module added to the app appears without anything else to update", async () => {
    const app = createApp({ routes: [(v1) => v1.get("/extra/:id/things", (c) => c.json({}))] });
    const generated = (await (await app.fetch(new Request("http://127.0.0.1/v1/openapi.json"))).json()) as OpenApi;
    expect(served(generated)).toContain("GET /v1/extra/{id}/things");
    expect(generated.paths["/v1/extra/{id}/things"]?.parameters).toHaveLength(1);
  });

  test("HEAD, wildcards and duplicates are left out; :param becomes {param}", () => {
    const app = new Hono();
    app.get("/v1/a/:x", (c) => c.text(""));
    app.on(["GET", "HEAD"], "/v1/b", (c) => c.text(""));
    app.get("/v1/b", (c) => c.text(""));
    app.use("/v1/*", async (_c, next) => next());
    app.get("/outside", (c) => c.text(""));
    expect(describedRoutes(app.routes)).toEqual([
      { method: "GET", path: "/v1/a/{x}" },
      { method: "GET", path: "/v1/b" },
    ]);
    expect(openApiPath("/v1/companies/:code/facts/:row/versions")).toBe("/v1/companies/{code}/facts/{row}/versions");
  });
});
