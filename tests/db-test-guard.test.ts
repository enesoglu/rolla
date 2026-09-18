/**
 * "DB'ye yazan her test dosyası koruma yardımcısını kullansın" kuralının
 * bekçisi. Kural insan disiplinine bırakılırsa bir sonraki DB testi onu
 * unutur ve tam da korumanın gerekli olduğu yerde (sunucuda `npm run test`)
 * canlı veritabanına yazar. tailwind-size-collision.test.ts ile aynı desen:
 * kaynak koddan tarar, birim testler bunu göremez.
 *
 * Bir test dosyası DB'ye dokunur sayılır eğer, doğrudan ya da GEÇİŞLİ olarak,
 * bir DB istemci paketini (`pg`, `drizzle-orm/node-postgres`) içe aktaran bir
 * modülü içe aktarıyorsa — yalnızca `lib/db`i doğrudan import etmek değil,
 * `lib/record-answer` gibi onu kullanan bir modülü çağırmak da yazma demektir.
 * Koruma import'u, DB'ye dokunan İLK import'tan önce gelmeli: ES modülleri
 * import sırasıyla değerlendirilir.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";

const GUARD = "tests/support/require-local-database.ts";
const DB_PACKAGES = new Set(["pg", "drizzle-orm/node-postgres"]);

/** repo köküne göre posix yol → kaynak metin */
type Sources = Record<string, string>;

const isTestFile = (path: string) => /\.test\.tsx?$/.test(path);

type ImportRef = { specifier: string; index: number };

/** Çalışma zamanında modül yükleyen import'lar; `import type` yüklemez, sayılmaz. */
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

/** Test olmayan kaynaklardan, DB'ye (geçişli olarak) dokunanlar. */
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

/** Bir test dosyasının DB'ye dokunan ilk import'unun sırası; yoksa -1. */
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
      violations.push(`${path}: DB'ye dokunuyor ama ${GUARD} import'u yok`);
    } else if (guard > firstDb) {
      violations.push(
        `${path}: ${GUARD} import'u, DB'ye dokunan ilk import'tan SONRA geliyor; ilk import olmalı`,
      );
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// Gerçek repo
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
      // dosya yoksa atla
    }
  }
  return sources;
}

describe("DB'ye dokunan her test dosyası koruma yardımcısını ilk import olarak kullanır", () => {
  const sources = readRepoSources();

  it("ihlal yok", () => {
    const violations = findViolations(sources);

    expect(
      violations,
      "DB'ye dokunan test dosyasının EN ÜSTÜNE şunu ekle (yolu dosyanın konumuna göre ayarla):\n" +
        '  import "../tests/support/require-local-database";\n' +
        "Bu olmadan `npm run test` sunucuda canlı veritabanına yazabilir.\n" +
        violations.join("\n"),
    ).toEqual([]);
  });

  it("tarama boş geçmiyor: bilinen DB modüllerini ve DB testlerini gerçekten buluyor", () => {
    const touching = dbTouchingModules(sources);

    // Doğrudan (pg import eden) ve geçişli (onu kullanan) modüller.
    for (const module of ["lib/db.ts", "lib/record-answer.ts", "lib/dev-login.ts"]) {
      expect(touching, module).toContain(module);
    }
    // Saf modüller DB'ye dokunmaz.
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
// Denetimin kendisi
// ---------------------------------------------------------------------------

describe("denetimin kendisi çalışıyor", () => {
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

  it("koruma import'u olmayan, db'yi doğrudan import eden testi yakalar", () => {
    const violations = findViolations(make('import { db } from "./db";'));

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("lib/thing.test.ts");
  });

  it("db'ye dokunan bir modülü çağıran (geçişli) testi de yakalar", () => {
    expect(findViolations(make('import { q } from "./uses-db";'))).toHaveLength(1);
  });

  it("dinamik import ve doğrudan `pg` import'unu da yakalar", () => {
    expect(findViolations(make('it("x", async () => { await import("./db"); });'))).toHaveLength(1);
    expect(findViolations(make('import { Pool } from "pg";'))).toHaveLength(1);
  });

  it("koruma İLK import ise temiz", () => {
    const source = 'import "../tests/support/require-local-database";\nimport { db } from "./db";';

    expect(findViolations(make(source))).toEqual([]);
  });

  it("koruma DB import'undan SONRA gelirse yakalar (sıra önemli)", () => {
    const source = 'import { db } from "./db";\nimport "../tests/support/require-local-database";';

    const violations = findViolations(make(source));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("SONRA");
  });

  it("DB'ye dokunmayan testi, `import type`ı ve yorum satırındaki import'u yakalamaz", () => {
    expect(findViolations(make('import { x } from "./pure";'))).toEqual([]);
    expect(findViolations(make('import type { db } from "./db";'))).toEqual([]);
    expect(findViolations(make('// import { db } from "./db";\n * import "pg";'))).toEqual([]);
  });

  it(".test.tsx dosyalarını da denetler", () => {
    const violations = findViolations(make('import { db } from "../../lib/db";', "app/play/x.test.tsx"));

    expect(violations).toHaveLength(1);
  });
});
