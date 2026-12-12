// DB'ye dokunuyor: hedef yerel değilse çalışmayı reddeder. DB'ye dokunan ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { spawnSync } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";

import {
  acceptedAnswers,
  accounts,
  gameSessions,
  questionReports,
  questionRevisions,
  questionReviews,
  questionStats,
  questions,
  rejectedAnswers,
  sessions as authSessions,
  users,
} from "./schema";
import { normalizeAnswer } from "./normalize";
import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";

/**
 * db/reset-pilot-cli.ts bir komut satırı script'idir: import edilince çalışır.
 * Bu yüzden test GERÇEK çağrıyla denedikten sonra sonucu veritabanından
 * okur — db/seed.test.ts ile aynı desen.
 *
 * Komut kendi tek kullanımlık veritabanımıza bağlanır (çocuk sürece
 * DATABASE_URL olarak verilir): paylaşılan rolla_test'e ne kilit konur ne
 * satır silinir. Bu yüzden GERÇEK `--apply --confirm <ad>` koşusu ve
 * "ikinci koşu hiçbir şey bulmaz" da denenebilir — silinen satırlar başka
 * dosyanın satırı değildir, sayılar kesindir.
 */
let tw: ThrowawayDb;
let f: CliScenario;

beforeAll(async () => {
  tw = await createThrowawayDatabase("cli");
  // Fikstür BİR kez ekilir: kuru çalışma ve reddedilen --apply'lar satırları
  // yerinde bırakır, gerçek --apply (en son koşu) hepsini tüketir. Her test
  // kendi başına ekilseydi sayılar birikirdi ve kesin denetim imkânsızlaşırdı.
  f = await plantCliScenario();
});

afterAll(async () => {
  await tw.drop();
});

/** Gerçek CLI çağrısı. url verilmezse tek kullanımlık veritabanı hedef alınır. */
function runCli(args: string[], databaseUrl: string = tw.url) {
  const started = Date.now();
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/reset-pilot-cli.ts", ...args], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started };
}

type CliScenario = {
  playerId: string;
  draftQ: number;
  quarantinedQ: number;
  retiredQ: number;
  reportId: number;
};

/** Kalıcı fikstür (autocommit): alt süreçler bunların üstünde çalışır. */
async function plantCliScenario(): Promise<CliScenario> {
  const [player] = await tw.db
    .insert(users)
    .values({
      id: `pilot-cli-${Math.random().toString(36).slice(2)}`,
      email: `pilot-cli-${Math.random().toString(36).slice(2)}@localhost`,
      role: "moderator",
      trustScore: 0.9,
      reportsResolved: 3,
      reportsAccurate: 2,
      goldSeen: 5,
      goldCorrect: 4,
      contributionsRevokedAt: new Date("2030-06-01T12:00:00Z"),
    })
    .returning({ id: users.id });
  const playerId = player.id;

  await tw.db.insert(accounts).values({
    userId: playerId,
    type: "oauth",
    provider: "google",
    providerAccountId: playerId,
  });
  await tw.db.insert(authSessions).values({
    sessionToken: `pilot-cli-${playerId}`,
    userId: playerId,
    expires: new Date("2031-01-01T00:00:00Z"),
  });

  const [draftQ] = await tw.db
    .insert(questions)
    .values({ letter: "z", clue: "test ipucu", status: "draft" })
    .returning({ id: questions.id });
  const [quarantinedQ] = await tw.db
    .insert(questions)
    .values({ letter: "y", clue: "test ipucu", status: "quarantined" })
    .returning({ id: questions.id });
  const [retiredQ] = await tw.db
    .insert(questions)
    .values({ letter: "v", clue: "test ipucu", status: "retired" })
    .returning({ id: questions.id });

  // Tohum cevabı kalır; moderatör cevabı gider.
  await tw.db.insert(acceptedAnswers).values({
    questionId: draftQ.id,
    answerText: "zeytin",
    normalizedAnswer: normalizeAnswer("zeytin"),
    isCanonical: true,
  });
  await tw.db.insert(acceptedAnswers).values({
    questionId: draftQ.id,
    answerText: "mod cevabı",
    normalizedAnswer: normalizeAnswer("mod cevabı"),
    origin: "moderator",
  });

  await tw.db.insert(questionRevisions).values([
    { questionId: draftQ.id, type: "clue_edited", before: { clue: "eski ipucu" }, after: { clue: "test ipucu" }, appliedByUserId: playerId },
    { questionId: quarantinedQ.id, type: "status_changed", before: { status: "active" }, after: { status: "quarantined" }, appliedByUserId: playerId },
    { questionId: retiredQ.id, type: "clue_edited", before: { clue: "eski" }, after: { clue: "yeni" }, revertedAt: new Date("2030-06-02T00:00:00Z"), revertedByUserId: playerId },
  ]);

  // Şikâyet bir oturum ister; oturum da silinir.
  const [session] = await tw.db
    .insert(gameSessions)
    .values({ userId: playerId })
    .returning({ id: gameSessions.id });
  const [report] = await tw.db
    .insert(questionReports)
    .values({
      questionId: draftQ.id,
      userId: playerId,
      sessionId: session.id,
      type: "alt_answer_valid",
      status: "pending",
    })
    .returning({ id: questionReports.id });

  await tw.db.insert(questionReviews).values({ questionId: draftQ.id, userId: playerId, verdict: "sound" });
  await tw.db.insert(questionStats).values({ questionId: draftQ.id, shown: 10, correct: 1 });
  await tw.db.insert(rejectedAnswers).values({
    questionId: draftQ.id,
    normalizedAnswer: normalizeAnswer("isyan"),
    count: 5,
  });

  return { playerId, draftQ: draftQ.id, quarantinedQ: quarantinedQ.id, retiredQ: retiredQ.id, reportId: report.id };
}

async function reportStillThere(reportId: number): Promise<boolean> {
  const rows = await tw.db
    .select({ id: questionReports.id })
    .from(questionReports)
    .where(eq(questionReports.id, reportId));
  return rows.length === 1;
}

/** Başka bir bağlantı `users` tablosunu kilitler; CLI'nin kilit almasını engeller. */
async function holdUsersLock(): Promise<Client> {
  const holder = new Client({ connectionString: tw.url });
  await holder.connect();
  await holder.query("begin");
  await holder.query("lock table users in access exclusive mode");
  return holder;
}

async function releaseUsersLock(holder: Client): Promise<void> {
  await holder.query("rollback");
  await holder.end();
}

describe("db/reset-pilot-cli", () => {
  // Fikstür beforeAll'da BİR kez ekilir ve kalıcıdır; koşuların sırası
  // önemli: kuru çalışma ve reddedilen --apply'lar VERİ DURURKEN çalışır,
  // gerçek --apply (en son) hepsini tüketir.

  it("bayraksız çağrı kuru çalışmadır: hedefi ve kesin sayıları basar, hiçbir şey silmez", async () => {
    const { status, output } = runCli([]);

    expect(status).toBe(0);
    expect(output).toContain("KURU ÇALIŞMA");
    // Hedef GERÇEK bağlantıdan: pg'nin bağlandığı host:port ve veritabanı adı.
    expect(output).toContain(`Hedef : ${tw.hostLabel} / ${tw.name}`);
    // Tek kullanımlık veritabanı: basılan sayılar bizim satırlarımız.
    expect(output).toMatch(/question_reviews\s*: 1\b/);
    expect(output).toMatch(/question_reports\s*: 1\b/);
    expect(output).toMatch(/question_revisions\s*: 3\b/);
    expect(output).toMatch(/game_sessions\s*: 1\b/);
    expect(output).toMatch(/users\s*: 1\b/);
    expect(output).toMatch(/questions\s*: 1\b/);
    // Uygulama tarifi gerçek adı, durdurma uyarısı da aynı yerde.
    expect(output).toContain(`--apply --confirm ${tw.name}`);
    expect(output).toContain("önce uygulamayı durdurun");

    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("--apply --confirm olmadan reddedilir: exit 1, hiçbir şey değişmez", async () => {

    const { status, output } = runCli(["--apply"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm");
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("--apply yanlış adla reddedilir: doğru ad söylenir, verilen değer YANKILANMAZ", async () => {
    const wrong = "kesinlikle-baska-bir-veritabani";

    const { status, output } = runCli(["--apply", "--confirm", wrong]);

    expect(status).toBe(1);
    expect(output).toContain("eşleşmiyor");
    expect(output).toContain(`--confirm ${tw.name}`);
    expect(output).not.toContain(wrong);
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("ad denetimi kilitlerden ÖNCE yapılır: kilit tutulurken yanlış ad anında reddedilir", async () => {
    const holder = await holdUsersLock();

    try {
      // Kilit elimizde. Ad denetimi LOCK TABLE'dan önce olsaydı bu çağrı
      // kilit beklemeden (5 saniye lock_timeout'u harcamadan) reddedilirdi;
      // sonra olsaydı önce kilit süresi dolardı. Red mesajı kanıttır.
      const { status, output } = runCli(["--apply", "--confirm", "yanlis-ad"]);

      expect(status).toBe(1);
      expect(output).toContain("eşleşmiyor");
      expect(output).not.toContain("Uygulamayı durdurup tekrar deneyin");
    } finally {
      await releaseUsersLock(holder);
    }
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it(
    "başka bağlantı kilidi tutuyorsa --apply hiçbir şey değiştirmeden durur",
    { timeout: 20_000 },
    async () => {
      const holder = await holdUsersLock();

      try {
        const { status, output, elapsedMs } = runCli(["--apply", "--confirm", tw.name]);

        // Kısa lock_timeout yüzünden saniyeler içinde temiz duruş (5 sn kilit
        // zaman aşımı + süreç başlatma).
        expect(elapsedMs).toBeLessThan(15_000);
        expect(status).toBe(1);
        expect(output).toContain("Uygulamayı durdurup tekrar deneyin");
        expect(output).toContain("55P03");
        expect(await reportStillThere(f.reportId)).toBe(true);
      } finally {
        await releaseUsersLock(holder);
      }
    },
  );

  it(
    "gerçek --apply --confirm işler; ikinci koşu hiçbir şey bulmaz",
    { timeout: 20_000 },
    async () => {
      const first = runCli(["--apply", "--confirm", tw.name]);
      expect(first.status).toBe(0);
      expect(first.output).toContain("UYGULANDI");
      expect(first.output).toMatch(/question_reports\s*: 1\b/);

      // --- veritabanı gerçekten sıfırlandı ---
      expect(
        await tw.db.select({ id: questionReports.id }).from(questionReports).where(eq(questionReports.id, f.reportId)),
      ).toEqual([]);
      expect(
        await tw.db.select({ id: questionReviews.id }).from(questionReviews).where(eq(questionReviews.questionId, f.draftQ)),
      ).toEqual([]);
      expect(
        await tw.db.select({ id: questionRevisions.id }).from(questionRevisions).where(inArray(questionRevisions.questionId, [f.draftQ, f.quarantinedQ, f.retiredQ])),
      ).toEqual([]);
      expect(await tw.db.select().from(questionStats).where(eq(questionStats.questionId, f.draftQ))).toEqual([]);
      expect(await tw.db.select().from(rejectedAnswers).where(eq(rejectedAnswers.questionId, f.draftQ))).toEqual([]);

      // tohum cevabı kalır, moderatör cevabı gitti
      const answers = await tw.db
        .select({ origin: acceptedAnswers.origin })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.draftQ));
      expect(answers).toEqual([{ origin: "seed" }]);

      // kullanıcı sıfırlandı ama kimliği, rolü, hesabı ve oturumu yerinde
      const [player] = await tw.db.select().from(users).where(eq(users.id, f.playerId));
      expect(player).toMatchObject({
        role: "moderator",
        trustScore: 0.5,
        reportsResolved: 0,
        reportsAccurate: 0,
        goldSeen: 0,
        goldCorrect: 0,
        contributionsRevokedAt: null,
      });
      expect(await tw.db.select({ userId: accounts.userId }).from(accounts).where(eq(accounts.userId, f.playerId))).toHaveLength(1);
      expect(await tw.db.select({ userId: authSessions.userId }).from(authSessions).where(eq(authSessions.userId, f.playerId))).toHaveLength(1);

      // karantina active'e; retired/draft dokunulmaz
      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.quarantinedQ)))[0].status).toBe("active");
      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.retiredQ)))[0].status).toBe("retired");
      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.draftQ)))[0].status).toBe("draft");

      // --- ikinci koşu: hiçbir şey bulmaz ---
      const second = runCli(["--apply", "--confirm", tw.name]);
      expect(second.status).toBe(0);
      expect(second.output).toContain("UYGULANDI");
      expect(second.output).toMatch(/question_reports\s*: 0\b/);
      expect(second.output).toMatch(/game_sessions\s*: 0\b/);
      expect(second.output).toMatch(/users\s*: 0\b/);
      expect(second.output).toMatch(/questions\s*: 0\b/);
      // elle karar listeleri kalır: onlar bu komutun işi değil
      expect(second.output).toMatch(/retired \(1\)/);
      expect(second.output).toMatch(/draft \(1\)/);
    },
  );

  it("erişilemeyen sunucu saniyeler içinde exit 1 ile biter ve adresi basmaz", async () => {
    const unreachable = "postgres://rolla:rolla@127.0.0.1:1/rolla_probe";

    const { status, output, elapsedMs } = runCli([], unreachable);

    expect(status).toBe(1);
    expect(elapsedMs).toBeLessThan(10_000);
    expect(output).toContain("Sunucuya bağlanılamadı");
    // Hata iletisi basılmaz: içinde adres ve kimlik bilgisi olabilir.
    expect(output).not.toContain("rolla:rolla");
    expect(output).not.toContain("127.0.0.1:1");
  });

  it("bağlantıyı kabul edip susan sunucuda asılı kalmaz", { timeout: 30_000 }, async () => {
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as AddressInfo;

    try {
      const { status, output } = runCli([], `postgres://rolla:gizli-parola@127.0.0.1:${port}/x`);

      expect(status).toBe(1);
      expect(output).toContain("Pilot sıfırlama durdu");
      expect(output).not.toContain("gizli-parola");
    } finally {
      silent.close();
    }
  });

  it("bozuk DATABASE_URL ham hata bastırmaz", () => {
    const { status, output } = runCli([], "postgres://rolla:gizli-parola@[bozuk/x");

    expect(status).toBe(1);
    expect(output).toContain("Pilot sıfırlama durdu");
    expect(output).not.toContain("gizli-parola");
  });

  it("--help önce uygulamanın durdurulmasını söyler ve veritabanına bağlanmaz", () => {
    const { status, output } = runCli(["--help"], "postgres://127.0.0.1:1/x");

    expect(status).toBe(0);
    expect(output).toContain("ÖNCE uygulamayı durdurun");
  });

  it("bilinmeyen bayrağın ve fazladan argümanın değeri YANKILANMAZ", async () => {
    const secret = "gizli-baglanti-dizisi-degeri";

    const flag = runCli([`--aply=${secret}`]);
    expect(flag.status).toBe(1);
    expect(flag.output).toContain("Bilinmeyen seçenek");
    expect(flag.output).not.toContain(secret);

    const positional = runCli([`postgres://u:${secret}@127.0.0.1/db`]);
    expect(positional.status).toBe(1);
    expect(positional.output).not.toContain(secret);
  });

  it("--confirm --apply olmadan reddedilir: kuru çalışma zaten güvenli", async () => {
    const { status, output } = runCli(["--confirm", tw.name]);

    expect(status).toBe(1);
    expect(output).toContain("yalnızca --apply ile");
  });

  it("--confirm bir değer ister", async () => {
    const { status, output } = runCli(["--apply", "--confirm"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm bir değer ister");
  });
});
