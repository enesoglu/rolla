// Imports the queue, which reaches the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  gameSessions,
  questionRevisions,
  questionReviews,
  questions,
  users,
} from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  warmPool,
} from "../tests/support/db-fixtures";
import { db } from "./db";
import { REVIEW_CONSENSUS } from "./moderation-thresholds";
import {
  canReviewQuestion,
  countJudgedToday,
  liveVerdictTallies,
  pickReviewQuestion,
  recordReview,
  type Verdict,
} from "./review-queue";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/** Yayındaki bir soru: kuyruk yalnız yayındaki soruları görür. */
async function activeQuestion(letter = "z") {
  return createQuestion(letter, { status: "active" });
}

/** Bitmiş oyun: ended_at dolmuş oturum. */
async function finishedSession(userId: string, questionId: number, letter = "z") {
  const sessionId = await createSession(userId, [{ questionId, letter }]);
  await db.update(gameSessions).set({ endedAt: new Date() }).where(eq(gameSessions.id, sessionId));
  return sessionId;
}

type ReviewOverrides = { revertedAt?: Date; createdAt?: Date; revoked?: boolean };

/** recordReview'nün bırakacağı satırın aynısı, elle: kontrollü fikstür. */
async function createReview(
  questionId: number,
  userId: string,
  verdict: Verdict,
  { revertedAt, createdAt, revoked }: ReviewOverrides = {},
) {
  await db.insert(questionReviews).values({
    questionId,
    userId,
    verdict,
    ...(revertedAt ? { revertedAt } : {}),
    ...(createdAt ? { createdAt } : {}),
  });
  if (revoked) {
    await db.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));
  }
}

async function reviewsOf(questionId: number) {
  return db.select().from(questionReviews).where(eq(questionReviews.questionId, questionId));
}

async function revisionsOf(questionId: number) {
  return db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId));
}

async function statusOf(questionId: number) {
  const [row] = await db
    .select({ status: questions.status })
    .from(questions)
    .where(eq(questions.id, questionId));
  return row.status;
}

describe("pickReviewQuestion — kapı: kendi bitmiş oyunun, yayında, hükmetmediğin", () => {
  it("üyenin bitmiş oyunundaki yayında soruyu, kanonik cevabıyla verir", async () => {
    const userId = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(userId, questionId);

    await expect(pickReviewQuestion(userId)).resolves.toEqual({
      questionId,
      letter: "z",
      clue: "test ipucu",
      answer: "zeytin",
    });
  });

  it("bakacak soru kalmadıysa null döner", async () => {
    const userId = await createUser();

    await expect(pickReviewQuestion(userId)).resolves.toBeNull();
  });

  it("hükmettiği soruyu bir daha getirmez; geri alınmış hüküm de hükümdür", async () => {
    const userId = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(userId, questionId);

    await createReview(questionId, userId, "sound");
    await expect(pickReviewQuestion(userId)).resolves.toBeNull();

    const otherUser = await createUser();
    const otherQuestion = await activeQuestion("y");
    await finishedSession(otherUser, otherQuestion, "y");
    await createReview(otherQuestion, otherUser, "broken", { revertedAt: new Date() });

    await expect(pickReviewQuestion(otherUser)).resolves.toBeNull();
  });

  it("bitmemiş oyun, başkasının bitmiş oyunu ve yayında olmayan soru girmez", async () => {
    const member = await createUser();
    const unfinished = await activeQuestion("z");
    await createSession(member, [{ questionId: unfinished, letter: "z" }]); // ended_at yok

    const stranger = await createUser();
    const strangersQuestion = await activeQuestion("y");
    await finishedSession(stranger, strangersQuestion, "y");

    const inactive = await createQuestion("v"); // draft
    await finishedSession(member, inactive, "v");

    await expect(pickReviewQuestion(member)).resolves.toBeNull();
  });

  it("canlı hükmü en az olan soru önce gelir", async () => {
    const member = await createUser();
    const fresh = await activeQuestion("z");
    const onceJudged = await activeQuestion("s");
    const twiceJudged = await activeQuestion("v");
    for (const questionId of [fresh, onceJudged, twiceJudged]) {
      await finishedSession(member, questionId);
    }
    // onceJudged: 1 canlı hüküm; twiceJudged: 2 canlı hüküm; fresh: 0.
    const voter = await createUser();
    await createReview(onceJudged, voter, "broken");
    await createReview(twiceJudged, voter, "broken");
    await createReview(twiceJudged, await createUser(), "unsure");

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: fresh });

    // fresh'e hükmedince sıra canlı sayısı 1 olan onceJudged'e gelir (2'ye değil).
    await recordReview({ userId: member, questionId: fresh, verdict: "sound" });
    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: onceJudged });
  });

  it("canlı hüküm eşitse karar Türkçe alfabe sırası verir, id sırası değil", async () => {
    const member = await createUser();
    // İkisi de 1 canlı hüküm. "s" harflisi BÜYÜK id'li: id sırası "z"yi
    // seçerdi — alfabe kuralı olmasaydı test kırmızıya dönerdi.
    const smallerId = await activeQuestion("z");
    const largerId = await activeQuestion("s");
    expect(largerId).toBeGreaterThan(smallerId);
    for (const questionId of [smallerId, largerId]) {
      await finishedSession(member, questionId);
    }
    await createReview(smallerId, await createUser(), "broken");
    await createReview(largerId, await createUser(), "broken");

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: largerId });
  });

  it("kanonik cevabı id sırasından değil kanonik işaretinden seçer", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    // createQuestion tek kanonik cevap ekler; sınamak için cevaplar yeniden
    // kurulur: KANONİK OLMAYAN küçük id'li dursun — id sırası onu seçerdi.
    await db.delete(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId));
    await db.insert(acceptedAnswers).values({
      questionId,
      answerText: "yan cevap",
      normalizedAnswer: normalizeAnswer("yan cevap"),
      isCanonical: false,
    });
    await db.insert(acceptedAnswers).values({
      questionId,
      answerText: "asıl cevap",
      normalizedAnswer: normalizeAnswer("asıl cevap"),
      isCanonical: true,
    });
    await finishedSession(member, questionId);

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ answer: "asıl cevap" });
  });

  it("canlı sayımdan geri alınmış hüküm ve katkısı geri alınmış üye düşer", async () => {
    const member = await createUser();
    const lessLive = await activeQuestion("z");
    const moreLive = await activeQuestion("y");
    for (const questionId of [lessLive, moreLive]) await finishedSession(member, questionId);

    // lessLive: bir canlı + bir geri alınmış + bir geri alınmış üyeden = 1 canlı.
    await createReview(lessLive, await createUser(), "broken");
    await createReview(lessLive, await createUser(), "broken", { revertedAt: new Date() });
    await createReview(lessLive, await createUser(), "broken", { revoked: true });
    // moreLive: iki canlı.
    await createReview(moreLive, await createUser(), "broken");
    await createReview(moreLive, await createUser(), "broken");

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: lessLive });
  });
});

describe("countJudgedToday — 'Bugün N soruya baktın'", () => {
  it("üyenin bugünkü hükümlerini sayar; başkasını ve eskileri saymaz", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);
    await createReview(questionId, member, "sound");

    // Bir üye bir soruya bir kez hükmeder: ikinci bugünkü hüküm başka soruda.
    const second = await activeQuestion("y");
    await finishedSession(member, second, "y");
    await createReview(second, member, "unsure");

    const stranger = await createUser();
    await createReview(questionId, stranger, "broken");

    const old = await activeQuestion("v");
    await finishedSession(member, old, "v");
    await createReview(old, member, "broken", { createdAt: new Date(Date.now() - 72 * 3_600_000) });

    await expect(countJudgedToday(member)).resolves.toBe(2);
    await expect(countJudgedToday(stranger)).resolves.toBe(1);
  });

  it("hiç hüküm vermemiş üye için sıfır döner", async () => {
    await expect(countJudgedToday(await createUser())).resolves.toBe(0);
  });
});

describe("canReviewQuestion — POST kapısı GET'in seçtiği soruyu yineler", () => {
  it("kendi bitmiş oyunundaki yayında soru için true", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(true);
  });

  it("hiç oynamadığı soru için false", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(await createUser(), questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("kendi bitmemiş oturumunda oynadığı soru için false", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await createSession(member, [{ questionId, letter: "z" }]);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("başkasının bitmiş oyunundaki soru için false", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(await createUser(), questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("yayından çekilmiş soruya kapı kapalıdır (oynasa bile)", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });
});

describe("recordReview — hüküm satırı", () => {
  it("hükmü yazar", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");

    await expect(recordReview({ userId: member, questionId, verdict: "broken" })).resolves.toEqual({
      status: "recorded",
    });
    await expect(reviewsOf(questionId)).resolves.toMatchObject([{ userId: member, verdict: "broken" }]);
  });

  it("aynı hüküm ikinci kez hiçbir şeyi değiştirmez", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await recordReview({ userId: member, questionId, verdict: "sound" });
    const [before] = await reviewsOf(questionId);

    await recordReview({ userId: member, questionId, verdict: "sound" });

    const rows = await reviewsOf(questionId);
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe("sound");
    expect(rows[0].createdAt.getTime()).toBe(before.createdAt.getTime());
  });

  it("aynı hüküm konsensüsü YENİDEN yürütmez: geri getirilen soru ikinci karantinaya girmez", async () => {
    // Sahibi karantinadaki soruyu geri getirdi; üyeden biri hükmünü yeniden
    // gönderdi. Hüküm değişmedi: ne satır yazılmalı ne konsensüs — eski kod
    // güncelleme + sayım yapıp soruyu hiç değişmemiş bir hükümle TEKRAR
    // karantinaya sokuyordu.
    const questionId = await activeQuestion("z");
    const member = await createUser();
    await createReview(questionId, member, "broken");
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "broken");

    const result = await recordReview({ userId: member, questionId, verdict: "broken", consensus: T });

    expect(result).toEqual({ status: "recorded" });
    await expect(statusOf(questionId)).resolves.toBe("active");
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
    await expect(reviewsOf(questionId)).resolves.toHaveLength(3);
  });

  it("yayında olmayan soruya hiçbir şey yazılmaz: question_not_active", async () => {
    const questionId = await activeQuestion("z");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));

    const result = await recordReview({
      userId: await createUser(),
      questionId,
      verdict: "broken",
      consensus: T,
    });

    expect(result).toEqual({ status: "question_not_active" });
    await expect(reviewsOf(questionId)).resolves.toEqual([]);
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
  });

  it("katkısı geri alınmış üyeye hiçbir şey yazılmaz: member_revoked", async () => {
    const revokedMember = await createUser();
    await db.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, revokedMember));
    const questionId = await activeQuestion("z");

    const result = await recordReview({
      userId: revokedMember,
      questionId,
      verdict: "broken",
      consensus: T,
    });

    expect(result).toEqual({ status: "member_revoked" });
    await expect(reviewsOf(questionId)).resolves.toEqual([]);
  });

  it("fikir değişikliği satırı günceller, yeni satır doğurmaz", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await recordReview({ userId: member, questionId, verdict: "broken" });

    await recordReview({ userId: member, questionId, verdict: "sound" });

    const rows = await reviewsOf(questionId);
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe("sound");
  });

  it("olmayan soru için hiçbir şey yazmaz", async () => {
    const member = await createUser();

    await expect(
      recordReview({ userId: member, questionId: 2_147_483_647, verdict: "sound" }),
    ).resolves.toEqual({ status: "question_gone" });
  });
});

/** Kendi yuvarlak sayılarıyla sınır testi: üretim değerlerinden bağımsız. */
const T = { minBrokenVerdicts: 3, brokenOverSound: 2 } as const;

/**
 * `n` ayrı üyeden `verdict` hükmü yazar, konsensüsü her zaman T'yle denetler.
 * Üretim sayılarıyla sınanacak yer bunu KULLANMAZ: doğrudan `recordReview`
 * çağırır ve `consensus` anahtarını hiç vermez — varsayılan parametre
 * çağırıcının `undefined`'ını da T'ye çevirdiği için, "üretim sayıları"
 * iddiası bu yardımcıdan geçirilemez.
 */
async function verdictsFrom(questionId: number, verdict: Verdict, n: number) {
  for (let i = 0; i < n; i++) {
    await recordReview({ userId: await createUser(), questionId, verdict, consensus: T });
  }
}

describe("recordReview — konsensüs", () => {
  it("paylaşılan sayılarla: 3 canlı hatalı hüküm karantinaya alır ve tek revizyon yazar", async () => {
    const questionId = await activeQuestion("z");
    const results = [] as Awaited<ReturnType<typeof recordReview>>[];
    for (let i = 0; i < REVIEW_CONSENSUS.minBrokenVerdicts; i++) {
      results.push(
        await recordReview({ userId: await createUser(), questionId, verdict: "broken" }),
      );
    }

    expect(results.filter((r) => r.status === "quarantined")).toHaveLength(1);
    expect(results.at(-1)).toMatchObject({ status: "quarantined" });
    await expect(statusOf(questionId)).resolves.toBe("quarantined");

    const [revision] = await revisionsOf(questionId);
    expect(revision).toMatchObject({
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      appliedByUserId: null,
      reason: `Üye konsensüsü: ${REVIEW_CONSENSUS.minBrokenVerdicts} hatalı, 0 sağlam hüküm.`,
    });
    expect(revision.sourceReportIds).toEqual([]);
  });

  it("eşik bir eksikken karantina yok", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", T.minBrokenVerdicts - 1);

    await expect(statusOf(questionId)).resolves.toBe("active");
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
  });

  it("sağlam hükümler savunur: 3 hatalıya 2 sağlam yetmez, 4 hatalıya 2 sağlam yer", async () => {
    const defended = await activeQuestion("z");
    // Önce savunma: hatalılar doldukça üstün olmalı, yoksa erken karantina.
    await verdictsFrom(defended, "sound", 2);
    await verdictsFrom(defended, "broken", T.minBrokenVerdicts);
    await expect(statusOf(defended)).resolves.toBe("active");

    const outnumbered = await activeQuestion("y");
    await verdictsFrom(outnumbered, "sound", 2);
    await verdictsFrom(outnumbered, "broken", T.minBrokenVerdicts + 1);
    await expect(statusOf(outnumbered)).resolves.toBe("quarantined");
  });

  it("üretim sayılarıyla: 4 hatalıya 2 sağlam yer, 3 hatalıya 2 sağlam yetmez", async () => {
    // Enjeksiyon yok: `consensus` anahtarı HİÇ verilmez, recordReview üretim
    // sayılarını (REVIEW_CONSENSUS) okur. (Varsayılan parametreli yardımcıdan
    // geçirilen `undefined` da T'ye dönüştüğü için bu çağrılar doğrudan.)
    const writeVerdicts = async (questionId: number, verdict: Verdict, n: number) => {
      for (let i = 0; i < n; i++) {
        await recordReview({ userId: await createUser(), questionId, verdict });
      }
    };

    const defended = await activeQuestion("z");
    await writeVerdicts(defended, "sound", 2);
    await writeVerdicts(defended, "broken", REVIEW_CONSENSUS.minBrokenVerdicts);
    await expect(statusOf(defended)).resolves.toBe("active");

    const outnumbered = await activeQuestion("y");
    await writeVerdicts(outnumbered, "sound", 2);
    await writeVerdicts(outnumbered, "broken", REVIEW_CONSENSUS.minBrokenVerdicts + 1);
    await expect(statusOf(outnumbered)).resolves.toBe("quarantined");
  });

  it("unsure hiçbir tarafta sayılmaz: ne doldurur ne savunur", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", T.minBrokenVerdicts - 1);
    await verdictsFrom(questionId, "unsure", 10);

    await expect(statusOf(questionId)).resolves.toBe("active");

    await verdictsFrom(questionId, "broken", 1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
  });

  it("geri alınmış hüküm canlı sayımda yoktur", async () => {
    const questionId = await activeQuestion("z");
    await createReview(questionId, await createUser(), "broken", { revertedAt: new Date() });
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "broken");
    // Canlıda 2 hatalı var: geri alınmış satır sayılsaydı üçüncü canlı hüküm
    // konsensüsü dolduracaktı; sayılmadığı için ses yok.

    await verdictsFrom(questionId, "sound", 1);
    await expect(statusOf(questionId)).resolves.toBe("active");

    // Gerçek üçüncü canlı hüküm konsensüsü doldurur — sayım gerçekten 2 idi.
    await verdictsFrom(questionId, "broken", 1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
  });

  it("katkısı geri alınmış üyenin hükmü canlı sayımda yoktur", async () => {
    const questionId = await activeQuestion("z");
    await createReview(questionId, await createUser(), "broken", { revoked: true });
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "broken");

    await verdictsFrom(questionId, "sound", 1);
    await expect(statusOf(questionId)).resolves.toBe("active");

    await verdictsFrom(questionId, "broken", 1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
  });
});

/**
 * Dışarıdan tutulan bir satır kilidi — yarış sınamalarının kapısı. Bekleyen
 * çağrılar kuyrukta TOPLANIR (kapıyı bekleyenler sayılarak KANITLANIR),
 * `whileHeld` onlar beklerken dünyayı KAPININ İŞLEMİNDEN değiştirir, sonra
 * kapı tek hamlede salınır. Üst üste binme böyle DENETLENİR: Promise.all'in
 * çağrıları sıraya sokup sınamayı tesadüfen yeşiltmesi mümkün değil.
 * whileHeld kapının kendi bağlantısından çalışır: kapının tuttuğu satırı
 * başka bir bağlantıdan yazmak isterse kapının kendi kilidine takılır.
 *
 * Sayım İKİ ATIMLIDIR ve bunun sebebi vardır: aynı satırı bekleyen İKİNCİ
 * oturum, Postgres'in çoklu-bekleyici düzeneğinde kuyruğu tutan BİRİNCİ
 * bekleyenin tuple kilidini bekler; pg_blocking_pids yumuşak bariyeri
 * dolaylı çözmez. "Kapının beklediği oturum, ya kapıyı ya da kapıyı bekleyen
 * bir oturumu bekliyor" sayımı kuyruğun tamamını görür.
 */
type GateTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type HeldGate = {
  /** Kapı kilidi tutuluyor: çağrıları şimdi sal. */
  held: Promise<void>;
  /** Kapı kapandı, kilit bırakıldı: bekleyenler tek hamlede salındı. */
  release: Promise<void>;
};

function holdRowGate(
  lockRow: (tx: GateTx) => Promise<unknown>,
  expectedWaiters: number,
  whileHeld: (tx: GateTx) => Promise<void> = async () => {},
): HeldGate {
  let signalHeld!: () => void;
  const held = new Promise<void>((resolve) => {
    signalHeld = resolve;
  });

  const release = db
    .transaction(async (tx) => {
      await lockRow(tx);
      const pidResult = await tx.execute(sql`select pg_backend_pid() as pid`);
      const gatePid = (pidResult.rows[0] as { pid: number }).pid;
      signalHeld();

      // Bekleyenler kapıya (doğrudan ya da kuyruk bariyeri üzerinden) takılana
      // dek say; toplanamazsa yüksek sesle patla — sessiz geçiş yok.
      let gathered = false;
      for (let attempt = 0; attempt < 400; attempt++) {
        const waiting = await db.execute(sql`
          select count(*)::int as waiting
          from pg_stat_activity a
          where exists (
            select 1
            from pg_stat_activity b
            where b.pid = any(pg_blocking_pids(a.pid))
              and (b.pid = ${gatePid} or ${gatePid} = any(pg_blocking_pids(b.pid)))
          )
        `);
        if (Number((waiting.rows[0] as { waiting: number }).waiting) >= expectedWaiters) {
          gathered = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!gathered) throw new Error(`${expectedWaiters} bekleyen kilit kuyruğunda toplanamadı`);

      await whileHeld(tx);
    })
    .then(() => {});

  return { held, release };
}

/** Soru satırını tutan kapı: recordReview'nin İLK kilidinde bekletir. */
function holdQuestionRow(
  questionId: number,
  expectedWaiters: number,
  whileHeld: (tx: GateTx) => Promise<void> = async () => {},
): HeldGate {
  return holdRowGate(
    (tx) =>
      tx.select({ one: sql`1` }).from(questions).where(eq(questions.id, questionId)).for("update"),
    expectedWaiters,
    whileHeld,
  );
}

/** Üye satırını tutan kapı: recordReview'nin İKİNCİ kilidinde (for share) bekletir. */
function holdMemberRow(userId: string, whileHeld: (tx: GateTx) => Promise<void>): HeldGate {
  return holdRowGate(
    (tx) => tx.select({ one: sql`1` }).from(users).where(eq(users.id, userId)).for("update"),
    1,
    whileHeld,
  );
}

describe("recordReview — kilit kuyruğunda bekleyen hükümler", () => {
  it("aynı anda dolan iki hüküm tek revizyon üretir (kilit sıraya sokar)", async () => {
    const questionId = await activeQuestion("z");
    // İki canlı hatalı hüküm önceden var; salınan ikisi konsensüsü dolduracak.
    await verdictsFrom(questionId, "broken", 2);
    const first = await createUser();
    const second = await createUser();

    const gate = holdQuestionRow(questionId, 2);
    await gate.held;
    const a = recordReview({ userId: first, questionId, verdict: "broken", consensus: T });
    const b = recordReview({ userId: second, questionId, verdict: "broken", consensus: T });
    await gate.release; // ikisi de kuyrukta toplandı; tek hamlede salındı

    const results = await Promise.all([a, b]);

    // Biri karantinaya soktu; diğeri kilit altında ÇEKİLMİŞ soruyu gördü ve
    // hiçbir şey yazmadı (question_not_active) — tek revizyon, tek iz.
    expect(results.filter((r) => r.status === "quarantined")).toHaveLength(1);
    expect(results.filter((r) => r.status === "question_not_active")).toHaveLength(1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
    await expect(revisionsOf(questionId)).resolves.toHaveLength(1);
    await expect(reviewsOf(questionId)).resolves.toHaveLength(3);
  });

  it("bekleyen bir hükmün yanında fikir değiştiren üye: tek karantina, tek revizyon", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", 2);
    const changer = await createUser();
    await createReview(questionId, changer, "sound"); // fikrini değiştirecek üye
    const voter = await createUser();

    const gate = holdQuestionRow(questionId, 2);
    await gate.held;
    const a = recordReview({ userId: changer, questionId, verdict: "broken", consensus: T });
    const b = recordReview({ userId: voter, questionId, verdict: "broken", consensus: T });
    await gate.release;

    const results = await Promise.all([a, b]);

    // Sıra hangisi olursa olsun değişmez: TEK karantina, TEK revizyon; ikinci
    // hüküm artık karantinadaki soruya yazılmaz. Fikir değişikliği kuyruğu
    // bozmaz, ikinci revizyon doğurmaz.
    expect(results.filter((r) => r.status === "quarantined")).toHaveLength(1);
    expect(results.filter((r) => r.status === "question_not_active")).toHaveLength(1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
    await expect(revisionsOf(questionId)).resolves.toHaveLength(1);
  });

  it("soru kilidi ELİNDEYKEN işleyen geri alma: member_revoked, sıfır yazma", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");

    // Kapı ÜYE satırını tutar: recordReview soru kilidini alıp üye satırını
    // `for share` ile okumaya kalkınca kapıda bekeler — soru kilidi onun
    // elinde, geri alma tam o boşlukta işler. `for share` olmasaydı bu okuma
    // kapıyı görmezdi, hüküm yazılırdı.
    const gate = holdMemberRow(member, async (tx) => {
      await tx
        .update(users)
        .set({ contributionsRevokedAt: new Date() })
        .where(eq(users.id, member));
    });
    await gate.held;

    const pending = recordReview({ userId: member, questionId, verdict: "broken", consensus: T });
    await gate.release; // geri alma taahhüt oldu; bekleyen hüküm artık okuyacak

    await expect(pending).resolves.toEqual({ status: "member_revoked" });
    await expect(reviewsOf(questionId)).resolves.toEqual([]);
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
  });
});

describe("liveVerdictTallies — moderatör listesinin sayısı", () => {
  it("canlı hatalı ve sağlam hükümleri sayar; unsure, geri alınmış ve iptal yok sayar", async () => {
    const questionId = await activeQuestion("z");
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "sound");
    await createReview(questionId, await createUser(), "unsure");
    await createReview(questionId, await createUser(), "broken", { revertedAt: new Date() });
    await createReview(questionId, await createUser(), "broken", { revoked: true });

    const tallies = await liveVerdictTallies();

    expect(tallies.get(questionId)).toEqual({ broken: 2, sound: 1 });
  });
});
