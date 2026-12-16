// Touches the database: refuses to run unless DATABASE_URL targets localhost.
// Must be imported before any DB-touching module (see tests/db-test-guard.test.ts).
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

let tw: ThrowawayDb;
let f: CliScenario;
let tempDir: string;
let clueFile: string;
let enFile: string;

const UNREACHABLE_URL = "postgres://rolla:rolla@127.0.0.1:1/rolla_probe";

beforeAll(async () => {
  tw = await createThrowawayDatabase("cluescli");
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

function runCli(args: string[], databaseUrl: string = tw.url) {
  const started = Date.now();
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/sync-clues-cli.ts", ...args], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started };
}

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
      clue: "old clue",
      difficulty: 2,
      style: "plain",
      status: "active",
      difficultySource: "estimate",
      sourceEntryId: 2001,
    })
    .returning({ id: questions.id });
  const [qProt] = await tw.db
    .insert(questions)
    .values({
      locale: "tr",
      letter: "b",
      clue: "protected clue",
      difficulty: 2,
      status: "active",
      difficultySource: "play",
      sourceEntryId: 2002,
    })
    .returning({ id: questions.id });
  const [qSkip] = await tw.db
    .insert(questions)
    .values({ locale: "tr", letter: "c", clue: "skip clue", status: "active", sourceEntryId: 2003 })
    .returning({ id: questions.id });
  await tw.db.insert(questions).values([
    { locale: "tr", letter: "d", clue: "dup one", status: "active", sourceEntryId: 2004 },
    { locale: "tr", letter: "d", clue: "dup two", status: "active", sourceEntryId: 2004 },
  ]);
  const [qEn] = await tw.db
    .insert(questions)
    .values({ locale: "en", letter: "a", clue: "english clue", status: "active", sourceEntryId: 2101 })
    .returning({ id: questions.id });

  const [mainAnswer] = await tw.db
    .insert(acceptedAnswers)
    .values({
      questionId: qMain.id,
      answerText: "old answer",
      normalizedAnswer: normalizeAnswer("old answer"),
      isCanonical: true,
      origin: "seed",
    })
    .returning({ id: acceptedAnswers.id });
  await tw.db.insert(acceptedAnswers).values({
    questionId: qMain.id,
    answerText: "extra",
    normalizedAnswer: normalizeAnswer("extra"),
    origin: "seed",
  });
  const [modAnswer] = await tw.db
    .insert(acceptedAnswers)
    .values({
      questionId: qMain.id,
      answerText: "mod answer",
      normalizedAnswer: normalizeAnswer("mod answer"),
      origin: "moderator",
    })
    .returning({ id: acceptedAnswers.id });
  await tw.db.insert(acceptedAnswers).values({
    questionId: qProt.id,
    answerText: "old protected",
    normalizedAnswer: normalizeAnswer("old protected"),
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

  await tw.db.insert(questionRevisions).values({
    questionId: qProt.id,
    type: "clue_edited",
    before: { clue: "older" },
    after: { clue: "protected clue" },
    appliedByUserId: playerId,
  });

  const [session] = await tw.db
    .insert(gameSessions)
    .values({ userId: playerId })
    .returning({ id: gameSessions.id });
  const [answer] = await tw.db
    .insert(gameAnswers)
    .values({ sessionId: session.id, questionId: qMain.id, letter: "a", outcome: "correct", submittedAnswer: "old answer" })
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

const MAIN_FILE_ROWS = [
  {
    letter: "a",
    clue: "new clue",
    accepted: ["new answer", "old answer"],
    difficulty: 3,
    style: "playful",
    source_entry_id: 2001,
  },
  {
    letter: "b",
    clue: "file requested clue",
    accepted: ["protected answer"],
    difficulty: 1,
    source_entry_id: 2002,
  },
  { letter: "c", skip: true, source_entry_id: 2003 },
  { letter: "d", clue: "dup", accepted: ["dup answer"], source_entry_id: 2004 },
  { letter: "e", clue: "missing in db", accepted: ["new question answer"], source_entry_id: 2099 },
];

const EN_FILE_ROW = {
  letter: "a",
  clue: "english clue v2",
  accepted: ["new answer", "old answer"],
  source_entry_id: 2101,
};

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

// Fake PostgreSQL wire-protocol v3 server used to prove that `current_database()`
// runs after BEGIN on the exact writing connection.
class FakePgServer {
  static readonly EARLY_NAME = "fake-name-before-begin";
  static readonly LATE_NAME = "real-name-after-begin";

  readonly connections: { statements: string[]; sawBegin: boolean }[] = [];
  private readonly server: Server;
  private readonly openSockets = new Set<Socket>();

  private constructor(server: Server) {
    this.server = server;
  }

  get url(): string {
    const { port } = this.server.address() as AddressInfo;
    return `postgres://probe:probe@127.0.0.1:${port}/probe?sslmode=disable`;
  }

  static readonly QUESTION_ROW = ["1", "a", "old clue on fake server", "1", "plain", "active", "frequency"];

  private static isQuestionLookup(query: string): boolean {
    return /^select\b/i.test(query.trim()) && /from "questions"/.test(query) && /"source_entry_id"/.test(query);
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

  async settled(): Promise<void> {
    for (let i = 0; i < 200 && this.openSockets.size > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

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
          if (pending.length < 4) break;
          const length = pending.readUInt32BE(0);
          if (pending.length < length) break;
          const body = pending.subarray(4, length);
          pending = pending.subarray(length);
          const code = body.length >= 4 ? body.readInt32BE(0) : 0;
          if (code === 80877103) {
            socket.write("N");
            continue;
          }
          startupDone = true;
          socket.write(FakePgServer.message("R", FakePgServer.int32(0)));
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
          socket.destroy();
          this.openSockets.delete(socket);
          break;
        }
        if (type === "Q") {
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
                  FakePgServer.int32(25),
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
          const offset = body.indexOf(0) + 1;
          const query = body.subarray(offset, body.indexOf(0, offset)).toString("utf8");
          connection.statements.push(query);
          lastParsed = query;
          socket.write(FakePgServer.message("1", Buffer.alloc(0)));
          continue;
        }
        if (type === "B") {
          socket.write(FakePgServer.message("2", Buffer.alloc(0)));
          continue;
        }
        if (type === "D") {
          if (FakePgServer.isQuestionLookup(lastParsed)) {
            const columns = FakePgServer.QUESTION_ROW.map((_, i) =>
              Buffer.concat([
                Buffer.from(`c${i}\0`),
                FakePgServer.int32(0),
                FakePgServer.int16(0),
                FakePgServer.int32(25),
                FakePgServer.int16(-1),
                FakePgServer.int32(-1),
                FakePgServer.int16(0),
              ]),
            );
            socket.write(FakePgServer.message("T", Buffer.concat([FakePgServer.int16(columns.length), ...columns])));
          } else {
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
  it("runs as a dry run without flags and changes nothing", async () => {
    const { status, output } = runCli([clueFile]);

    expect(status).toBe(0);
    expect(output).toContain("DRY RUN");
    expect(output).toContain(`Target : ${tw.hostLabel} / ${tw.name}`);
    expect(output).toContain("locale: tr");
    expect(output).toMatch(/clue\s+: 1\b/);
    expect(output).toMatch(/difficulty\s+: 1\b/);
    expect(output).toMatch(/style\s+: 1\b/);
    expect(output).toMatch(/accepted answers \(added\)\s*: 2\b/);
    expect(output).toMatch(/accepted answers \(changed\)\s*: 1\b/);
    expect(output).toMatch(/accepted answers \(removed\)\s*: 2\b/);
    expect(output).toContain('"old clue" -> "new clue"');
    expect(output).toContain("live moderator revision");
    expect(output).toContain("difficulty source is 'play'");
    expect(output).toContain("requires db:seed");
    expect(output).toContain("questions");
    expect(output).toContain("skip clue");
    expect(output).toContain(`--apply --confirm ${tw.name}`);
    expect(output).toContain("stop the app first");

    const [qMain] = await tw.db.select().from(questions).where(eq(questions.id, f.qMain));
    expect(qMain.clue).toBe("old clue");
    expect(qMain.difficulty).toBe(2);
    expect(
      (await tw.db.select({ id: acceptedAnswers.id }).from(acceptedAnswers).where(eq(acceptedAnswers.questionId, f.qMain))).length,
    ).toBe(3);
  });

  it("refuses --apply without --confirm", async () => {
    const { status, output } = runCli([clueFile, "--apply"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm");
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("old clue");
  });

  it("rejects --confirm without --apply", async () => {
    const { status, output } = runCli([clueFile, "--confirm", tw.name]);

    expect(status).toBe(1);
    expect(output).toContain("only meaningful with --apply");
  });

  it("requires a value for --confirm", async () => {
    const { status, output } = runCli([clueFile, "--apply", "--confirm"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm requires a value");
  });

  it("refuses --apply with wrong database name without echoing the given value", async () => {
    const wrong = "definitely-another-database";

    const { status, output } = runCli([clueFile, "--apply", "--confirm", wrong]);

    expect(status).toBe(1);
    expect(output).toContain("does not match");
    expect(output).toContain(`--confirm ${tw.name}`);
    expect(output).not.toContain(wrong);
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("old clue");
  });

  it("never echoes unknown flag values or invalid paths/locales", async () => {
    const secret = "secret-connection-string-value";

    const flag = runCli([clueFile, `--aply=${secret}`]);
    expect(flag.status).toBe(1);
    expect(flag.output).toContain("Unknown option");
    expect(flag.output).not.toContain(secret);

    const positional = runCli([`postgres://u:${secret}@127.0.0.1:5/db`]);
    expect(positional.status).toBe(1);
    expect(positional.output).toContain("Could not read path");
    expect(positional.output).not.toContain(secret);

    const locale = runCli([clueFile, `--locale=${secret}`]);
    expect(locale.status).toBe(1);
    expect(locale.output).toContain("Invalid --locale");
    expect(locale.output).not.toContain(secret);
  });

  it("prints help without connecting to the database", async () => {
    const { status, output } = runCli(["--help"], UNREACHABLE_URL);

    expect(status).toBe(0);
    expect(output).toContain("npm run -s db:sync-clues");
    expect(output).toContain("Stop the app first");
    expect(output).not.toContain("Clue sync stopped");
  });

  it("exits 1 before connecting when file cannot be read", async () => {
    const missing = join(tempDir, "missing.jsonl");
    const { status, output } = runCli([missing], UNREACHABLE_URL);

    expect(status).toBe(1);
    expect(output).toContain("Could not read path #1");
    expect(output).not.toContain("Clue sync stopped");
  });

  it("reads only .jsonl files when given a directory", async () => {
    const dir = join(tempDir, "dir");
    mkdirSync(dir);
    copyFileSync(clueFile, join(dir, "a.jsonl"));
    writeFileSync(join(dir, "notes.txt"), "not json");
    mkdirSync(join(dir, "subdir.jsonl"));

    const { status, output } = runCli([dir], tw.url);

    expect(status).toBe(0);
    expect(output).toContain("Files (1):");
    expect(output).toContain("DRY RUN");
  });

  it.each([
    ["40001", true],
    ["23505", true],
    ["40003", false],
    ["57P01", false],
    ["08006", false],
    ["ECONNRESET", false],
    [undefined, false],
  ])("commitWasRejected(%s) -> %s", (code, rejected) => {
    expect(commitWasRejected(code)).toBe(rejected);
  });

  it("checks database name before acquiring table locks", async () => {
    const holder = await holdQuestionsLock();

    try {
      const { status, output } = runCli([clueFile, "--apply", "--confirm", "wrong-name"]);

      expect(status).toBe(1);
      expect(output).toContain("does not match");
      expect(output).not.toContain("Stop the app and try again");
    } finally {
      await releaseQuestionsLock(holder);
    }
    expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("old clue");
  });

  it(
    "aborts cleanly when another connection holds a table lock",
    { timeout: 20_000 },
    async () => {
      const holder = await holdQuestionsLock();

      try {
        const { status, output, elapsedMs } = runCli([clueFile, "--apply", "--confirm", tw.name]);

        expect(elapsedMs).toBeLessThan(15_000);
        expect(status).toBe(1);
        expect(output).toContain("Stop the app and try again");
        expect(output).toContain("55P03");
      } finally {
        await releaseQuestionsLock(holder);
      }
      expect((await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain)))[0].clue).toBe("old clue");
    },
  );

  it(
    "applies changes in place preserving question IDs and reports zeroes on the second run",
    { timeout: 20_000 },
    async () => {
      const first = runCli([clueFile, "--apply", "--confirm", tw.name]);
      expect(first.status).toBe(0);
      expect(first.output).toContain("APPLIED");

      const [qMain] = await tw.db.select().from(questions).where(eq(questions.id, f.qMain));
      expect(qMain).toMatchObject({
        id: f.qMain,
        locale: "tr",
        letter: "a",
        clue: "new clue",
        difficulty: 3,
        style: "playful",
        status: "active",
        sourceEntryId: 2001,
      });

      const answers = await tw.db
        .select({ answerText: acceptedAnswers.answerText, origin: acceptedAnswers.origin, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qMain))
        .orderBy(acceptedAnswers.id);
      expect(answers).toEqual([
        { answerText: "old answer", origin: "seed", isCanonical: false },
        { answerText: "mod answer", origin: "moderator", isCanonical: false },
        { answerText: "new answer", origin: "seed", isCanonical: true },
      ]);
      const [keptRow] = await tw.db.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.mainAnswerId));
      expect(keptRow.answerText).toBe("old answer");
      expect(keptRow.isCanonical).toBe(false);

      const [qProt] = await tw.db.select().from(questions).where(eq(questions.id, f.qProt));
      expect(qProt).toMatchObject({ clue: "protected clue", difficulty: 2, difficultySource: "play" });
      const protAnswers = await tw.db
        .select({ answerText: acceptedAnswers.answerText, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qProt));
      expect(protAnswers).toEqual([{ answerText: "protected answer", isCanonical: true }]);

      const [gameAnswer] = await tw.db.select().from(gameAnswers).where(eq(gameAnswers.id, f.sessionRow.answerId));
      expect(gameAnswer.questionId).toBe(f.qMain);
      const [report] = await tw.db.select().from(questionReports).where(eq(questionReports.id, f.sessionRow.reportId));
      expect(report.questionId).toBe(f.qMain);

      expect(
        (await tw.db.select({ id: questions.id }).from(questions).where(eq(questions.sourceEntryId, 2099))).length,
      ).toBe(0);

      const second = runCli([clueFile, "--apply", "--confirm", tw.name]);
      expect(second.status).toBe(0);
      expect(second.output).toMatch(/clue\s+: 0\b/);
      expect(second.output).toMatch(/difficulty\s+: 0\b/);
      expect(second.output).toMatch(/style\s+: 0\b/);
      expect(second.output).toMatch(/accepted answers \(added\)\s*: 0\b/);
      expect(second.output).toMatch(/accepted answers \(changed\)\s*: 0\b/);
      expect(second.output).toMatch(/accepted answers \(removed\)\s*: 0\b/);
      expect(second.output).toContain("requires db:seed");
      expect(second.output).toContain("skip clue");
      expect(second.output).toContain("live moderator revision");
    },
  );

  it("syncs --locale en by source_entry_id without touching Turkish pool", { timeout: 20_000 }, async () => {
    const { status, output } = runCli([enFile, "--locale", "en", "--apply", "--confirm", tw.name]);

    expect(status).toBe(0);
    expect(output).toContain("locale: en");
    expect(output).toMatch(/clue\s+: 1\b/);
    expect(output).toMatch(/accepted answers \(added\)\s*: 1\b/);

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

    const [qMain] = await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qMain));
    expect(qMain.clue).toBe("new clue");
  });

  it("exits 1 within seconds on unreachable server without printing address or credentials", async () => {
    const { status, output, elapsedMs } = runCli([clueFile], UNREACHABLE_URL);

    expect(status).toBe(1);
    expect(elapsedMs).toBeLessThan(10_000);
    expect(output).toContain("Could not connect to server");
    expect(output).not.toContain("rolla:rolla");
    expect(output).not.toContain("127.0.0.1:1");
  });

  it("does not hang on a server that accepts TCP and stays silent", { timeout: 30_000 }, async () => {
    const silent = createTcpServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as AddressInfo;

    try {
      const { status, output } = runCli([clueFile], `postgres://rolla:secret-pw@127.0.0.1:${port}/x`);

      expect(status).toBe(1);
      expect(output).toContain("Clue sync stopped");
      expect(output).not.toContain("secret-pw");
    } finally {
      silent.close();
    }
  });

  it("does not print raw errors on malformed DATABASE_URL", async () => {
    const { status, output } = runCli([clueFile], "postgres://rolla:secret-pw@[broken/x");

    expect(status).toBe(1);
    expect(output).toContain("Clue sync stopped");
    expect(output).not.toContain("secret-pw");
  });
});

describe("database name check runs after BEGIN on the writing connection", () => {
  it("db:reset-pilot runs begin, then current_database(), on a single connection", { timeout: 30_000 }, async () => {
    const fake = await FakePgServer.start();

    try {
      const result = await runCliAsync("db/reset-pilot-cli.ts", [], fake.url);
      await fake.settled();

      expect(result.status).toBe(0);
      expect(result.output).toContain("DRY RUN");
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

  it("db:sync-clues runs begin, then current_database(), on a single connection", { timeout: 30_000 }, async () => {
    const fake = await FakePgServer.start();

    try {
      const result = await runCliAsync("db/sync-clues-cli.ts", [clueFile], fake.url);
      await fake.settled();

      expect(result.status).toBe(0);
      expect(result.output).toContain("DRY RUN");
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

  it.each([
    ["db:reset-pilot", "db/reset-pilot-cli.ts", []],
    ["db:sync-clues", "db/sync-clues-cli.ts", ["file"]],
  ])("%s --apply checks database name after BEGIN and aborts immediately on mismatch", { timeout: 30_000 }, async (_name, cli, files) => {
    const fake = await FakePgServer.start();

    try {
      const args = [...files.map(() => clueFile), "--apply", "--confirm", FakePgServer.EARLY_NAME];
      const result = await runCliAsync(cli, args, fake.url);
      await fake.settled();

      expect(result.status).toBe(1);
      expect(result.output).toContain(`Expected: --confirm ${FakePgServer.LATE_NAME}`);
      expect(fake.connections).toHaveLength(1);
      const statements = fake.connections[0].statements.map((statement) => statement.trim().toLowerCase());
      expect(statements).toEqual(["begin", expect.stringContaining("current_database"), "rollback"]);
    } finally {
      await fake.stop();
    }
  });

  it.each([
    ["db:reset-pilot", "db/reset-pilot-cli.ts", [], "delete from"],
    ["db:sync-clues", "db/sync-clues-cli.ts", ["file"], 'update "questions" set "clue"'],
  ])("%s --apply executes check, work, and COMMIT in order on one connection", { timeout: 30_000 }, async (_name, cli, files, work) => {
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

describe("documented invocation: npm run -s", () => {
  function runNpm(script: string, arg: string, silent: boolean) {
    const started = Date.now();
    const result = spawnSync("npm", ["run", ...(silent ? ["-s"] : []), script, "--", arg], {
      encoding: "utf8",
      timeout: 120_000,
      shell: process.platform === "win32",
      env: { ...process.env, DATABASE_URL: UNREACHABLE_URL },
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}`, elapsedMs: Date.now() - started };
  }

  it("db:reset-pilot never echoes secret-looking unknown flag", () => {
    const secret = "secret-pw-npm-reset-pilot";
    const { status, output } = runNpm("db:reset-pilot", `--aply=${secret}`, true);

    expect(status).toBe(1);
    expect(output).toContain("Unknown option");
    expect(output).not.toContain(secret);
  });

  it("db:sync-clues never echoes secret-looking unknown flag", () => {
    const secret = "secret-pw-npm-sync-clues";
    const { status, output } = runNpm("db:sync-clues", `--aply=${secret}`, true);

    expect(status).toBe(1);
    expect(output).toContain("Unknown option");
    expect(output).not.toContain(secret);
  });

  it("db:sync-clues never echoes secret-looking positional path", () => {
    const secret = "secret-pw-npm-path";
    const { status, output } = runNpm("db:sync-clues", secret, true);

    expect(status).toBe(1);
    expect(output).toContain("Could not read path");
    expect(output).not.toContain(secret);
  });

  it("without -s npm would echo the flag argument", () => {
    const secret = "secret-pw-npm-echo";
    const { output } = runNpm("db:sync-clues", `--aply=${secret}`, false);

    expect(output).toContain(secret);
  });
});
