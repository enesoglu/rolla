/**
 * Üretilmiş ipuçlarını veritabanına aktarır.
 *
 *   npm run db:seed                         # data/c_pilot_clues.jsonl, active
 *   npm run db:seed -- data/x.jsonl         # başka dosya
 *   npm run db:seed -- data/x.jsonl draft   # taslak olarak
 *
 * Çalıştırmadan ÖNCE tools/validate_clues.py ile denetleyin; bu script
 * veriyi doğrulamaz, yazar.
 *
 * Tekrar çalıştırmak güvenlidir: (source_madde_id, clue) çifti zaten varsa
 * o satır atlanır. Yarım kalan bir aktarımı baştan çalıştırabilirsiniz.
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
  source_madde_id?: number;
  skip?: boolean;
  reason?: string;
};

const filePath = process.argv[2] ?? "data/c_pilot_clues.jsonl";
const status = (process.argv[3] ?? "active") as "active" | "draft";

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
    } catch (e) {
      throw new Error(`${filePath} satır ${i + 1}: JSON bozuk — ${e}`);
    }
  });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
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

    if (!row.letter || !row.clue || !row.accepted?.length || !row.source_madde_id) {
      problems.push(`satır ${lineNo}: zorunlu alan eksik, atlandı`);
      continue;
    }

    // Aynı kaynak maddeden aynı ipucu zaten varsa tekrar yazma.
    // (Aynı maddenin FARKLI ipuçları kasıtlıdır ve yazılır.)
    const existing = await db
      .select({ id: questions.id })
      .from(questions)
      .where(
        and(
          eq(questions.sourceMaddeId, row.source_madde_id),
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
          letter: row.letter!,
          clue: row.clue!,
          difficulty: row.difficulty ?? 2,
          difficultySource: "estimate",
          style: row.style ?? "duz",
          status,
          sourceMaddeId: row.source_madde_id!,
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
  console.log(`AKTARIM — ${filePath}`);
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
