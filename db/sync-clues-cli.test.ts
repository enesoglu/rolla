// DB'ye dokunuyor: hedef yerel değilse çalışmayı reddeder. DB'ye dokunan ilk
// import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTcpServer, type AddressInfo, type Server, type Socket } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";

import {
  acceptedAnswers,
  gameAnswers,
  gameSessions,
  questionReports,
  questionRevisions,
  questions,
  users,
} from "./schema";
import { commitWasRejected } from "./apply-command";
import { normalizeAnswer } from "./normalize";
import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";

/**
 * db/sync-clues-cli.ts bir komut satırı script'idir: import edilince çalışır.
 * Bu yüzden test GERÇEK çağrıyla denedikten sonra sonucu veritabanından
 * okur — db/reset-pilot-cli.test.ts ile aynı desen.
 *
 * Komut kendi tek kullanımlık veritabanımıza bağlanır (çocuk sürece
 * DATABASE_URL olarak verilir): paylaşılan rolla_test'e ne kilit konur ne
 * satır silinir. Bu yüzden GERÇEK `--apply --confirm <ad>` koşusu ve "ikinci
 * koşu hiçbir değişiklik bulmaz" da denenebilir.
 */
let tw: ThrowawayDb;
let f: CliScenario;
let tempDir: string;
let clueFile: string;
let enFile: string;

/** Sahte sunucuya giden, gerçeğe asla bağlanmayan URL'ler için hedef. */
const UNREACHABLE_URL = "postgres://rolla:rolla@127.0.0.1:1/rolla_probe";

beforeAll(async () => {
  tw = await createThrowawayDatabase("cluescli");
  // Fikstür BİR kez ekilir: kuru çalışma ve reddedilen --apply'lar satırları
  // yerinde bırakır, gerçek --apply (en son koşu) değişiklikleri uygular.
  // Koşuların sırası bu yüzden önemli.
  f = await plantCliScenario();
  tempDir = mkdtempSync(join(tmpdir(), "rolla-sync-clues-cli-"));
  clueFile = join(tempDir, "clues.jsonl");
  enFile = join(tempDir, "en.jsonl");
  writeFileSync(clueFile, `${MAIN_FILE_ROWS.map((row) => JSON.stringify(row)).join("\n")}\n`);
  writeFileSync(enFile, `${JSON.stringify(EN_FILE_ROW)}\n`);
});

afterAll(async () => {
  rmSync(tempDir, { recursive: true, force: true });
  await tw.drop();
});

/** Gerçek CLI çağrısı. url verilmezse tek kullanımlık veritabanı hedef alınır. */
function runCli(args: string[], databaseUrl: string = tw.url) {
  const started = Date.now();
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/sync-clues-cli.ts", ...args], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started };
}

/**
 * Aynı çağrının eşzamansız hâli. Sahte PostgreSQL sunucusunun aynı süreçte
 * çalışabildiği tek koşu biçimi budur: spawnSync ana sürecin olay
 * döngüsünü durdurur, sahte sunucu o sürede hiçbir bağlantıyı karşılayamaz.
 */
function runCliAsync(script: string, args: string[], databaseUrl: string): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", script, ...args], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => resolve({ status: null, output: output + String(error) }));
    child.on("close", (status) => resolve({ status, output }));
  });
}

type CliScenario = {
  playerId: string;
  qMain: number;
  qProt: number;
  qSkip: number;
  qEn: number;
  mainAnswerId: number;
  modAnswerId: number;
  sessionRow: { sessionId: number; answerId: number; reportId: number };
};

/** Kalıcı fikstür (autocommit): alt süreçler bunların üstünde çalışır. */
async function plantCliScenario(): Promise<CliScenario> {
  const [player] = await tw.db
    .insert(users)
    .values({
      id: `clues-cli-${Math.random().toString(36).slice(2)}`,
      email: `clues-cli-${Math.random().toString(36).slice(2)}@localhost`,
      role: "moderator",
    })
    .returning({ id: users.id });
  const playerId = player.id;

  const [qMain] = await tw.db
    .insert(questions)
    .values({
      locale: "tr",
      letter: "a",
      clue: "eski ipucu",
      difficulty: 2,
      style: "duz",
      status: "active",
      difficultySource: "estimate",
      sourceMaddeId: 2001,
    })
    .returning({ id: questions.id });
  const [qProt] = await tw.db
    .insert(questions)
    .values({
      locale: "tr",
      letter: "b",
      clue: "korunan ipucu",
      difficulty: 2,
      status: "active",
      difficultySource: "play",
      sourceMaddeId: 2002,
    })
    .returning({ id: questions.id });
  const [qSkip] = await tw.db
    .insert(questions)
    .values({ locale: "tr", letter: "c", clue: "skip ipucu", status: "active", sourceMaddeId: 2003 })
    .returning({ id: questions.id });
  await tw.db.insert(questions).values([
    { locale: "tr", letter: "d", clue: "çok bir", status: "active", sourceMaddeId: 2004 },
    { locale: "tr", letter: "d", clue: "çok iki", status: "active", sourceMaddeId: 2004 },
  ]);
  const [qEn] = await tw.db
    .insert(questions)
    .values({ locale: "en", letter: "a", clue: "english clue", status: "active", sourceMaddeId: 2101 })
    .returning({ id: questions.id });

  const [mainAnswer] = await tw.db
    .insert(acceptedAnswers)
    .values({
      questionId: qMain.id,
      answerText: "eski cevap",
      normalizedAnswer: normalizeAnswer("eski cevap"),
      isCanonical: true,
      origin: "seed",
    })
    .returning({ id: acceptedAnswers.id });
  await tw.db.insert(acceptedAnswers).values({
    questionId: qMain.id,
    answerText: "fazlalık",
    normalizedAnswer: normalizeAnswer("fazlalık"),
    origin: "seed",
  });
  const [modAnswer] = await tw.db
    .insert(acceptedAnswers)
    .values({
      questionId: qMain.id,
      answerText: "mod cevabı",
      normalizedAnswer: normalizeAnswer("mod cevabı"),
      origin: "moderator",
    })
    .returning({ id: acceptedAnswers.id });
  await tw.db.insert(acceptedAnswers).values({
    questionId: qProt.id,
    answerText: "eski korunan",
    normalizedAnswer: normalizeAnswer("eski korunan"),
    isCanonical: true,
    origin: "seed",
  });
  await tw.db.insert(acceptedAnswers).values({
    questionId: qEn.id,
    answerText: "old answer",
    normalizedAnswer: normalizeAnswer("old answer"),
    isCanonical: true,
    origin: "seed",
  });

  // qProt'un canlı revizyonu: ipucu bu koşuda yazılmaz.
  await tw.db.insert(questionRevisions).values({
    questionId: qProt.id,
    type: "clue_edited",
    before: { clue: "daha eski" },
    after: { clue: "korunan ipucu" },
    appliedByUserId: playerId,
  });

  // qMain'e bağlı oyun verisi: eşitleme id'leri yerinde tutmalı.
  const [session] = await tw.db
    .insert(gameSessions)
    .values({ userId: playerId })
    .returning({ id: gameSessions.id });
  const [answer] = await tw.db
    .insert(gameAnswers)
    .values({ sessionId: session.id, questionId: qMain.id, letter: "a", outcome: "correct", submittedAnswer: "eski cevap" })
    .returning({ id: gameAnswers.id });
  const [report] = await tw.db
    .insert(questionReports)
    .values({
      questionId: qMain.id,
      userId: playerId,
      sessionId: session.id,
      type: "bad_clue",
      status: "pending",
    })
    .returning({ id: questionReports.id });

  return {
    playerId,
    qMain: qMain.id,
    qProt: qProt.id,
    qSkip: qSkip.id,
    qEn: qEn.id,
    mainAnswerId: mainAnswer.id,
    modAnswerId: modAnswer.id,
    sessionRow: { sessionId: session.id, answerId: answer.id, reportId: report.id },
  };
}

/** Eşitlenecek dosya: her satır bir kuralı örnekler. */
const MAIN_FILE_ROWS = [
  {
    letter: "a",
    clue: "yeni ipucu",
    accepted: ["yeni cevap", "eski cevap"],
    difficulty: 3,
    style: "zipir",
    source_madde_id: 2001,
  },
  {
    letter: "b",
    clue: "dosyanın istediği ipucu",
    accepted: ["korunan cevap"],
    difficulty: 1,
    source_madde_id: 2002,
  },
  { letter: "c", skip: true, source_madde_id: 2003 },
  { letter: "d", clue: "çok", accepted: ["çok cevap"], source_madde_id: 2004 },
  { letter: "e", clue: "veritabanında yok", accepted: ["yeni soru cevabı"], source_madde_id: 2099 },
];

/** en havuzu: kaynak id satırdaki source_entry_id alanından okunur. */
const EN_FILE_ROW = {
  letter: "a",
  clue: "english clue v2",
  accepted: ["new answer", "old answer"],
  source_entry_id: 2101,
};

/** Başka bir bağlantı `questions` tablosunu kilitler; CLI'nin kilit almasını engeller. */
async function holdQuestionsLock(): Promise<Client> {
  const holder = new Client({ connectionString: tw.url });
  await holder.connect();
  await holder.query("begin");
  await holder.query("lock table questions in access exclusive mode");
  return holder;
}

async function releaseQuestionsLock(holder: Client): Promise<void> {
  await holder.query("rollback");
  await holder.end();
}

// ---------------------------------------------------------------------------
// Sahte PostgreSQL sunucusu — ad denetiminin BEGIN'den SONRA, yazan
// bağlantının kendisinde yapıldığını kanıtlar (db:reset-pilot incelemesinden
// kalan açık nokta; db:apply-command.ts iki komutun da motoru olduğu için
// burada İKİ komut da denenir).
//
// Sunucu wire protokolünün (v3) kullanılan bölümünü konuşur: kimlik
// doğrulamasız bağlantı, basit sorgu ('Q') ve drizzle'ın parametreli
// sorguları için genişletilmiş protokol ('P','B','D','E','S'). Her deyimi
// bağlantı başına kaydeder. İki kanıt bir arada:
//   1. İlk deyim 'begin' olmalı; current_database() sorgusu ondan SONRA
//      gelmeli ve bağlantı TEK olmalı (denetim, yazan bağlantının kendisinde).
//   2. Sunucu BEGIN görülmeden sorulan current_database()'e BAŞKA bir ad
//      döner. Denetim BEGIN'den önce taşınırsa komut o adı basar ve test
//      düşer — kanıt, denetimin yerini gerçekten denetler.
// ---------------------------------------------------------------------------

class FakePgServer {
  static readonly EARLY_NAME = "beginden-once-sahte-ad";
  static readonly LATE_NAME = "beginden-sonra-gercek-ad";

  readonly connections: { statements: string[]; sawBegin: boolean }[] = [];
  private readonly server: Server;
  private readonly openSockets = new Set<Socket>();

  private constructor(server: Server) {
    this.server = server;
  }

  get url(): string {
    const { port } = this.server.address() as AddressInfo;
    // sslmode=disable: pg SSL isteği göndermeden düz protokole geçer.
    return `postgres://probe:probe@127.0.0.1:${port}/probe?sslmode=disable`;
  }

  /**
   * Dosyanın kaynak id'leriyle yapılan soru araması bu tek satırı bulur:
   * id, harf, ipucu, zorluk, üslup, durum, zorluk kaynağı. İpucu dosyadakinden
   * farklı, böylece komut gerçekten yazar.
   */
  static readonly QUESTION_ROW = ["1", "a", "sahte sunucudaki eski ipucu", "1", "plain", "active", "frequency"];

  private static isQuestionLookup(query: string): boolean {
    return /^select\b/i.test(query.trim()) && /from "questions"/.test(query) && /"source_madde_id"/.test(query);
  }

  static async start(): Promise<FakePgServer> {
    const fake = new FakePgServer(createTcpServer((socket) => fake.handleConnection(socket)));
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
    return fake;
  }

  async stop(): Promise<void> {
    for (const socket of this.openSockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** CLI süreci bitince: bağlantıların hepsi kapandı mı? (deyimler kaydedilmiştir) */
  async settled(): Promise<void> {
    for (let i = 0; i < 200 && this.openSockets.size > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  // --- wire protokolü v3: pg'nin beklediği çerçeveleme ---

  private static int32(value: number): Buffer {
    const buffer = Buffer.alloc(4);
    buffer.writeInt32BE(value);
    return buffer;
  }

  private static int16(value: number): Buffer {
    const buffer = Buffer.alloc(2);
    buffer.writeInt16BE(value);
    return buffer;
  }

  /** Sunucu iletisi: [tür:1][uzunluk:4, kendisi dâhil][gövde]. */
  private static message(type: string, body: Buffer): Buffer {
    const head = Buffer.alloc(5);
    head.writeUInt8(type.charCodeAt(0), 0);
    head.writeUInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  }

  private static commandComplete(tag: string): Buffer {
    return FakePgServer.message("C", Buffer.from(`${tag}\0`));
  }

  private static readyForQuery(): Buffer {
    return FakePgServer.message("Z", Buffer.from("I"));
  }

  /** Boş sonuçlu deyimler için CommandComplete etiketi. */
  private static tagFor(text: string): string {
    const first = text.trim().split(/\s+/)[0].toLowerCase();
    if (first === "begin") return "BEGIN";
    if (first === "commit") return "COMMIT";
    if (first === "rollback") return "ROLLBACK";
    if (first === "lock") return "LOCK TABLE";
    if (first === "set") return "SET";
    if (first === "select") return "SELECT 0";
    if (first === "delete") return "DELETE 0";
    if (first === "update") return "UPDATE 0";
    if (first === "insert") return "INSERT 0 0";
    return "SELECT 0";
  }

  private handleConnection(socket: Socket): void {
    const connection = { statements: [] as string[], sawBegin: false };
    this.connections.push(connection);
    this.openSockets.add(socket);
    socket.on("error", () => {});

    let startupDone = false;
    let pending = Buffer.alloc(0);
    let lastParsed = "";

    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (!startupDone) {
          // Başlangıç paketi: [uzunluk:4][protokol kodu + parametreler].
          if (pending.length < 4) break;
          const length = pending.readUInt32BE(0);
          if (pending.length < length) break;
          const body = pending.subarray(4, length);
          pending = pending.subarray(length);
          const code = body.length >= 4 ? body.readInt32BE(0) : 0;
          if (code === 80877103) {
            // SSL isteği: düz protokolde devam.
            socket.write("N");
            continue;
          }
          startupDone = true;
          socket.write(FakePgServer.message("R", FakePgServer.int32(0))); // AuthenticationOk
          socket.write(FakePgServer.message("S", Buffer.from("server_version\0" + "16.0\0")));
          socket.write(FakePgServer.message("S", Buffer.from("client_encoding\0" + "UTF8\0")));
          socket.write(FakePgServer.message("S", Buffer.from("DateStyle\0" + "ISO, MDY\0")));
          socket.write(FakePgServer.message("S", Buffer.from("integer_datetimes\0" + "on\0")));
          socket.write(FakePgServer.message("S", Buffer.from("standard_conforming_strings\0" + "on\0")));
          socket.write(FakePgServer.message("K", Buffer.concat([FakePgServer.int32(1234), FakePgServer.int32(5678)])));
          socket.write(FakePgServer.readyForQuery());
          continue;
        }

        if (pending.length < 5) break;
        const length = pending.readUInt32BE(1);
        if (pending.length < 1 + length) break;
        const type = String.fromCharCode(pending.readUInt8(0));
        const body = pending.subarray(5, 1 + length);
        pending = pending.subarray(1 + length);

        if (type === "X") {
          // Terminate: istemci kapanıyor.
          socket.destroy();
          this.openSockets.delete(socket);
          break;
        }
        if (type === "Q") {
          // Basit sorgu (parametresiz deyimler: begin, ad denetimi, kilitler).
          const text = body.subarray(0, body.indexOf(0)).toString("utf8");
          connection.statements.push(text);
          if (/^begin\b/i.test(text.trim())) connection.sawBegin = true;
          if (/current_database/.test(text)) {
            const name = connection.sawBegin ? FakePgServer.LATE_NAME : FakePgServer.EARLY_NAME;
            const field = Buffer.from("database\0");
            const value = Buffer.from(name, "utf8");
            socket.write(
              FakePgServer.message(
                "T",
                Buffer.concat([
                  FakePgServer.int16(1),
                  field,
                  FakePgServer.int32(0),
                  FakePgServer.int16(0),
                  FakePgServer.int32(25), // text
                  FakePgServer.int16(-1),
                  FakePgServer.int32(-1),
                  FakePgServer.int16(0),
                ]),
              ),
            );
            socket.write(FakePgServer.message("D", Buffer.concat([FakePgServer.int16(1), FakePgServer.int32(value.length), value])));
            socket.write(FakePgServer.commandComplete("SELECT 1"));
          } else {
            socket.write(FakePgServer.commandComplete(FakePgServer.tagFor(text)));
          }
          socket.write(FakePgServer.readyForQuery());
          continue;
        }
        if (type === "P") {
          // Genişletilmiş protokol (parametreli drizzle sorguları):
          // Parse → Bind → Describe → Execute → Sync.
          const offset = body.indexOf(0) + 1; // deyim adını atla
          const query = body.subarray(offset, body.indexOf(0, offset)).toString("utf8");
          connection.statements.push(query);
          lastParsed = query;
          socket.write(FakePgServer.message("1", Buffer.alloc(0))); // ParseComplete
          continue;
        }
        if (type === "B") {
          socket.write(FakePgServer.message("2", Buffer.alloc(0))); // BindComplete
          continue;
        }
        if (type === "D") {
          if (FakePgServer.isQuestionLookup(lastParsed)) {
            const columns = FakePgServer.QUESTION_ROW.map((_, i) =>
              Buffer.concat([
                Buffer.from(`c${i}\0`),
                FakePgServer.int32(0),
                FakePgServer.int16(0),
                FakePgServer.int32(25), // text
                FakePgServer.int16(-1),
                FakePgServer.int32(-1),
                FakePgServer.int16(0),
              ]),
            );
            socket.write(FakePgServer.message("T", Buffer.concat([FakePgServer.int16(columns.length), ...columns])));
          } else {
            // NoData: sorgu satır döndürmez; istemci boş sonuç okur.
            socket.write(FakePgServer.message("n", Buffer.alloc(0)));
          }
          continue;
        }
        if (type === "E") {
          if (FakePgServer.isQuestionLookup(lastParsed)) {
            const values = FakePgServer.QUESTION_ROW.map((value) => {
              const bytes = Buffer.from(value, "utf8");
              return Buffer.concat([FakePgServer.int32(bytes.length), bytes]);
            });
            socket.write(FakePgServer.message("D", Buffer.concat([FakePgServer.int16(values.length), ...values])));
            socket.write(FakePgServer.commandComplete("SELECT 1"));
          } else {
            socket.write(FakePgServer.commandComplete(FakePgServer.tagFor(lastParsed)));
          }
          continue;
        }
        if (type === "S") {
          socket.write(FakePgServer.readyForQuery());
          continue;
        }
      }
    });

    socket.on("close", () => this.openSockets.delete(socket));
  }
}

describe("db/sync-clues-cli", () => {
  it("bayraksız çağrı kuru çalışmadır: hedefi ve kesin sayıları basar, hiçbir şeyi değiştirmez", async () => {
    const { status, output } = runCli([clueFile]);

    expect(status).toBe(0);
    expect(output).toContain("KURU ÇALIŞMA");
    // Hedef GERÇEK bağlantıdan: pg'nin bağlandığı host:port ve veritabanı adı.
    expect(output).toContain(`Hedef : ${tw.hostLabel} / ${tw.name}`);
    expect(output).toContain("locale: tr");
    // Tek kullanımlık veritabanı: basılan sayılar bizim satırlarımız.
    expect(output).toMatch(/ipucu\s+: 1\b/);
    expect(output).toMatch(/zorluk\s+: 1\b/);
    expect(output).toMatch(/üslup\s+: 1\b/);
    expect(output).toMatch(/kabul cevabı \(eklendi\)\s*: 2\b/);
    expect(output).toMatch(/kabul cevabı \(değişti\)\s*: 1\b/);
    expect(output).toMatch(/kabul cevabı \(silindi\)\s*: 2\b/);
    // Her değişen ipucu eski ve yeni metniyle basılır.
    expect(output).toContain('"eski ipucu" → "yeni ipucu"');
    // Koruma ve listeler.
    expect(output).toContain("canlı moderatör revizyonu");
    expect(output).toContain("zorluk kaynağı 'play'");
    expect(output).toContain("db:seed gerekir");
    expect(output).toContain("sorular");
    expect(output).toContain("skip ipucu");
    // Uygulama tarifi gerçek adı, durdurma uyarısı da aynı yerde.
    expect(output).toContain(`--apply --confirm ${tw.name}`);
    expect(output).toContain("önce uygulamayı durdurun");

    // --- kuru çalışma: hiçbir şey değişmedi ---
    const [qMain] = await tw.db.select().from(questions).where(eq(questions.id, f.qMain));
    expect(qMain.clue).toBe("eski ipucu");
    expect(qMain.difficulty).toBe(2);
    expect(
      (await tw.db.select({ id: acceptedAnswers.id }).from(acceptedAnswers).where(eq(acceptedAnswers.questionId, f.qMain))).length,
    ).toBe(3);
  });

  it("--apply --confirm olmadan reddedilir: exit 1, hiçbir şey değişmez", async () => {
    const { status, output } = runCli([clueFile, "--apply"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm");
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("eski ipucu");
  });

  it("--confirm --apply olmadan reddedilir: kuru çalışma zaten güvenli", async () => {
    const { status, output } = runCli([clueFile, "--confirm", tw.name]);

    expect(status).toBe(1);
    expect(output).toContain("yalnızca --apply ile");
  });

  it("--confirm bir değer ister", async () => {
    const { status, output } = runCli([clueFile, "--apply", "--confirm"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm bir değer ister");
  });

  it("--apply yanlış adla reddedilir: doğru ad söylenir, verilen değer YANKILANMAZ", async () => {
    const wrong = "kesinlikle-baska-bir-veritabani";

    const { status, output } = runCli([clueFile, "--apply", "--confirm", wrong]);

    expect(status).toBe(1);
    expect(output).toContain("eşleşmiyor");
    expect(output).toContain(`--confirm ${tw.name}`);
    expect(output).not.toContain(wrong);
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("eski ipucu");
  });

  it("bilinmeyen bayrağın ve bağlantı dizisi görünümlü argümanın değeri YANKILANMAZ", async () => {
    const secret = "gizli-baglanti-dizisi-degeri";

    // Bilinmeyen bayrak.
    const flag = runCli([clueFile, `--aply=${secret}`]);
    expect(flag.status).toBe(1);
    expect(flag.output).toContain("Bilinmeyen seçenek");
    expect(flag.output).not.toContain(secret);

    // Konumsal argüman olarak yapıştırılmış bağlantı dizisi: dosya yolu
    // olamaz, değer basılmadan reddedilir.
    const positional = runCli([`postgres://u:${secret}@127.0.0.1:5/db`]);
    expect(positional.status).toBe(1);
    expect(positional.output).toContain("Dosya okunamadı");
    expect(positional.output).not.toContain(secret);

    // Geçersiz --locale değeri de yankılanmaz.
    const locale = runCli([clueFile, `--locale=${secret}`]);
    expect(locale.status).toBe(1);
    expect(locale.output).toContain("Geçersiz --locale");
    expect(locale.output).not.toContain(secret);
  });

  it("--help belgelenen biçimi basar ve veritabanına bağlanmaz", async () => {
    const { status, output } = runCli(["--help"], UNREACHABLE_URL);

    expect(status).toBe(0);
    expect(output).toContain("npm run -s db:sync-clues");
    expect(output).toContain("ÖNCE uygulamayı durdurun");
    expect(output).not.toContain("İpucu eşitleme durdu");
  });

  it("dosya okunamadıysa bağlanmadan exit 1", async () => {
    const missing = join(tempDir, "yok.jsonl");
    const { status, output } = runCli([missing], UNREACHABLE_URL);

    expect(status).toBe(1);
    expect(output).toContain("Dosya okunamadı: 1. yol");
    expect(output).not.toContain("İpucu eşitleme durdu");
  });

  it("klasör verilince içindeki .jsonl dosyaları okunur, öbürleri okunmaz", async () => {
    const dir = join(tempDir, "klasor");
    mkdirSync(dir);
    copyFileSync(clueFile, join(dir, "a.jsonl"));
    writeFileSync(join(dir, "notlar.txt"), "json değil");
    mkdirSync(join(dir, "alt.jsonl"));

    const { status, output } = runCli([dir], tw.url);

    expect(status).toBe(0);
    expect(output).toContain("Dosyalar (1):");
    expect(output).toContain("KURU ÇALIŞMA");
  });

  it.each([
    ["40001", true],
    ["23505", true],
    ["40003", false],
    ["57P01", false],
    ["08006", false],
    ["ECONNRESET", false],
    [undefined, false],
  ])("COMMIT hatası %s: kesin reddedildi mi → %s", (code, rejected) => {
    expect(commitWasRejected(code)).toBe(rejected);
  });

  it("ad denetimi kilitlerden ÖNCE yapılır: kilit tutulurken yanlış ad anında reddedilir", async () => {
    const holder = await holdQuestionsLock();

    try {
      // Kilit elimizde. Ad denetimi LOCK TABLE'dan önce olsaydı bu çağrı
      // kilit beklemeden (5 saniye lock_timeout'u harcamadan) reddedilirdi;
      // sonra olsaydı önce kilit süresi dolardı. Red mesajı kanıttır.
      const { status, output } = runCli([clueFile, "--apply", "--confirm", "yanlis-ad"]);

      expect(status).toBe(1);
      expect(output).toContain("eşleşmiyor");
      expect(output).not.toContain("Uygulamayı durdurup tekrar deneyin");
    } finally {
      await releaseQuestionsLock(holder);
    }
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("eski ipucu");
  });

  it(
    "başka bağlantı kilidi tutuyorsa --apply hiçbir şeyi değiştirmeden durur",
    { timeout: 20_000 },
    async () => {
      const holder = await holdQuestionsLock();

      try {
        const { status, output, elapsedMs } = runCli([clueFile, "--apply", "--confirm", tw.name]);

        // Kısa lock_timeout yüzünden saniyeler içinde temiz duruş (5 sn kilit
        // zaman aşımı + süreç başlatma).
        expect(elapsedMs).toBeLessThan(15_000);
        expect(status).toBe(1);
        expect(output).toContain("Uygulamayı durdurup tekrar deneyin");
        expect(output).toContain("55P03");
      } finally {
        await releaseQuestionsLock(holder);
      }
      expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("eski ipucu");
    },
  );

  it(
    "gerçek --apply --confirm işler; id'ler ve ona bağlı oyun verisi yerinde kalır; ikinci koşu hiçbir şey bulmaz",
    { timeout: 20_000 },
    async () => {
      const first = runCli([clueFile, "--apply", "--confirm", tw.name]);
      expect(first.status).toBe(0);
      expect(first.output).toContain("UYGULANDI");

      // --- değişen soru: YERİNDE güncellendi ---
      const [qMain] = await tw.db.select().from(questions).where(eq(questions.id, f.qMain));
      expect(qMain).toMatchObject({
        id: f.qMain,
        locale: "tr",
        letter: "a",
        clue: "yeni ipucu",
        difficulty: 3,
        style: "zipir",
        status: "active",
        sourceMaddeId: 2001,
      });

      // Cevaplar: eklenen kanonik, kalan aynı satırda (id durur) ama artık
      // kanonik değil, silinen gitti, moderatörünki hiç dokunulmadı.
      const answers = await tw.db
        .select({ answerText: acceptedAnswers.answerText, origin: acceptedAnswers.origin, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qMain))
        .orderBy(acceptedAnswers.id);
      expect(answers).toEqual([
        { answerText: "eski cevap", origin: "seed", isCanonical: false },
        { answerText: "mod cevabı", origin: "moderator", isCanonical: false },
        { answerText: "yeni cevap", origin: "seed", isCanonical: true },
      ]);
      const [keptRow] = await tw.db.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.mainAnswerId));
      expect(keptRow.answerText).toBe("eski cevap");
      expect(keptRow.isCanonical).toBe(false);

      // --- korunan soru: ipucu da zorluk da yazılmadı ---
      const [qProt] = await tw.db.select().from(questions).where(eq(questions.id, f.qProt));
      expect(qProt).toMatchObject({ clue: "korunan ipucu", difficulty: 2, difficultySource: "play" });
      const protAnswers = await tw.db
        .select({ answerText: acceptedAnswers.answerText, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qProt));
      expect(protAnswers).toEqual([{ answerText: "korunan cevap", isCanonical: true }]);

      // --- id'ye bağlı oyun verisi geçerli kaldı ---
      const [gameAnswer] = await tw.db.select().from(gameAnswers).where(eq(gameAnswers.id, f.sessionRow.answerId));
      expect(gameAnswer.questionId).toBe(f.qMain);
      const [report] = await tw.db.select().from(questionReports).where(eq(questionReports.id, f.sessionRow.reportId));
      expect(report.questionId).toBe(f.qMain);

      // --- veritabanında olmayan satır SORU OLARAK EKLENMEDİ ---
      expect(
        (await tw.db.select({ id: questions.id }).from(questions).where(eq(questions.sourceMaddeId, 2099))).length,
      ).toBe(0);

      // --- ikinci koşu: hiçbir değişiklik bulmaz ---
      const second = runCli([clueFile, "--apply", "--confirm", tw.name]);
      expect(second.status).toBe(0);
      expect(second.output).toMatch(/ipucu\s+: 0\b/);
      expect(second.output).toMatch(/zorluk\s+: 0\b/);
      expect(second.output).toMatch(/üslup\s+: 0\b/);
      expect(second.output).toMatch(/kabul cevabı \(eklendi\)\s*: 0\b/);
      expect(second.output).toMatch(/kabul cevabı \(değişti\)\s*: 0\b/);
      expect(second.output).toMatch(/kabul cevabı \(silindi\)\s*: 0\b/);
      // insan kararlık listeler kalır: onlar bu komutun işi değil.
      expect(second.output).toContain("db:seed gerekir");
      expect(second.output).toContain("skip ipucu");
      expect(second.output).toContain("canlı moderatör revizyonu");
    },
  );

  it("--locale en havuzu source_entry_id ile eşitler, tr havuzuna dokunmaz", { timeout: 20_000 }, async () => {
    const { status, output } = runCli([enFile, "--locale", "en", "--apply", "--confirm", tw.name]);

    expect(status).toBe(0);
    expect(output).toContain("locale: en");
    expect(output).toMatch(/ipucu\s+: 1\b/);
    expect(output).toMatch(/kabul cevabı \(eklendi\)\s*: 1\b/);

    const [qEn] = await tw.db.select().from(questions).where(eq(questions.id, f.qEn));
    expect(qEn.clue).toBe("english clue v2");
    const enAnswers = await tw.db
      .select({ answerText: acceptedAnswers.answerText, isCanonical: acceptedAnswers.isCanonical })
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, f.qEn))
      .orderBy(acceptedAnswers.id);
    expect(enAnswers).toEqual([
      { answerText: "old answer", isCanonical: false },
      { answerText: "new answer", isCanonical: true },
    ]);

    // tr havuzu aynı koşudan çıkmadı.
    const [qMain] = await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain));
    expect(qMain.clue).toBe("yeni ipucu");
  });

  it("erişilemeyen sunucu saniyeler içinde exit 1 ile biter ve adresi basmaz", async () => {
    const { status, output, elapsedMs } = runCli([clueFile], UNREACHABLE_URL);

    expect(status).toBe(1);
    expect(elapsedMs).toBeLessThan(10_000);
    expect(output).toContain("Sunucuya bağlanılamadı");
    // Hata iletisi basılmaz: içinde adres ve kimlik bilgisi olabilir.
    expect(output).not.toContain("rolla:rolla");
    expect(output).not.toContain("127.0.0.1:1");
  });

  it("bağlantıyı kabul edip susan sunucuda asılı kalmaz", { timeout: 30_000 }, async () => {
    const silent = createTcpServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as AddressInfo;

    try {
      const { status, output } = runCli([clueFile], `postgres://rolla:gizli-parola@127.0.0.1:${port}/x`);

      expect(status).toBe(1);
      expect(output).toContain("İpucu eşitleme durdu");
      expect(output).not.toContain("gizli-parola");
    } finally {
      silent.close();
    }
  });

  it("bozuk DATABASE_URL ham hata bastırmaz", async () => {
    const { status, output } = runCli([clueFile], "postgres://rolla:gizli-parola@[bozuk/x");

    expect(status).toBe(1);
    expect(output).toContain("İpucu eşitleme durdu");
    expect(output).not.toContain("gizli-parola");
  });
});

// ---------------------------------------------------------------------------
// Ad denetiminin yeri (db:reset-pilot incelemesinden kalan açık nokta):
// BEGIN'den SONRA, yazan bağlantının kendisinde. db:apply-command.ts iki
// komutun da motoru olduğu için iki komut da burada denenir. Sahte sunucu
// BEGIN görülmedikçe doğru adı söylemez; denetim BEGIN'den önce taşınırsa
// ya da başka bir bağlantıya kayarsa bu test düşer.
// ---------------------------------------------------------------------------

describe("ad denetimi BEGIN'den sonra, yazan bağlantıda", () => {
  it("db:reset-pilot: ilk deyim begin, ad sorgusu ondan sonra, bağlantı tek", { timeout: 30_000 }, async () => {
    const fake = await FakePgServer.start();

    try {
      const result = await runCliAsync("db/reset-pilot-cli.ts", [], fake.url);
      await fake.settled();

      expect(result.status).toBe(0);
      expect(result.output).toContain("KURU ÇALIŞMA");
      // Yazan bağlantı denetlenen bağlantının kendisi: ikinci bir TCP
      // bağlantısı açılmadı.
      expect(fake.connections).toHaveLength(1);

      const statements = fake.connections[0].statements;
      expect(statements[0].trim().toLowerCase()).toBe("begin");
      const checkIndex = statements.findIndex((statement) => statement.includes("current_database"));
      expect(checkIndex).toBeGreaterThan(0);

      // Sunucu adı ancak BEGIN'den sonra doğru söylenir: komutun bastığı
      // hedef, denetimin BEGIN'den sonra yapıldığının ta kendisidir.
      expect(result.output).toContain(FakePgServer.LATE_NAME);
      expect(result.output).not.toContain(FakePgServer.EARLY_NAME);
    } finally {
      await fake.stop();
    }
  });

  it("db:sync-clues: ilk deyim begin, ad sorgusu ondan sonra, bağlantı tek", { timeout: 30_000 }, async () => {
    const fake = await FakePgServer.start();

    try {
      const result = await runCliAsync("db/sync-clues-cli.ts", [clueFile], fake.url);
      await fake.settled();

      expect(result.status).toBe(0);
      expect(result.output).toContain("KURU ÇALIŞMA");
      expect(fake.connections).toHaveLength(1);

      const statements = fake.connections[0].statements;
      expect(statements[0].trim().toLowerCase()).toBe("begin");
      const checkIndex = statements.findIndex((statement) => statement.includes("current_database"));
      expect(checkIndex).toBeGreaterThan(0);

      expect(result.output).toContain(FakePgServer.LATE_NAME);
      expect(result.output).not.toContain(FakePgServer.EARLY_NAME);
    } finally {
      await fake.stop();
    }
  });

  // Uygulama yolu ayrıca: yalnız --apply'daki denetim BEGIN'den önce taşınsaydı
  // yukarıdaki kuru çalışmalar bunu görmezdi. --confirm, sunucunun BEGIN'den
  // ÖNCE söylediği ad: erken soran komut onu doğru sanıp yazmaya başlardı.
  it.each([
    ["db:reset-pilot", "db/reset-pilot-cli.ts", []],
    ["db:sync-clues", "db/sync-clues-cli.ts", ["dosya"]],
  ])("%s --apply: ad BEGIN'den sonra sorulur, tutmazsa tek deyim daha çalışmaz", { timeout: 30_000 }, async (_name, cli, files) => {
    const fake = await FakePgServer.start();

    try {
      const args = [...files.map(() => clueFile), "--apply", "--confirm", FakePgServer.EARLY_NAME];
      const result = await runCliAsync(cli, args, fake.url);
      await fake.settled();

      expect(result.status).toBe(1);
      expect(result.output).toContain(`Beklenen: --confirm ${FakePgServer.LATE_NAME}`);
      expect(fake.connections).toHaveLength(1);
      const statements = fake.connections[0].statements.map((statement) => statement.trim().toLowerCase());
      expect(statements).toEqual(["begin", expect.stringContaining("current_database"), "rollback"]);
    } finally {
      await fake.stop();
    }
  });

  it.each([
    ["db:reset-pilot", "db/reset-pilot-cli.ts", [], "delete from"],
    ["db:sync-clues", "db/sync-clues-cli.ts", ["dosya"], 'update "questions" set "clue"'],
  ])("%s --apply: denetim, iş ve COMMIT aynı bağlantıda, bu sırayla", { timeout: 30_000 }, async (_name, cli, files, work) => {
    const fake = await FakePgServer.start();

    try {
      const args = [...files.map(() => clueFile), "--apply", "--confirm", FakePgServer.LATE_NAME];
      const result = await runCliAsync(cli, args, fake.url);
      await fake.settled();

      expect(result.status).toBe(0);
      expect(fake.connections).toHaveLength(1);
      const statements = fake.connections[0].statements.map((statement) => statement.trim().toLowerCase());
      expect(statements[0]).toBe("begin");
      expect(statements[1]).toContain("current_database");
      expect(statements.findIndex((statement) => statement.startsWith(work))).toBeGreaterThan(1);
      expect(statements.at(-1)).toBe("commit");
    } finally {
      await fake.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// Belgelenen biçim `npm run -s ...`: npm -s olmadan komutu argümanlarıyla
// birlikte ekrana basar — argümanlara yapıştırılmış parola ekrana gelir.
// İki komut da belgelenen biçimle, parola görünümlü yanlış argümanla
// çağrılır ve parolanın çıktının HİÇBİR yerinde olmadığı kanıtlanır.
// ---------------------------------------------------------------------------

describe("belgelenen biçim: npm run -s", () => {
  /** npm'i platformuna uygun çağırır; çıkış kodu ve birleşik çıktıyı döner. */
  function runNpm(script: string, arg: string, silent: boolean) {
    const started = Date.now();
    const result = spawnSync("npm", ["run", ...(silent ? ["-s"] : []), script, "--", arg], {
      encoding: "utf8",
      timeout: 120_000,
      // CLI bilinmeyen bayrakta bağlanmadan çıkıyor; yine de gerçek olmayan
      // hedef verelim, yanlışlıkla bir yere bağlanmasın.
      shell: process.platform === "win32",
      env: { ...process.env, DATABASE_URL: UNREACHABLE_URL },
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started };
  }

  it("db:reset-pilot: parola görünümlü yanlış argüman çıktının hiçbir yerinde değil", () => {
    const secret = "gizli-parola-npm-reset-pilot";
    const { status, output } = runNpm("db:reset-pilot", `--aply=${secret}`, true);

    expect(status).toBe(1);
    expect(output).toContain("Bilinmeyen seçenek");
    expect(output).not.toContain(secret);
  });

  it("db:sync-clues: parola görünümlü yanlış argüman çıktının hiçbir yerinde değil", () => {
    const secret = "gizli-parola-npm-sync-clues";
    const { status, output } = runNpm("db:sync-clues", `--aply=${secret}`, true);

    expect(status).toBe(1);
    expect(output).toContain("Bilinmeyen seçenek");
    expect(output).not.toContain(secret);
  });

  it("db:sync-clues: dosya yolu yerine yapıştırılmış parola çıktının hiçbir yerinde değil", () => {
    const secret = "gizli-parola-npm-yol";
    const { status, output } = runNpm("db:sync-clues", secret, true);

    expect(status).toBe(1);
    expect(output).toContain("Dosya okunamadı");
    expect(output).not.toContain(secret);
  });

  it("-s olmasaydı npm argümanı basardı: kuralın nedeni kanıtlanır", () => {
    // Karşıt deney: aynı çağrı -s olmadan npm'in komut yankısında parolayı
    // GÖSTERİR. Belgelenen biçimin -s'si tam bunu engeller.
    const secret = "gizli-parola-npm-yanki";
    const { output } = runNpm("db:sync-clues", `--aply=${secret}`, false);

    expect(output).toContain(secret);
  });
});
