/**
 * Publish images to GitHub Container Registry (#266):
 * Checks that the release workflow triggers on release tags, builds both server and web Dockerfiles,
 * publishes to the exact GHCR image names used in docker-compose.yml, and applies version + latest tags.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../../..");
const workflowPath = join(root, ".github/workflows/release-images.yml");
const composePath = join(root, "docker-compose.yml");

describe("GHCR release workflow (#266)", () => {
  test("triggers on version release tags and grants packages: write", () => {
    const yml = readFileSync(workflowPath, "utf8");
    expect(yml).toMatch(/tags:\s*\n\s*-\s*["']?v\*\.?\*\.?\*["']?/);
    expect(yml).toContain("packages: write");
    expect(yml).toContain("contents: read");
    expect(yml).toContain("registry: ghcr.io");
  });

  test("builds and pushes both server and web images matching docker-compose.yml", () => {
    const yml = readFileSync(workflowPath, "utf8");
    const compose = readFileSync(composePath, "utf8");

    expect(compose).toContain("ghcr.io/octacity-org/vigil-server:latest");
    expect(compose).toContain("ghcr.io/octacity-org/vigil-web:latest");

    expect(yml).toContain("apps/server/Dockerfile");
    expect(yml).toContain("apps/web/Dockerfile");
    expect(yml).toContain("vigil-server");
    expect(yml).toContain("vigil-web");
    expect(yml).toContain("push: true");
  });

  test("applies version and latest tags for stable releases and builds multi-arch images", () => {
    const yml = readFileSync(workflowPath, "utf8");
    expect(yml).toContain("type=semver,pattern={{version}}");
    expect(yml).toContain("type=raw,value=latest");
    expect(yml).toContain("linux/amd64,linux/arm64");
  });
});
