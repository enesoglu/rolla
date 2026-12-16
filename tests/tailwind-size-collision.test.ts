/**
 * In Tailwind v4, w-/h-/max-w-/min-w-/size- utilities also read from the
 * --spacing-* scale. Because globals.css defines --spacing-xs/sm/md/lg/xl,
 * a class like "max-w-md" looks valid but collapses to --spacing-md (1rem)
 * instead of the expected container/size value. Measured and verified in the
 * browser (see app/globals.css --container-field/--container-text). This test
 * prevents that bug from sneaking back in; unit tests cannot see it because
 * className strings compile cleanly while Tailwind generates the wrong CSS.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FORBIDDEN_PATTERN = /\b(?:max-w|min-w|w|h|size)-(?:xs|sm|md|lg|xl)\b/;

const SCAN_DIRS = ["app", "components"];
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
  it("catches known colliding classes", () => {
    for (const bad of ["max-w-md", "min-w-sm", "w-lg", "h-xs", "size-xl"]) {
      expect(FORBIDDEN_PATTERN.test(bad)).toBe(true);
    }
  });

  it("ignores non-colliding tokens and unrelated classes", () => {
    for (const ok of [
      "max-w-field",
      "max-w-text",
      "w-full",
      "w-4",
      "h-screen",
      "gap-sm",
      "p-md",
      "text-sm",
    ]) {
      expect(FORBIDDEN_PATTERN.test(ok)).toBe(false);
    }
  });
});

describe("Tailwind size/spacing token collision", () => {
  it("app/ and components/ do not combine w-/h-/max-w-/min-w-/size- with xs/sm/md/lg/xl", () => {
    const offenders: string[] = [];

    for (const dir of SCAN_DIRS) {
      for (const file of collectSourceFiles(dir)) {
        const match = readFileSync(file, "utf-8").match(FORBIDDEN_PATTERN);
        if (match) offenders.push(`${file}: "${match[0]}"`);
      }
    }

    expect(
      offenders,
      "These classes collapse to the --spacing-* scale (e.g. max-w-md -> --spacing-md -> 1rem), " +
        "not the expected container/size width. Use the non-colliding --container-* tokens " +
        `from globals.css (max-w-field, max-w-text).\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
