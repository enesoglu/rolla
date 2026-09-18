/**
 * `tsc --noEmit` yalnızca tsconfig.json'ın `include` listesindeki dosyalara
 * bakar. `tests/` bir süre bu listede yoktu: "tip kontrolü temiz" raporları
 * o dizindeki test dosyalarını hiç görmeden veriliyordu. Bu test aynı boşluğun
 * geri gelmesini yakalar — yeni bir test dizini açılıp include'a eklenmezse
 * kırılır.
 *
 * Doğrudan include eşleşmesi aranır (geçişli import ile "yanlışlıkla" kapsanmak
 * sayılmaz): hiçbir şey import etmeyen bir test dosyası kapsam dışı kalırdı.
 */
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

const norm = (path: string) => resolve(path).split("\\").join("/").toLowerCase();

/** tsc'nin `include`/`exclude` kurallarıyla doğrudan eşleştirdiği dosyalar. */
function filesMatchedBy(config: object): Set<string> {
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, ROOT);
  return new Set(parsed.fileNames.map(norm));
}

function readProjectConfig(): object {
  const path = ts.findConfigFile(ROOT, ts.sys.fileExists, "tsconfig.json");
  if (!path) throw new Error("tsconfig.json bulunamadı");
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

/** Test sayılan her TS dosyası: *.test/spec.ts(x) ve `tests/` altındaki her şey. */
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

describe("tsconfig.json her test dosyasını type-check kapsamına alır", () => {
  it("hiçbir test dosyası include dışında değil", () => {
    expect(
      uncovered(readProjectConfig()),
      "Bu dosyalar `tsc --noEmit` tarafından görülmüyor. Bulundukları dizini " +
        "tsconfig.json `include` listesine ekle.",
    ).toEqual([]);
  });

  it("tarama boş geçmiyor: bilinen test dosyalarını gerçekten buluyor", () => {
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

  it("denetimin kendisi çalışıyor: tests/ include'da yoksa yakalar", () => {
    const withoutTests = { include: ["lib/**/*.ts", "app/**/*.tsx", "db/**/*.ts"] };

    const missing = uncovered(withoutTests);

    expect(missing).toEqual(
      expect.arrayContaining([
        "tests/database-guard.test.ts",
        "tests/db-test-guard.test.ts",
        "tests/tsconfig-coverage.test.ts",
      ]),
    );
    // Include'daki dizinlerdeki testler yine kapsanmış görünür.
    expect(missing).not.toContain("lib/record-answer.test.ts");
  });

  it("include tamamen boşsa her test dosyası kapsam dışı sayılır", () => {
    expect(uncovered({ include: [] }).length).toBe(testFiles().length);
  });
});
