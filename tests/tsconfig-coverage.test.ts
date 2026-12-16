/**
 * `tsc --noEmit` only checks files matched by tsconfig.json's `include` list.
 * `tests/` was missing from that list for a while: "type-check clean" reports
 * passed without ever inspecting those test files. This test prevents that gap
 * from returning — if a new test directory is added without updating `include`,
 * this fails.
 *
 * Checks direct `include` matches (being pulled in transitively via an import
 * does not count): a test file that imports nothing would otherwise be skipped.
 */
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

const norm = (path: string) => resolve(path).split("\\").join("/").toLowerCase();

/** Files directly matched by tsc's `include`/`exclude` rules. */
function filesMatchedBy(config: object): Set<string> {
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, ROOT);
  return new Set(parsed.fileNames.map(norm));
}

function readProjectConfig(): object {
  const path = ts.findConfigFile(ROOT, ts.sys.fileExists, "tsconfig.json");
  if (!path) throw new Error("tsconfig.json not found");
  const { config, error } = ts.readConfigFile(path, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  return config;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const isTsSource = (file: string) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file);
const isTestFile = (file: string) => /\.(test|spec)\.tsx?$/.test(file);
const inTestsDir = (file: string) => norm(file).startsWith(norm(join(ROOT, "tests")) + "/");

/** Every TS file considered a test: *.test/spec.ts(x) and everything under `tests/`. */
function testFiles(): string[] {
  return walk(ROOT).filter((f) => isTsSource(f) && (isTestFile(f) || inTestsDir(f)));
}

function uncovered(config: object): string[] {
  const covered = filesMatchedBy(config);
  return testFiles()
    .filter((file) => !covered.has(norm(file)))
    .map((file) => file.slice(ROOT.length + 1).split("\\").join("/"))
    .sort();
}

describe("tsconfig.json covers every test file in type-checking", () => {
  it("no test file is left outside include", () => {
    expect(
      uncovered(readProjectConfig()),
      "These files are invisible to `tsc --noEmit`. Add their directory to " +
        "tsconfig.json's `include` list.",
    ).toEqual([]);
  });

  it("scan is non-empty: actually finds known test files", () => {
    const found = testFiles().map((f) => f.slice(ROOT.length + 1).split("\\").join("/"));

    expect(found).toEqual(
      expect.arrayContaining([
        "tests/database-guard.test.ts",
        "tests/tsconfig-coverage.test.ts",
        "lib/record-answer.test.ts",
        "app/play/answer-form.test.tsx",
        "db/schema.test.ts",
      ]),
    );
  });

  it("self-test works: catches tests/ missing from include", () => {
    const withoutTests = { include: ["lib/**/*.ts", "app/**/*.tsx", "db/**/*.ts"] };

    const missing = uncovered(withoutTests);

    expect(missing).toEqual(
      expect.arrayContaining([
        "tests/database-guard.test.ts",
        "tests/db-test-guard.test.ts",
        "tests/tsconfig-coverage.test.ts",
      ]),
    );
    // Tests in included directories still count as covered.
    expect(missing).not.toContain("lib/record-answer.test.ts");
  });

  it("when include is completely empty, every test file is uncovered", () => {
    expect(uncovered({ include: [] }).length).toBe(testFiles().length);
  });
});
