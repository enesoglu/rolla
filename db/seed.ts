/**
 * Üretilmiş ipuçlarını veritabanına aktarır.
 *
 *   npm run db:seed                         # data/c_pilot_clues.jsonl, active
 *   npm run db:seed '--' data/x.jsonl         # başka dosya
 *   npm run db:seed '--' data/x.jsonl draft   # taslak olarak
 *   npm run db:seed '--' data/x.jsonl draft --locale en   # İngilizce havuz
 *
 * Çift tire tırnakla: PowerShell'de tırnaksız -- npm'e ulaşmaz, npm
 * --locale'i kendi seçeneği sayar ve komut Türkçe çalışır.
 *
 * --locale en: satırların kaynak id'si source_entry_id alanındadır ve
 * difficulty_source 'frequency' olur (WordNet havuzu frekans listesinden
 * sıralandı). locale verilmezse davranış bugünküyle aynıdır: Türkçe,
 * source_madde_id, 'estimate'.
 *
 * Çalıştırmadan ÖNCE tools/validate_clues.py ile denetleyin; bu script
 * veriyi doğrulamaz, yazar.
 *
 * Tekrar çalıştırmak güvenlidir: (locale, source_madde_id, clue) üçlüsü
 * zaten varsa o satır atlanır. Yarım kalan bir aktarımı baştan
 * çalıştırabilirsiniz. Yinelenme denetimi dili de içerir, çünkü TDK madde
 * id'leri ile WordNet entry id'leri çakışabilir.
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { acceptedAnswers, questions } from "./schema";
import { normalizeAnswer } from "./normalize";

type ClueRow = {
  letter?: string;
  clue?: string;
  accepted?: string[];
  difficulty?: number;
  style?: "duz" | "zipir";
  /** Türkçe kaynağın (TDK) madde id'si. */
  source_madde_id?: number;
  /** İngilizce kaynağın (WordNet) entry id'si — source_madde_id kolonuna yazılır. */
  source_entry_id?: number;
  skip?: boolean;
  reason?: string;
};

/** Bir satırın kaynak id'si hangi alandan okunur — dile göre. */
const SOURCE_ID_FIELD = { tr: "source_madde_id", en: "source_entry_id" } as const;

/**
 * Komut satırı: konumsal argümanlar (dosya, durum) + --locale tr|en bayrağı.
 * Bilinmeyen bayrak veya geçersiz değer hemen çıkar: yanlış dil sessizce
 * Türkçe havuza yazılırsa fark edilmez.
 */
function parseArgs(argv: string[]): { locale: keyof typeof SOURCE_ID_FIELD; positional: string[] } {
  const positional: string[] = [];
  let locale: keyof typeof SOURCE_ID_FIELD = "tr";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--locale" || arg.startsWith("--locale=")) {
      locale = (arg === "--locale" ? argv[++i] : arg.slice("--locale=".length)) as
        | "tr"
        | "en";
      if (!["tr", "en"].includes(locale) || !locale) {
        // Değer yankılanmaz: yanlış yere yapıştırılmış bir parola olabilir.
        console.error("Geçersiz locale (tr veya en).");
        process.exit(1);
      }
    } else if (arg.startsWith("--")) {
      console.error("Bilinmeyen seçenek; güvenlik için değeri gösterilmez.");
      process.exit(1);
    } else {
      positional.push(arg);
    }
  }

  return { locale, positional };
}

const { locale, positional } = parseArgs(process.argv.slice(2));
// Varsayılan dosya Türkçe pilottur: İngilizce çağrı onu açıp her satırı atlar
// ve 0 soruyla "başarılı" biterdi.
if (locale === "en" && !positional[0]) {
  console.error("--locale en için dosya yolu gerekli: npm run db:seed '--' data/x.jsonl --locale en");
  process.exit(1);
}

const filePath = positional[0] ?? "data/c_pilot_clues.jsonl";
const status = (positional[1] ?? "active") as "active" | "draft";

if (!["active", "draft"].includes(status)) {
  console.error(`Geçersiz durum: ${status} (active veya draft)`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL tanımlı değil — .env dosyasını kontrol edin.");
  process.exit(1);
}

const rows: ClueRow[] = readFileSync(filePath, "utf-8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l, i) => {
    try {
      return JSON.parse(l) as ClueRow;
    } catch {
      // JSON.parse'ın iletisi dosyanın içinden alıntı yapar: yanlışlıkla
      // verilen bir .env dosyasının içeriği ekrana gelmesin.
      console.error(`${filePath} satır ${i + 1}: JSON bozuk.`);
      process.exit(1);
    }
  });

// Ulaşılamayan sunucuda sonsuza dek beklemesin.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
const db = drizzle(pool);

let inserted = 0;
let skippedExisting = 0;
let skippedByGenerator = 0;
let answerCount = 0;
const problems: string[] = [];

try {
  for (const [i, row] of rows.entries()) {
    const lineNo = i + 1;

    if (row.skip) {
      skippedByGenerator++;
      continue;
    }

    if (!row.letter || !row.clue || !row.accepted?.length) {
      problems.push(`satır ${lineNo}: zorunlu alan eksik, atlandı`);
      continue;
    }
    // Kaynak id hangi alandan okunacağı dile bağlı; değeri her iki dilde de
    // mevcut source_madde_id kolonunda saklanır.
    const sourceId = locale === "en" ? row.source_entry_id : row.source_madde_id;
    if (!sourceId) {
      problems.push(`satır ${lineNo}: ${SOURCE_ID_FIELD[locale]} eksik, atlandı`);
      continue;
    }

    // Aynı kaynak maddeden aynı ipucu zaten varsa tekrar yazma. Denetim
    // locale'i de içerir: iki sözlüğün id'leri çakışır, aynı id+ipucu iki
    // dilde ayrı satırdır. (Aynı maddenin FARKLI ipuçları kasıtlıdır ve yazılır.)
    const existing = await db
      .select({ id: questions.id })
      .from(questions)
      .where(
        and(
          eq(questions.locale, locale),
          eq(questions.sourceMaddeId, sourceId),
          eq(questions.clue, row.clue),
        ),
      )
      .limit(1);

    if (existing.length) {
      skippedExisting++;
      continue;
    }

    await db.transaction(async (tx) => {
      const [q] = await tx
        .insert(questions)
        .values({
          locale,
          letter: row.letter!,
          clue: row.clue!,
          difficulty: row.difficulty ?? 2,
          // Türkçe ipuçları tdk_refine'ın vekil puanıyla ('estimate') girdi;
          // İngilizce havuz frekans listesinden sıralandı ('frequency').
          difficultySource: locale === "en" ? "frequency" : "estimate",
          style: row.style ?? "duz",
          status,
          sourceMaddeId: sourceId,
        })
        .returning({ id: questions.id });

      // Normalize edilmiş hâli aynı olan varyantlar tek satır olur;
      // aksi halde unique index patlar.
      const seen = new Set<string>();
      const values = [];
      for (const [idx, raw] of row.accepted!.entries()) {
        const normalized = normalizeAnswer(raw);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        values.push({
          questionId: q.id,
          answerText: raw,
          normalizedAnswer: normalized,
          isCanonical: idx === 0,
          origin: "seed" as const,
        });
      }

      if (!values.length) {
        throw new Error(`satır ${lineNo}: geçerli cevap üretilemedi`);
      }

      await tx.insert(acceptedAnswers).values(values);
      answerCount += values.length;
    });

    inserted++;
  }

  console.log("=".repeat(56));
  console.log(`AKTARIM — ${filePath} (locale: ${locale})`);
  console.log("=".repeat(56));
  console.log(`  Dosyadaki satır       : ${rows.length}`);
  console.log(`  Eklenen soru          : ${inserted}  (durum: ${status})`);
  console.log(`  Eklenen kabul cevabı  : ${answerCount}`);
  console.log(`  Üretimde atlanmış     : ${skippedByGenerator}`);
  console.log(`  Zaten kayıtlı         : ${skippedExisting}`);
  if (problems.length) {
    console.log(`\n  [!] Sorunlu satırlar (${problems.length}):`);
    for (const p of problems) console.log(`      ${p}`);
  }
} catch (err) {
  console.error("\nAktarım hata ile durdu:", err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
