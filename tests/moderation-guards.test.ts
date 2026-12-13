/**
 * "Every moderation entry point checks the role, first" — the watchman of the
 * rule, in the same spirit as tailwind-size-collision.test.ts and
 * db-test-guard.test.ts: it reads the source, because a unit test of one
 * endpoint cannot see that the NEXT endpoint forgot the check.
 *
 * Protecting the page protects no endpoint, and a check in a layout protects no
 * page (layouts are not re-run on client navigation). So each route handler and
 * each page has to run its own check, and it has to be the first thing they
 * await: nothing may be read, parsed or written before the caller is known to
 * be allowed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Comments may mention `await`; only code counts. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Whether the first `await` in the code is the given call. */
function awaitsFirst(source: string, call: string): boolean {
  const code = stripComments(source);
  const first = code.indexOf("await ");
  return first !== -1 && code.startsWith(`await ${call}`, first);
}

function collect(dir: string, fileName: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collect(full, fileName, out);
    else if (entry === fileName) out.push(full.split("\\").join("/"));
  }
  return out.sort();
}

const routes = collect("app/api/moderasyon", "route.ts");
const pages = collect("app/moderasyon", "page.tsx");

describe("awaitsFirst", () => {
  it("accepts a handler whose first await is the check", () => {
    expect(awaitsFirst("const g = await requireModerator();\nawait params;", "requireModerator()")).toBe(true);
  });

  it("rejects a handler that reads something before the check", () => {
    expect(awaitsFirst("const id = await params;\nawait requireModerator();", "requireModerator()")).toBe(false);
    expect(awaitsFirst("const b = await request.json();\nawait requireModerator();", "requireModerator()")).toBe(false);
  });

  it("rejects a handler that never checks", () => {
    expect(awaitsFirst("const id = await params;", "requireModerator()")).toBe(false);
    expect(awaitsFirst("return 1;", "requireModerator()")).toBe(false);
  });

  it("ignores an await that only appears in a comment", () => {
    const source = "// await params comes later\n/* await x */\nconst g = await requireModerator();";

    expect(awaitsFirst(source, "requireModerator()")).toBe(true);
  });
});

describe("moderation route handlers", () => {
  it("the scan is not empty: it finds the known endpoints", () => {
    expect(routes.map((r) => r.replace("app/api/moderasyon/", ""))).toEqual(
      expect.arrayContaining([
        "reports/[id]/add-answer/route.ts",
        "reports/[id]/pull/route.ts",
        "reports/[id]/reject/route.ts",
      ]),
    );
  });

  it("each one awaits requireModerator() before anything else", () => {
    // Üye paneli yalnız yöneticiye açık: orada ilk await requireAdmin() olmalı.
    const offenders = routes.filter((file) => {
      const source = readFileSync(file, "utf-8");
      return file.includes("/members/") ? !awaitsFirst(source, "requireAdmin()") : !awaitsFirst(source, "requireModerator()");
    });

    expect(
      offenders,
      "These endpoints do not run requireModerator() as their first await. Protecting the page " +
        `does not protect an endpoint.\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});

describe("moderation pages", () => {
  it("the scan is not empty: it finds the known pages", () => {
    expect(pages).toEqual(
      expect.arrayContaining(["app/moderasyon/page.tsx", "app/moderasyon/soru/[id]/page.tsx"]),
    );
  });

  it("each one awaits denyUnlessModerator() before anything else", () => {
    const offenders = pages.filter((file) => {
      const source = readFileSync(file, "utf-8");
      if (file.includes("/uyeler/")) return !awaitsFirst(source, "denyUnlessAdmin()");
      // gateModeratorPage() aynı denetimdir; ayrıca rolü de döndürür (yönetici menüsü için).
      return !awaitsFirst(source, "denyUnlessModerator()") && !awaitsFirst(source, "gateModeratorPage()");
    });

    expect(
      offenders,
      "These pages do not run denyUnlessModerator() as their first await. A check in a layout " +
        `is not enough: layouts are not re-run on client navigation.\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
