/**
 * The triage thresholds live in lib/moderation-thresholds.ts and nowhere else.
 * A number pasted into the query, the rules or the page ("shown >= 5") would
 * quietly stop following the constants the day they change, and the panel would
 * say one thing while the list did another. Same spirit as
 * tailwind-size-collision.test.ts: read the source, because a unit test cannot
 * see the number that was pasted next to the constant.
 *
 * The triage code may use 0, 1 and 100 (zero checks, and turning a rate into a
 * percentage). Any other number in it is a threshold that should have been a
 * constant.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TRIAGE_FILES = [
  "lib/moderation-triage.ts",
  "lib/triage-rules.ts",
  "app/moderation/triage-section.tsx",
  "app/moderation/page.tsx",
  "app/moderation/labels.ts",
];

const ALLOWED = new Set(["0", "1", "100"]);

/** Comments and the contents of string and template literals hold text, not thresholds. */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

/** Numeric literals in the code that are not allowed. */
function strayNumbers(source: string): string[] {
  const numbers = code(source).match(/(?<![\w.$])\d+(?:\.\d+)?(?![\w.])/g) ?? [];
  return numbers.filter((n) => !ALLOWED.has(n));
}

describe("strayNumbers", () => {
  it("finds a threshold pasted into the code", () => {
    expect(strayNumbers("if (shown >= 5) return;")).toEqual(["5"]);
    expect(strayNumbers("const low = correct / shown < 0.25;")).toEqual(["0.25"]);
    expect(strayNumbers("return count >= 10 && rate > 0.3;")).toEqual(["10", "0.3"]);
  });

  it("allows the numbers the triage code legitimately needs", () => {
    expect(strayNumbers("if (whole > 0) return Math.round(rate * 100) + 1;")).toEqual([]);
  });

  it("ignores numbers in comments and in string and template literals", () => {
    const source = [
      "// shown >= 5 is the default",
      "/* 0.25 */",
      'const a = "en az 5 kez";',
      "const b = 'yüzde 30';",
      "const c = `%${rate} of 12`;",
      "const d = sql`x::float8 / nullif(y, 0)`;",
      'const e = "text-2xl";',
    ].join("\n");

    expect(strayNumbers(source)).toEqual([]);
  });

  it("does not mistake digits inside identifiers for numbers", () => {
    expect(strayNumbers("const float8 = x2 + y_3;")).toEqual([]);
  });
});

describe("triage thresholds", () => {
  it("the scan is not empty: every triage file exists and has code to scan", () => {
    for (const file of TRIAGE_FILES) {
      expect(code(readFileSync(file, "utf-8")).trim().length, file).toBeGreaterThan(0);
    }
  });

  it("appear only in lib/moderation-thresholds.ts: no other number in the triage code", () => {
    const offenders = TRIAGE_FILES.flatMap((file) =>
      strayNumbers(readFileSync(file, "utf-8")).map((n) => `${file}: ${n}`),
    );

    expect(
      offenders,
      "These files contain a number that looks like a threshold. Put it in " +
        `lib/moderation-thresholds.ts and read it from there.\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
