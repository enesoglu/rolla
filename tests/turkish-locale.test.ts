/**
 * `'i'.toUpperCase()` varsayılan yerelde noktasız 'I' üretir; Türkçede 'İ'
 * olmalı. Yerel belirtilmeden toUpperCase/toLowerCase çağrısı bu hatayı
 * üretim koduna geri sokabilir — bu test onu yakalar. db/normalize.ts
 * kasıtlı olarak taranmaz: oradaki ASCII eşleştirmesi Türkçe harf ayrımını
 * bilerek siler ve bu davranış doğrudur.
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
  it("yerelsiz çağrıları yakalar", () => {
    expect(FORBIDDEN_PATTERN.test("letter.toUpperCase()")).toBe(true);
    expect(FORBIDDEN_PATTERN.test("letter.toLowerCase()")).toBe(true);
  });

  it("yerel belirtilmiş çağrıları yakalamaz", () => {
    expect(FORBIDDEN_PATTERN.test('letter.toLocaleUpperCase("tr-TR")')).toBe(false);
    expect(FORBIDDEN_PATTERN.test('letter.toLocaleLowerCase("tr-TR")')).toBe(false);
  });
});

describe("Türkçe yerel olmadan toUpperCase/toLowerCase kullanılmaz", () => {
  it("app/ components/ lib/ altında yerelsiz çağrı bulunmaz", () => {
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
      "Türkçe 'i' harfi varsayılan yerelde noktasız 'I' üretir. " +
        "toLocaleUpperCase('tr-TR') / toLocaleLowerCase('tr-TR') kullan.\n" +
        offenders.join("\n"),
    ).toEqual([]);
  });
});
