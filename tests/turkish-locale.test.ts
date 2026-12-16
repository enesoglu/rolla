/**
 * `'i'.toUpperCase()` produces dotless 'I' in the default locale; in Turkish it
 * must be 'İ'. Calling toUpperCase/toLowerCase without an explicit locale can
 * reintroduce this bug into production code — this test catches it.
 * db/normalize.ts is intentionally excluded: its ASCII folding deliberately
 * strips Turkish letter distinctions.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FORBIDDEN_PATTERN = /\.(?:toUpperCase|toLowerCase)\(\)/;

const SCAN_DIRS = ["app", "components", "lib"];
const SCAN_EXTENSIONS = [".ts", ".tsx"];

function collectSourceFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (SCAN_EXTENSIONS.some((ext) => entry.endsWith(ext))) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("FORBIDDEN_PATTERN", () => {
  it("catches locale-free calls", () => {
    expect(FORBIDDEN_PATTERN.test("letter.toUpperCase()")).toBe(true);
    expect(FORBIDDEN_PATTERN.test("letter.toLowerCase()")).toBe(true);
  });

  it("allows calls with an explicit locale", () => {
    expect(FORBIDDEN_PATTERN.test('letter.toLocaleUpperCase("tr-TR")')).toBe(false);
    expect(FORBIDDEN_PATTERN.test('letter.toLocaleLowerCase("tr-TR")')).toBe(false);
  });
});

describe("no bare toUpperCase/toLowerCase without explicit locale", () => {
  it("app/, components/, and lib/ contain no locale-free calls", () => {
    const offenders: string[] = [];

    for (const dir of SCAN_DIRS) {
      for (const file of collectSourceFiles(dir)) {
        if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
        const match = readFileSync(file, "utf-8").match(FORBIDDEN_PATTERN);
        if (match) offenders.push(`${file}: "${match[0]}"`);
      }
    }

    expect(
      offenders,
      "Turkish 'i' turns into dotless 'I' under the default locale. " +
        "Use toLocaleUpperCase('tr-TR') / toLocaleLowerCase('tr-TR').\n" +
        offenders.join("\n"),
    ).toEqual([]);
  });
});
