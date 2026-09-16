/**
 * Tailwind v4'te w-/h-/max-w-/min-w-/size- utility'leri --spacing-* skalasını
 * da kullanır. globals.css'te --spacing-xs/sm/md/lg/xl tanımlı olduğu için
 * "max-w-md" gibi bir sınıf görünüşte geçerli ama gerçekte --spacing-md'ye
 * (1rem) çöker — beklenen container/boyut değerine değil. Bu tarayıcıda
 * ölçülüp doğrulandı (bkz. app/globals.css --container-field/--container-text
 * ve bu token'ları kullanan commit'ler). Bu test aynı hatanın koda geri
 * sızmasını yakalar; birim testler bunu göremez çünkü className string'i
 * derleme zamanında hatasız, sadece Tailwind'in ürettiği CSS yanlış.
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
  it("bilinen çakışan sınıfları yakalar", () => {
    for (const bad of ["max-w-md", "min-w-sm", "w-lg", "h-xs", "size-xl"]) {
      expect(FORBIDDEN_PATTERN.test(bad)).toBe(true);
    }
  });

  it("çakışmayan token'ları ve alakasız sınıfları yakalamaz", () => {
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

describe("Tailwind boyut/spacing token çakışması", () => {
  it("app/ ve components/ altında w-/h-/max-w-/min-w-/size- ile xs/sm/md/lg/xl birlikte kullanılmaz", () => {
    const offenders: string[] = [];

    for (const dir of SCAN_DIRS) {
      for (const file of collectSourceFiles(dir)) {
        const match = readFileSync(file, "utf-8").match(FORBIDDEN_PATTERN);
        if (match) offenders.push(`${file}: "${match[0]}"`);
      }
    }

    expect(
      offenders,
      "Bu sınıflar --spacing-* ölçeğine çöker (ör. max-w-md -> --spacing-md -> 1rem), " +
        "beklenen container/boyut değerine değil. globals.css'teki çakışmayan " +
        `--container-* token'larını (max-w-field, max-w-text) kullan.\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
