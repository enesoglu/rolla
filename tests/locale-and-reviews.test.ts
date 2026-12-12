// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { questionReviews, questions } from "../db/schema";
import { db } from "../lib/db";
import { cleanupFixtures, createQuestion, createUser, warmPool } from "./support/db-fixtures";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/**
 * Harf kapsamı, index'ler ve question_reviews gerçek veritabanında
 * denenir: CHECK'in davranışı SQL tarafında, şema nesnesinin metadata'sında
 * değil. (Migrasyon rolla_test'e uygulanmış olmalı; uygulanmamışsa bu dosya
 * kırmızıdır.)
 */

/**
 * Drizzle sürücü hatasını sarmalayabilir; CHECK/unique adı zincirin bir
 * halkasındadır. Hata hiç gelmezse "başarı" sanılmasın: istisna atarız.
 */
async function failureMessages(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const messages: string[] = [];
    for (let cause: unknown = error; cause; cause = (cause as { cause?: unknown }).cause) {
      messages.push(String((cause as { message?: unknown }).message ?? cause));
    }
    return messages.join("\n");
  }
  throw new Error("beklenen reddediş gelmedi");
}

const insertQuestion = (letter: string, locale: "tr" | "en") =>
  db.insert(questions).values({ letter, locale, clue: "kapsam denemesi" });

describe("questions harf kapsamı — dil bazlı CHECK", () => {
  it("'w' Türkçe havuza giremez", async () => {
    const messages = await failureMessages(insertQuestion("w", "tr"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'ç' İngilizce havuza giremez", async () => {
    const messages = await failureMessages(insertQuestion("ç", "en"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'x' İngilizce havuza giremez", async () => {
    const messages = await failureMessages(insertQuestion("x", "en"));
    expect(messages).toMatch(/letter_in_scope/);
  });

  it("'w' İngilizce havuza girer", async () => {
    const id = await createQuestion("w", { locale: "en" });

    const [row] = await db.select().from(questions).where(eq(questions.id, id));
    expect(row.letter).toBe("w");
    expect(row.locale).toBe("en");
  });

  it("Türkçe davranış değişmedi: locale verilmezse satır 'tr' olur", async () => {
    const id = await createQuestion("z");

    const [row] = await db.select().from(questions).where(eq(questions.id, id));
    expect(row.locale).toBe("tr");
  });
});

describe("questions_letter_status_idx", () => {
  it("locale ile başlar: oyun kurulumu tek dilin havuzunu tarar", async () => {
    const result = await db.execute(
      sql`select indexdef from pg_indexes
          where tablename = 'questions' and indexname = 'questions_letter_status_idx'`,
    );
    const [row] = result.rows as { indexdef: string }[];
    expect(row.indexdef).toMatch(/USING btree \(locale, letter, status\)/);
  });
});

describe("question_reviews", () => {
  it("bir üye bir soruyu bir kez yargılar — ikinci satır unique ile döner", async () => {
    const questionId = await createQuestion();
    const userId = await createUser();
    await db.insert(questionReviews).values({ questionId, userId, verdict: "sound" });

    const messages = await failureMessages(
      db.insert(questionReviews).values({ questionId, userId, verdict: "unsure" }),
    );

    expect(messages).toMatch(/question_reviews_uniq/);
  });

  it("soru silinince incelemeleri de gider (cascade)", async () => {
    const questionId = await createQuestion();
    const userId = await createUser();
    await db.insert(questionReviews).values({ questionId, userId, verdict: "broken" });

    await db.delete(questions).where(eq(questions.id, questionId));

    const rows = await db
      .select()
      .from(questionReviews)
      .where(eq(questionReviews.questionId, questionId));
    expect(rows).toHaveLength(0);
  });

  it("üye ve canlı soru indeksleri migrasyonla oluşur", async () => {
    const result = await db.execute(
      sql`select indexname, indexdef from pg_indexes where tablename = 'question_reviews'`,
    );
    const defs = Object.fromEntries(
      (result.rows as { indexname: string; indexdef: string }[]).map((r) => [r.indexname, r.indexdef]),
    );

    // "Bu üyenin bütün incelemeleri" — geri alınanlar dâhil, en yeniden eskiye.
    expect(defs["question_reviews_by_user_idx"]).toMatch(/btree \(user_id, created_at\)/);
    // "Bu sorunun canlı incelemeleri" — kısmi index, geri alınmış satır yok.
    expect(defs["question_reviews_live_idx"]).toMatch(/btree \(question_id\)/);
    expect(defs["question_reviews_live_idx"]).toMatch(/reverted_at IS NULL/);
    expect(defs["question_reviews_uniq"]).toMatch(/UNIQUE INDEX question_reviews_uniq/);
    expect(defs["question_reviews_uniq"]).toMatch(/btree \(question_id, user_id\)/);
  });
});
