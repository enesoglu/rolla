/**
 * Veritabanındaki soruları ipucu dosyalarıyla eşitleyen komut. Mantık
 * db/sync-clues.ts'tedir; komut satırı motoru (bağlanma, BEGIN'den sonraki ad
 * denetimi, kuru çalışma, hata sınıflandırma) db/apply-command.ts'tedir ve
 * db:reset-pilot ile paylaşılır.
 *
 *   npm run -s db:sync-clues '--' data/clues                 # kuru çalışma
 *   npm run -s db:sync-clues '--' data/en/clues --locale en  # İngilizce havuz
 *   npm run -s db:sync-clues '--' <dosya|klasör>... --apply --confirm <veritabanı adı>
 *   npm run -s db:sync-clues '--' --help
 *
 * Klasör verilirse içindeki bütün .jsonl dosyaları okunur: PowerShell
 * data/clues/*.jsonl yazımını açmaz, komuta olduğu gibi gönderir.
 *
 * -s bilerek: npm aksi hâlde komutu argümanlarıyla birlikte ekrana basar —
 * argümanlara yapıştırılmış bir bağlantı dizisi ekrana gelebilir.
 *
 * KURU ÇALIŞMA hiçbir şeyi değiştirmez: aynı işlevi bir transaction içinde
 * çağırır ve transaction'ı geri sarar. Bastığı sayılar uygulanan sayıların
 * ta kendisidir. Tüm dosyalar TEK transaction'da eşitlenir.
 *
 * --apply öncesi UYGULAMAYI DURDURUN ve süren isteklerin bitmesini
 * bekleyin. Eşitleme yazdığı her tabloyu tek deyimde kilitler; o anda yazan
 * biri varsa birkaç saniye bekler, sonra hiçbir şey değiştirmeden durur.
 *
 * NE YAZILIR, NE YAZILMAZ: bkz. db/sync-clues.ts. Özetin listeleri (koruma
 * altındaki alanlar, veritabanında olmayan satırlar, çift kaynak id'ler, skip
 * işaretli satırlar, sorunlu satırlar) komutun işi değildir — insan kararı
 * ister ve her çalıştırmada yeniden listelenir.
 *
 * Açılabilen dosyaların yolları özette görünür. Bayrak DEĞERLERİ ve
 * açılamayan yollar asla yankılanmaz: oraya yanlışlıkla bir parola ya da
 * bağlantı dizisi yapıştırılmış olabilir; hata yalnız sırasını söyler.
 *
 * Tekrar çalıştırmak güvenlidir: ikinci çalıştırma sıfır değişiklik raporlar.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseApplyArgs, runTransactionalCommand } from "./apply-command";
import { syncClues, type ClueFileRow, type SyncCluesSummary, type SyncLocale } from "./sync-clues";

const HELP = `Veritabanındaki soruları ipucu dosyalarıyla eşitler (db:seed yeni soru ekler; bu komut var olanı düzeltir).

  npm run -s db:sync-clues '--' <dosya|klasör>...
      Kuru çalışma: ne değişeceğini gösterir, hiçbir şeyi değiştirmez.
  npm run -s db:sync-clues '--' <dosya|klasör>... --locale tr|en
      Kaynak id satırdaki hangi alandan okunur: tr için source_madde_id,
      en için source_entry_id. Varsayılan tr.
  npm run -s db:sync-clues '--' <dosya|klasör>... --apply --confirm <veritabanı adı>
      Uygular. ÖNCE uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.`;

function printSummary(summary: SyncCluesSummary, target: string, applied: boolean): void {
  const bar = "=".repeat(64);
  const changes: [string, number][] = [
    ["ipucu", summary.changes.clues.length],
    ["zorluk", summary.changes.difficulty],
    ["üslup", summary.changes.style],
    ["kabul cevabı (eklendi)", summary.changes.answersAdded],
    ["kabul cevabı (değişti)", summary.changes.answersChanged],
    ["kabul cevabı (silindi)", summary.changes.answersRemoved],
  ];

  console.log(bar);
  console.log(
    applied
      ? "ROLLA İPUÇU EŞİTLEME — UYGULANDI (tek transaction'da işlendi)"
      : "ROLLA İPUÇU EŞİTLEME — KURU ÇALIŞMA (hiçbir şey değişmedi)",
  );
  console.log(`Hedef : ${target} / ${summary.database}`);
  console.log(`Dosyalar (${summary.files.length}): ${summary.files.join(", ")}   (locale: ${summary.locale})`);
  console.log(`Satır: ${summary.rowsRead} (üretimde atlanmış: ${summary.rowsSkippedInFile})`);
  console.log(bar);

  console.log("Değişiklikler:");
  for (const [kind, count] of changes) {
    console.log(`  ${kind.padEnd(22)}: ${count}`);
  }

  console.log("\nDeğişen ipuçları (eski → yeni):");
  if (!summary.changes.clues.length) {
    console.log("  (yok)");
  } else {
    for (const clue of summary.changes.clues) {
      console.log(`   ${clue.id}  ${clue.letter}  ${JSON.stringify(clue.before)} → ${JSON.stringify(clue.after)}`);
    }
  }

  console.log("\nKORUMA ALTINDA — yazılmadı, listelendi:");
  if (!summary.protectedFields.length) {
    console.log("  (yok)");
  } else {
    for (const field of summary.protectedFields) {
      const why = {
        moderator_revision: "canlı moderatör revizyonu",
        difficulty_source_play: "zorluk kaynağı 'play'",
        answer_not_seed: "kanonik işaret bir moderatörün ya da konsensüsün eklediği cevaba dokunurdu",
      }[field.why];
      console.log(
        `   ${field.id}  ${field.letter}  ${field.clue}   [${field.field}: ` +
          `${JSON.stringify(field.before)} → ${JSON.stringify(field.after)}] (${why})`,
      );
    }
  }

  const lists: [string, { file: string; line: number; text: string }[]][] = [
    [
      "VERİTABANINDA OLMAYAN SATIRLAR (db:seed gerekir):",
      summary.missing.map((row) => ({
        file: row.file,
        line: row.line,
        text: `kaynak ${row.sourceId}  ${row.letter}  ${JSON.stringify(row.clue)}`,
      })),
    ],
    [
      "BİRDEN ÇOK SORUYA DENK GELEN KAYNAK ID'LER:",
      summary.ambiguousSources.map((row) => ({
        file: row.file,
        line: row.line,
        text: `kaynak ${row.sourceId} → sorular ${row.questionIds.join(", ")}`,
      })),
    ],
    [
      "ÜRETİMDE ATLANMIŞ (skip) AMA VERİTABANINDA DURAN SATIRLAR:",
      summary.skippedExisting.map((row) => ({
        file: row.file,
        line: row.line,
        text: `soru ${row.id}  ${row.letter}  ${JSON.stringify(row.clue)}`,
      })),
    ],
    [
      "SORUNLU SATIRLAR:",
      summary.problems.map((row) => ({ file: row.file, line: row.line, text: row.detail })),
    ],
  ];

  for (const [title, rows] of lists) {
    console.log(`\n${title}`);
    if (!rows.length) {
      console.log("  (yok)");
    } else {
      for (const row of rows) console.log(`   ${row.file} satır ${row.line}: ${row.text}`);
    }
  }

  console.log("");
  if (applied) {
    console.log("Uygulandı. Listelenen satırlar bu komutun işi değil — onlar elle karar ister.");
  } else {
    console.log(`Uygulamak için: npm run -s db:sync-clues '--' <dosyalar> --apply --confirm ${summary.database}`);
    console.log("UYARI: önce uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.");
  }
}

// ---------------------------------------------------------------------------
// Ana akış — dosyalar BAĞLANMADAN önce okunur: bozuk dosya hiç veritabanı
// kilitlemez. Bayraklar motorun ayrıştırıcısından gelir; --locale değeri
// yankılanmadan doğrulanır.
// ---------------------------------------------------------------------------

const args = parseApplyArgs(process.argv.slice(2), { help: HELP, valueFlags: ["locale"], allowPositional: true });

const localeFlag = args.flagValues.locale;
if (localeFlag !== undefined && localeFlag !== "tr" && localeFlag !== "en") {
  console.error("Geçersiz --locale değeri (tr veya en); güvenlik için değeri gösterilmez.");
  process.exit(1);
}
const locale: SyncLocale = localeFlag ?? "tr";

if (!args.positional.length) {
  console.error("Dosya yolu gerekli: npm run -s db:sync-clues '--' <dosya|klasör>...");
  process.exit(1);
}
/**
 * Yolu okur; klasör, içindeki .jsonl dosyalarına açılır. Satır numaraları
 * db/seed.ts gibi sayılır: boş satırlar atılır, kalan sıralanır.
 */
function readClueFiles(path: string): { path: string; text: string }[] {
  const paths = statSync(path).isDirectory()
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.name.endsWith(".jsonl"))
        .map((entry) => join(path, entry.name))
        // Kısayol da olsa hedefi dosya olan okunur; .jsonl adlı klasör okunmaz.
        .filter((file) => statSync(file).isFile())
        .sort()
    : [path];
  return paths.map((file) => ({ path: file, text: readFileSync(file, "utf-8") }));
}

const files = args.positional.flatMap((positional, position) => {
  let found: { path: string; text: string }[];
  try {
    found = readClueFiles(positional);
  } catch {
    console.error(`Dosya okunamadı: ${position + 1}. yol. Güvenlik için değeri gösterilmez.`);
    process.exit(1);
  }
  if (!found.length) {
    console.error(`${position + 1}. yol: klasörde .jsonl dosyası yok.`);
    process.exit(1);
  }
  return found.map(({ path, text }) => {
    const lines = text.split("\n").filter((line) => line.trim());
    const rows = lines.map((line, i): ClueFileRow => {
      try {
        return JSON.parse(line);
      } catch {
        // JSON.parse'ın iletisi dosyanın içinden alıntı yapar; yanlışlıkla
        // verilen bir .env dosyasının içeriği ekrana gelmesin.
        console.error(`${path} satır ${i + 1}: JSON bozuk.`);
        process.exit(1);
      }
    });
    return { path, rows };
  });
});

await runTransactionalCommand({ label: "İpucu eşitleme", work: (tx) => syncClues(tx, { locale, files }), print: printSummary }, args);
