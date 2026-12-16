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

/**
 * The source of each exported handler (`export async function GET` ...), by
 * name: a first await in GET must not vouch for a POST that has none.
 */
function exportedHandlers(source: string): Map<string, string> {
  const code = stripComments(source);
  const starts = [...code.matchAll(/export\s+(?:default\s+)?async\s+function\s+(\w+)/g)];
  const handlers = new Map<string, string>();
  starts.forEach((match, i) => {
    handlers.set(match[1], code.slice(match.index, starts[i + 1]?.index ?? code.length));
  });
  return handlers;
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

const routes = collect("app/api/moderation", "route.ts");
const pages = collect("app/moderation", "page.tsx");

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

describe("exportedHandlers", () => {
  it("checks each exported handler on its own", () => {
    const source =
      "export async function GET() { await requireAdmin(); }\n" +
      "export async function POST(r) { const b = await r.json(); await requireAdmin(); }";
    const handlers = exportedHandlers(source);

    expect([...handlers.keys()]).toEqual(["GET", "POST"]);
    expect(awaitsFirst(handlers.get("GET")!, "requireAdmin()")).toBe(true);
    expect(awaitsFirst(handlers.get("POST")!, "requireAdmin()")).toBe(false);
  });
});

describe("moderation route handlers", () => {
  it("the scan is not empty: it finds the known endpoints", () => {
    expect(routes.map((r) => r.replace("app/api/moderation/", ""))).toEqual(
      expect.arrayContaining([
        "reports/[id]/add-answer/route.ts",
        "reports/[id]/pull/route.ts",
        "reports/[id]/reject/route.ts",
        "members/[id]/revoke/route.ts",
        "site-mode/route.ts",
      ]),
    );
  });

  it("each one awaits requireModerator() before anything else", () => {
    // Member panel and site mode are admin-only: their first await must be requireAdmin().
    const offenders = routes.flatMap((file) => {
      const adminOnly = file.includes("/members/") || file.includes("/site-mode/");
      const check = adminOnly ? "requireAdmin()" : "requireModerator()";
      const handlers = exportedHandlers(readFileSync(file, "utf-8"));
      if (handlers.size === 0) return [`${file} (no exported handler found)`];
      return [...handlers]
        .filter(([, body]) => !awaitsFirst(body, check))
        .map(([name]) => `${file} ${name}`);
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
      expect.arrayContaining([
        "app/moderation/page.tsx",
        "app/moderation/questions/[id]/page.tsx",
        "app/moderation/members/page.tsx",
        "app/moderation/site/page.tsx",
      ]),
    );
  });

  it("each one awaits denyUnlessModerator() before anything else", () => {
    const offenders = pages.filter((file) => {
      const source = readFileSync(file, "utf-8");
      if (file.includes("/members/") || file.includes("/moderation/site/")) {
        return !awaitsFirst(source, "denyUnlessAdmin()");
      }
      // gateModeratorPage() runs the same check and also returns the role (for the admin menu).
      return !awaitsFirst(source, "denyUnlessModerator()") && !awaitsFirst(source, "gateModeratorPage()");
    });

    expect(
      offenders,
      "These pages do not run denyUnlessModerator() as their first await. A check in a layout " +
        `is not enough: layouts are not re-run on client navigation.\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
