/**
 * Windows launcher (#263, decision 0008).
 * Checks that Windows launcher scripts exist, verify Docker requirements, start compose,
 * wait for readiness, handle timeout accurately, and open the browser.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const rootDir = join(import.meta.dir, "../../..");
const startBatPath = join(rootDir, "scripts/start.bat");
const runBatPath = join(rootDir, "scripts/run.bat");
const vigilBatPath = join(rootDir, "vigil.bat");

describe("Windows launcher (#263)", () => {
  test("Windows launcher scripts exist", () => {
    expect(existsSync(startBatPath)).toBe(true);
    expect(existsSync(runBatPath)).toBe(true);
    expect(existsSync(vigilBatPath)).toBe(true);
  });

  test("checks Docker installation and daemon status in batch script", () => {
    const script = readFileSync(startBatPath, "utf-8");
    expect(script).toContain("where docker");
    expect(script).toContain("docker info");
    expect(script).toContain("docker compose version");
  });

  test("starts compose, waits up to 90s with PS 5.1 syntax, and checks wait result", () => {
    const script = readFileSync(startBatPath, "utf-8");
    expect(script).toContain("docker compose up");
    expect(script).toContain("for ($i=0; $i -lt 90; $i++)");
    expect(script).toContain("if ($ready) { exit 0 } else { exit 1 }");
    expect(script).toContain("start http://127.0.0.1:3000");
    expect(script).toContain("Service is not ready yet");
    expect(script).toMatch(/if\s+%ERRORLEVEL%\s+equ\s+0\s+set\s+"READY=1"/i);
    expect(script).toMatch(/if\s+"%READY%"=="1"\s*\([\s\S]*?Vigil basariyla baslatildi \/ Vigil is running:/);
  });
});
