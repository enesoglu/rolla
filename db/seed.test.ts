// DB'ye dokunuyor: hedef yerel değilse çalışmayı reddeder. DB'ye dokunan ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../lib/db";
import { acceptedAnswers, questions } from "./schema";

/**
 * db/seed.ts bir komut satırı script'idir: import edilince çalışır. Bu
 * yüzden test GERÇEK çağrıyla (node --import tsx db/seed.ts ...) denedikten
 * sonra sonucu veritabanından okur — .env zaten rolla_test'i gösterir.
 *
 * İki dil aynı kaynak id'yi (OVERLAP_ID) ve aynı ipucu metnini taşır: TDK
 * madde id'leri ile WordNet entry id'leri çakıştığı için yinelenme denetimi
 * locale'i de içermezse ikinci satır sessizce atlanırdı. OVERLAP_ID iki
 * sözlüğün de id aralığının çok üzerindedir; temizlik yalnız bu satırlara
 * dokunur.
 */

const OVERLAP_ID = 9_000_101;
const CLUE = "seed denemesi: iki dil aynı id ve ipucu taşır";

const tempDir = mkdtempSync(join(tmpdir(), "rolla-seed-test-"));
const enFile = join(tempDir, "en.jsonl");
const trFile = join(tempDir, "tr.jsonl");

/** Her deneme taze dosyayla başlar; satırlar afterEach'te DB'den silinir. */
beforeEach(() => {
  writeFileSync(enFile, `${JSON.stringify({
    letter: "a",
    clue: CLUE,
    accepted: ["alpha"],
    source_entry_id: OVERLAP_ID,
  })}\n`);
  writeFileSync(trFile, `${JSON.stringify({
    letter: "a",
    clue: CLUE,
    accepted: ["alfa"],
    source_madde_id: OVERLAP_ID,
  })}\n`);
});

/** status !== 0 olduğunda çıktıyla birlikte patlar; aksi hâlde çıktıyı döner. */
function runSeed(args: string[]): string {
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/seed.ts", ...args], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`db/seed.ts ${args.join(" ")} başarısız:\n${result.stdout}\n${result.stderr}`);
  }
  return `${result.stdout}\n${result.stderr}`;
}

/** Ham sonuç: hatanın beklendiği denemeler için. */
function tryRunSeed(args: string[]) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/seed.ts", ...args], {
    encoding: "utf8",
  });
  return {
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
  };
}

/** Yalnız bu testin satırları: OVERLAP_ID + o ipucu metni. */
const seededRows = () =>
  db
    .select()
    .from(questions)
    .where(and(eq(questions.sourceMaddeId, OVERLAP_ID), eq(questions.clue, CLUE)));

afterEach(async () => {
  await db
    .delete(questions)
    .where(and(eq(questions.sourceMaddeId, OVERLAP_ID), eq(questions.clue, CLUE)));
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("db/seed --locale en", () => {
  it("İngilizce satırı yazar: source_entry_id, locale='en', difficulty_source='frequency'", async () => {
    const output = runSeed([enFile, "draft", "--locale", "en"]);
    expect(output).toContain("locale: en");

    const rows = await seededRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      locale: "en",
      sourceMaddeId: OVERLAP_ID,
      difficultySource: "frequency",
      status: "draft",
    });

    // Kabul cevabı da yazıldı; cascade temizlikte onunla gider.
    const answers = await db
      .select()
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, rows[0].id));
    expect(answers.map((a) => a.answerText)).toEqual(["alpha"]);
  });

  it("aynı dosyayı ikinci kez çalıştırmak hiçbir şey eklemez", async () => {
    runSeed([enFile, "draft", "--locale", "en"]);
    const before = await seededRows();

    runSeed([enFile, "draft", "--locale", "en"]);

    const after = await seededRows();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
  });

  it("bayraksız çağrı Türkçedir ve çakışan id+ipucu ayrı dilde ayrı satır olur", async () => {
    runSeed([enFile, "draft", "--locale", "en"]);

    // Türkçe satır aynı id ve ipucu taşır; yinelenme denetimi locale'i
    // içermeseydi bu satır 'zaten kayıtlı' diye atlanırdı.
    const output = runSeed([trFile, "draft"]);
    expect(output).toContain("locale: tr");

    const rows = await seededRows();
    expect(rows).toHaveLength(2);

    const byLocale = Object.fromEntries(rows.map((row) => [row.locale, row]));
    expect(byLocale.tr.difficultySource).toBe("estimate");
    expect(byLocale.tr.sourceMaddeId).toBe(OVERLAP_ID);
    expect(byLocale.en.difficultySource).toBe("frequency");
  });

  it("geçersiz locale anında çıkar ve hiçbir şey yazmaz", async () => {
    const result = tryRunSeed([enFile, "draft", "--locale", "gizli-parola-xx"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("Geçersiz locale");
    expect(result.output).not.toContain("gizli-parola-xx");
    expect(await seededRows()).toHaveLength(0);
  });

  it("--locale en dosyasız çağrılırsa çıkar: Türkçe pilot dosyasına düşmez", async () => {
    const result = tryRunSeed(["--locale", "en"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("dosya yolu gerekli");
  });

  it("bozuk JSON satırı içeriği alıntılanmadan reddedilir, hiçbir şey yazılmaz", async () => {
    const broken = join(tempDir, "bozuk.jsonl");
    writeFileSync(broken, "DATABASE_URL=postgres://kullanici:gizli-deger@host/db\n");
    const result = tryRunSeed([broken, "draft"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("satır 1: JSON bozuk.");
    expect(result.output).not.toContain("gizli-deger");
    expect(await seededRows()).toHaveLength(0);
  });

  it("bilinmeyen bayrak anında çıkar ve hiçbir şey yazmaz", async () => {
    const result = tryRunSeed([enFile, "draft", "--gizli-parola"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("Bilinmeyen seçenek");
    expect(result.output).not.toContain("gizli-parola");
    expect(await seededRows()).toHaveLength(0);
  });
});
