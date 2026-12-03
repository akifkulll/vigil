/**
 * The image release workflow (#266), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: users
 * pull ready images instead of building; a release tag builds and pushes both images; tags are the version and
 * `latest`. The workflow is parsed as YAML, and checked against what it must match: the image names in
 * `docker-compose.yml`, the Dockerfiles, and the release tags of CONTRIBUTING.md ("v" + the root version).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, string | boolean>;
}
interface Workflow {
  on: Record<string, { tags?: string[]; branches?: string[] } | null>;
  permissions: Record<string, string>;
  jobs: Record<
    string,
    { permissions?: unknown; strategy: { matrix: { include: { name: string; dockerfile: string }[] } }; steps: Step[] }
  >;
}

const workflow = Bun.YAML.parse(read(".github/workflows/release-images.yml")) as Workflow;
const compose = Bun.YAML.parse(read("docker-compose.yml")) as { services: Record<string, { image?: string }> };
const jobs = Object.values(workflow.jobs);
const steps = jobs.flatMap((j) => j.steps);
const images = jobs.flatMap((j) => j.strategy.matrix.include);
const step = (action: string) => steps.find((s) => s.uses?.startsWith(`${action}@`));
/** A GitHub Actions expression as written in the workflow, e.g. `gh("matrix.name")`. */
const gh = (expression: string) => `\${{ ${expression} }}`;

/** GitHub's filter pattern for tags: `*` matches anything but `/`. */
function matchesFilter(pattern: string, ref: string): boolean {
  const body = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${body}$`).test(ref);
}
const releases = (ref: string) => (workflow.on.push?.tags ?? []).some((p) => matchesFilter(p, ref));

describe("a release tag, and only a release tag, publishes", () => {
  test("triggered by pushed tags, never by branches or pull requests", () => {
    expect(Object.keys(workflow.on)).toEqual(["push"]);
    expect(workflow.on.push?.branches).toBeUndefined();
    expect(workflow.on.push?.tags?.length).toBeGreaterThan(0);
  });

  test.each(["v0.1.0", "v1.0.0", "v12.3.45", "v0.2.0-rc.1"])("%s publishes", (tag) => {
    expect(releases(tag)).toBe(true);
  });

  test.each(["0.1.0", "v1", "v1.0", "release", "main", "v0.1.0/x"])("%s does not", (tag) => {
    expect(releases(tag)).toBe(false);
  });

  test("the tag of the current version, as CONTRIBUTING.md writes it, publishes", () => {
    const { version } = JSON.parse(read("package.json")) as { version: string };
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(read("CONTRIBUTING.md")).toContain("Release tags use `v` followed by the version");
    expect(releases(`v${version}`)).toBe(true);
  });
});

describe("both images, under the names docker-compose.yml pulls", () => {
  test("one image per service of docker-compose.yml, server and web", () => {
    const pulled = Object.values(compose.services)
      .map((s) => s.image)
      .filter((i): i is string => i !== undefined);
    expect(pulled.length).toBeGreaterThanOrEqual(2);
    const meta = step("docker/metadata-action")?.with?.images;
    expect(meta).toBe(`ghcr.io/${gh("github.repository_owner")}/${gh("matrix.name")}`);
    for (const image of pulled) {
      const m = /^ghcr\.io\/([^/]+)\/([^:]+):latest$/.exec(image);
      expect(m).not.toBeNull();
      // GHCR refuses upper-case names; the owner the workflow uses is the organisation's login.
      expect(m?.[1]).toBe(m?.[1]?.toLowerCase() as string);
      expect(images.map((i) => i.name)).toContain(m?.[2] as string);
    }
    expect(images.map((i) => i.name).sort()).toEqual(["vigil-server", "vigil-web"]);
  });

  test("each image is built from its own Dockerfile, with the repository as context", () => {
    for (const { name, dockerfile } of images) {
      expect(existsSync(join(ROOT, dockerfile))).toBe(true);
      expect(dockerfile).toBe(`apps/${name.replace(/^vigil-/, "")}/Dockerfile`);
      // The Dockerfiles copy the workspace root (package.json, bun.lock), so the context must be the root.
      expect(read(dockerfile)).toContain("COPY package.json bun.lock");
    }
    const build = step("docker/build-push-action")?.with;
    expect(build?.context).toBe(".");
    expect(build?.file).toBe(gh("matrix.dockerfile"));
    expect(build?.push).toBe(true);
    expect(String(build?.platforms)).toContain("linux/amd64");
  });

  test("one image failing does not stop the other from being reported", () => {
    expect(jobs.every((j) => (j as { strategy: { "fail-fast"?: boolean } }).strategy["fail-fast"] === false)).toBe(
      true,
    );
  });
});

describe("tags: the version and latest", () => {
  const tags = String(step("docker/metadata-action")?.with?.tags ?? "")
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

  test("the version from the tag", () => {
    expect(tags).toContain("type=semver,pattern={{version}}");
  });

  test("latest, and only for a stable version", () => {
    const latest = tags.find((t) => t.includes("value=latest"));
    expect(latest).toBeDefined();
    const enable = /enable=\$\{\{\s*(.*?)\s*\}\}/.exec(latest ?? "")?.[1];
    expect(enable).toBe("!contains(github.ref_name, '-')");
    // The expression as GitHub evaluates it: a pre-release (semver `-`) must not move `latest`.
    const enabled = (ref: string) => !ref.includes("-");
    expect(enabled("v0.1.0")).toBe(true);
    expect(enabled("v0.2.0-rc.1")).toBe(false);
  });

  test("docker-compose.yml pulls latest, which a stable release moves", () => {
    for (const s of Object.values(compose.services)) if (s.image) expect(s.image).toEndWith(":latest");
  });
});

describe("least privilege", () => {
  test("the token may read the code and write packages, nothing else", () => {
    expect(workflow.permissions).toEqual({ contents: "read", packages: "write" });
    expect(jobs.every((j) => j.permissions === undefined)).toBe(true);
  });

  test("the registry login uses the workflow's own token, no stored secret", () => {
    const login = step("docker/login-action")?.with;
    expect(login?.registry).toBe("ghcr.io");
    expect(login?.password).toBe(gh("secrets.GITHUB_TOKEN"));
    const secrets = [...read(".github/workflows/release-images.yml").matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));
  });

  test("every action is pinned to a release, not a branch", () => {
    for (const s of steps.filter((x) => x.uses)) {
      expect(s.uses).toMatch(/@(v\d+(\.\d+){0,2}|[0-9a-f]{40})$/);
    }
  });

  test("no shell step can leak or reuse the token", () => {
    expect(steps.filter((s) => s.run !== undefined)).toEqual([]);
  });
});
