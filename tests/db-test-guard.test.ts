/**
 * Watchdog for the rule "every test file that touches the DB imports the
 * local-DB guard first." Leaving this to human discipline means the next DB
 * test will forget it and write to the live database when `npm test` runs on
 * a server. Same pattern as tailwind-size-collision.test.ts: scans source code.
 *
 * A test file counts as touching the DB if it imports, directly or
 * TRANSITIVELY, a module that imports a DB client package (`pg`,
 * `drizzle-orm/node-postgres`) — not only importing `lib/db` directly, but
 * also calling something like `lib/record-answer`.
 * The guard import must appear BEFORE the first DB-touching import because
 * ES modules evaluate in import order.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";

const GUARD = "tests/support/require-local-database.ts";
const DB_PACKAGES = new Set(["pg", "drizzle-orm/node-postgres"]);

/** Repo-root relative posix path -> source text */
type Sources = Record<string, string>;

const isTestFile = (path: string) => /\.test\.tsx?$/.test(path);

type ImportRef = { specifier: string; index: number };

/** Runtime module imports; `import type` does not load at runtime and is ignored. */
function importRefs(source: string): ImportRef[] {
  const patterns = [
    /^[ \t]*import\s+(?!type\b)(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/gm,
    /^[ \t]*export\s+(?!type\b)[^'"]*?\s+from\s+["']([^"']+)["']/gm,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];

  return patterns
    .flatMap((pattern) => [...source.matchAll(pattern)].map((m) => ({ specifier: m[1], index: m.index! })))
    .sort((a, b) => a.index - b.index);
}

function resolveRelative(from: string, specifier: string, sources: Sources): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  return candidates.find((candidate) => candidate in sources) ?? null;
}

/** Non-test source modules that touch the DB (directly or transitively). */
function dbTouchingModules(sources: Sources): Set<string> {
  const touching = new Set<string>();
  const nonTest = Object.entries(sources).filter(([path]) => !isTestFile(path));

  let changed = true;
  while (changed) {
    changed = false;
    for (const [path, source] of nonTest) {
      if (touching.has(path)) continue;
      const touches = importRefs(source).some(({ specifier }) => {
        if (DB_PACKAGES.has(specifier)) return true;
        const target = resolveRelative(path, specifier, sources);
        return target !== null && touching.has(target);
      });
      if (touches) {
        touching.add(path);
        changed = true;
      }
    }
  }
  return touching;
}

/** Index of the first DB-touching import in a test file, or -1 if none. */
function firstDbImportIndex(path: string, refs: ImportRef[], touching: Set<string>, sources: Sources) {
  return refs.findIndex(({ specifier }) => {
    if (DB_PACKAGES.has(specifier)) return true;
    const target = resolveRelative(path, specifier, sources);
    return target !== null && touching.has(target);
  });
}

function findViolations(sources: Sources): string[] {
  const touching = dbTouchingModules(sources);
  const violations: string[] = [];

  for (const [path, source] of Object.entries(sources)) {
    if (!isTestFile(path)) continue;

    const refs = importRefs(source);
    const firstDb = firstDbImportIndex(path, refs, touching, sources);
    if (firstDb === -1) continue;

    const guard = refs.findIndex(({ specifier }) => resolveRelative(path, specifier, sources) === GUARD);
    if (guard === -1) {
      violations.push(`${path}: touches the DB without importing ${GUARD}`);
    } else if (guard > firstDb) {
      violations.push(
        `${path}: ${GUARD} is imported AFTER the first DB-touching import; it must be first`,
      );
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// Real repo
// ---------------------------------------------------------------------------

const SCAN_DIRS = ["lib", "app", "db", "tests", "components"];
const ROOT_FILES = ["auth.ts"];

function collect(dir: string, out: Sources): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collect(full, out);
    else if (/\.tsx?$/.test(entry)) out[full.split("\\").join("/")] = readFileSync(full, "utf-8");
  }
}

function readRepoSources(): Sources {
  const sources: Sources = {};
  for (const dir of SCAN_DIRS) collect(dir, sources);
  for (const file of ROOT_FILES) {
    try {
      sources[file] = readFileSync(file, "utf-8");
    } catch {
      // skip if file does not exist
    }
  }
  return sources;
}

describe("every test file that touches the DB imports the guard first", () => {
  const sources = readRepoSources();

  it("has no violations", () => {
    const violations = findViolations(sources);

    expect(
      violations,
      "Add this at the VERY TOP of any test file that touches the DB (adjust relative path):\n" +
        '  import "../tests/support/require-local-database";\n' +
        "Without it, `npm test` could write to a live database on a server.\n" +
        violations.join("\n"),
    ).toEqual([]);
  });

  it("scan is non-empty: actually finds known DB modules and DB tests", () => {
    const touching = dbTouchingModules(sources);

    // Direct (`pg`) and transitive callers.
    for (const module of ["lib/db.ts", "lib/record-answer.ts", "lib/dev-login.ts"]) {
      expect(touching, module).toContain(module);
    }
    // Pure modules do not touch the DB.
    for (const module of ["lib/ring.ts", "lib/answer.ts", "lib/single-flight.ts"]) {
      expect(touching, module).not.toContain(module);
    }

    const dbTests = Object.entries(sources)
      .filter(([path, source]) => {
        if (!isTestFile(path)) return false;
        return firstDbImportIndex(path, importRefs(source), touching, sources) !== -1;
      })
      .map(([path]) => path);

    expect(dbTests).toEqual(
      expect.arrayContaining(["lib/db.test.ts", "lib/dev-login.test.ts", "lib/record-answer.test.ts"]),
    );
  });
});

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

describe("guard check works as intended", () => {
  const guardModule = { [GUARD]: 'import "dotenv/config";' };
  const dbModule = {
    "lib/db.ts": 'import { Pool } from "pg";\nexport const db = new Pool();',
    "lib/uses-db.ts": 'import { db } from "./db";\nexport const q = () => db;',
    "lib/pure.ts": "export const x = 1;",
  };

  const make = (testSource: string, path = "lib/thing.test.ts"): Sources => ({
    ...guardModule,
    ...dbModule,
    [path]: testSource,
  });

  it("catches a test importing db directly without the guard", () => {
    const violations = findViolations(make('import { db } from "./db";'));

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("lib/thing.test.ts");
  });

  it("catches a test importing a module that uses db transitively", () => {
    expect(findViolations(make('import { q } from "./uses-db";'))).toHaveLength(1);
  });

  it("catches dynamic imports and direct `pg` imports", () => {
    expect(findViolations(make('it("x", async () => { await import("./db"); });'))).toHaveLength(1);
    expect(findViolations(make('import { Pool } from "pg";'))).toHaveLength(1);
  });

  it("passes when the guard is the FIRST import", () => {
    const source = 'import "../tests/support/require-local-database";\nimport { db } from "./db";';

    expect(findViolations(make(source))).toEqual([]);
  });

  it("catches when the guard comes AFTER a DB import (order matters)", () => {
    const source = 'import { db } from "./db";\nimport "../tests/support/require-local-database";';

    const violations = findViolations(make(source));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("AFTER");
  });

  it("ignores non-DB tests, `import type`, and commented imports", () => {
    expect(findViolations(make('import { x } from "./pure";'))).toEqual([]);
    expect(findViolations(make('import type { db } from "./db";'))).toEqual([]);
    expect(findViolations(make('// import { db } from "./db";\n * import "pg";'))).toEqual([]);
  });

  it("also checks .test.tsx files", () => {
    const violations = findViolations(make('import { db } from "../../lib/db";', "app/play/x.test.tsx"));

    expect(violations).toHaveLength(1);
  });
});
