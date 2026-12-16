// Touches the database: refuses to run unless DATABASE_URL targets localhost.
// Must be imported before any DB-touching module (see tests/db-test-guard.test.ts).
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

let tw: ThrowawayDb;
let f: CliScenario;

beforeAll(async () => {
  tw = await createThrowawayDatabase("cli");
  f = await plantCliScenario();
});

afterAll(async () => {
  await tw.drop();
});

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
    .values({ letter: "z", clue: "test clue", status: "draft" })
    .returning({ id: questions.id });
  const [quarantinedQ] = await tw.db
    .insert(questions)
    .values({ letter: "y", clue: "test clue", status: "quarantined" })
    .returning({ id: questions.id });
  const [retiredQ] = await tw.db
    .insert(questions)
    .values({ letter: "v", clue: "test clue", status: "retired" })
    .returning({ id: questions.id });

  await tw.db.insert(acceptedAnswers).values({
    questionId: draftQ.id,
    answerText: "zeytin",
    normalizedAnswer: normalizeAnswer("zeytin"),
    isCanonical: true,
  });
  await tw.db.insert(acceptedAnswers).values({
    questionId: draftQ.id,
    answerText: "mod answer",
    normalizedAnswer: normalizeAnswer("mod answer"),
    origin: "moderator",
  });

  await tw.db.insert(questionRevisions).values([
    { questionId: draftQ.id, type: "clue_edited", before: { clue: "old clue" }, after: { clue: "test clue" }, appliedByUserId: playerId },
    { questionId: quarantinedQ.id, type: "status_changed", before: { status: "active" }, after: { status: "quarantined" }, appliedByUserId: playerId },
    { questionId: retiredQ.id, type: "clue_edited", before: { clue: "old" }, after: { clue: "new" }, revertedAt: new Date("2030-06-02T00:00:00Z"), revertedByUserId: playerId },
  ]);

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
  it("runs as a dry run when invoked without flags and deletes nothing", async () => {
    const { status, output } = runCli([]);

    expect(status).toBe(0);
    expect(output).toContain("DRY RUN");
    expect(output).toContain(`Target : ${tw.hostLabel} / ${tw.name}`);
    expect(output).toMatch(/question_reviews\s*: 1\b/);
    expect(output).toMatch(/question_reports\s*: 1\b/);
    expect(output).toMatch(/question_revisions\s*: 3\b/);
    expect(output).toMatch(/game_sessions\s*: 1\b/);
    expect(output).toMatch(/users\s*: 1\b/);
    expect(output).toMatch(/questions\s*: 1\b/);
    expect(output).toContain(`--apply --confirm ${tw.name}`);
    expect(output).toContain("stop the app first");

    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("refuses --apply without --confirm", async () => {
    const { status, output } = runCli(["--apply"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm");
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("refuses --apply with wrong database name without echoing the given value", async () => {
    const wrong = "definitely-another-database";

    const { status, output } = runCli(["--apply", "--confirm", wrong]);

    expect(status).toBe(1);
    expect(output).toContain("does not match");
    expect(output).toContain(`--confirm ${tw.name}`);
    expect(output).not.toContain(wrong);
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it("checks database name before acquiring table locks", async () => {
    const holder = await holdUsersLock();

    try {
      const { status, output } = runCli(["--apply", "--confirm", "wrong-name"]);

      expect(status).toBe(1);
      expect(output).toContain("does not match");
      expect(output).not.toContain("Stop the app and try again");
    } finally {
      await releaseUsersLock(holder);
    }
    expect(await reportStillThere(f.reportId)).toBe(true);
  });

  it(
    "aborts cleanly when another connection holds a table lock",
    { timeout: 20_000 },
    async () => {
      const holder = await holdUsersLock();

      try {
        const { status, output, elapsedMs } = runCli(["--apply", "--confirm", tw.name]);

        expect(elapsedMs).toBeLessThan(15_000);
        expect(status).toBe(1);
        expect(output).toContain("Stop the app and try again");
        expect(output).toContain("55P03");
        expect(await reportStillThere(f.reportId)).toBe(true);
      } finally {
        await releaseUsersLock(holder);
      }
    },
  );

  it(
    "applies reset with --apply --confirm and reports zeroes on the second run",
    { timeout: 20_000 },
    async () => {
      const first = runCli(["--apply", "--confirm", tw.name]);
      expect(first.status).toBe(0);
      expect(first.output).toContain("APPLIED");
      expect(first.output).toMatch(/question_reports\s*: 1\b/);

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

      const answers = await tw.db
        .select({ origin: acceptedAnswers.origin })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.draftQ));
      expect(answers).toEqual([{ origin: "seed" }]);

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

      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.quarantinedQ)))[0].status).toBe("active");
      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.retiredQ)))[0].status).toBe("retired");
      expect((await tw.db.select({ status: questions.status }).from(questions).where(eq(questions.id, f.draftQ)))[0].status).toBe("draft");

      const second = runCli(["--apply", "--confirm", tw.name]);
      expect(second.status).toBe(0);
      expect(second.output).toContain("APPLIED");
      expect(second.output).toMatch(/question_reports\s*: 0\b/);
      expect(second.output).toMatch(/game_sessions\s*: 0\b/);
      expect(second.output).toMatch(/users\s*: 0\b/);
      expect(second.output).toMatch(/questions\s*: 0\b/);
      expect(second.output).toMatch(/retired \(1\)/);
      expect(second.output).toMatch(/draft \(1\)/);
    },
  );

  it("exits 1 within seconds on unreachable server without printing address or credentials", async () => {
    const unreachable = "postgres://rolla:rolla@127.0.0.1:1/rolla_probe";

    const { status, output, elapsedMs } = runCli([], unreachable);

    expect(status).toBe(1);
    expect(elapsedMs).toBeLessThan(10_000);
    expect(output).toContain("Could not connect to server");
    expect(output).not.toContain("rolla:rolla");
    expect(output).not.toContain("127.0.0.1:1");
  });

  it("does not hang on a server that accepts TCP and stays silent", { timeout: 30_000 }, async () => {
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as AddressInfo;

    try {
      const { status, output } = runCli([], `postgres://rolla:secret-pw@127.0.0.1:${port}/x`);

      expect(status).toBe(1);
      expect(output).toContain("Pilot reset stopped");
      expect(output).not.toContain("secret-pw");
    } finally {
      silent.close();
    }
  });

  it("does not print raw errors on malformed DATABASE_URL", () => {
    const { status, output } = runCli([], "postgres://rolla:secret-pw@[broken/x");

    expect(status).toBe(1);
    expect(output).toContain("Pilot reset stopped");
    expect(output).not.toContain("secret-pw");
  });

  it("prints help without connecting to the database", () => {
    const { status, output } = runCli(["--help"], "postgres://127.0.0.1:1/x");

    expect(status).toBe(0);
    expect(output).toContain("Stop the app FIRST");
  });

  it("never echoes unknown flag values or extra positional arguments", async () => {
    const secret = "secret-connection-string-value";

    const flag = runCli([`--aply=${secret}`]);
    expect(flag.status).toBe(1);
    expect(flag.output).toContain("Unknown option");
    expect(flag.output).not.toContain(secret);

    const positional = runCli([`postgres://u:${secret}@127.0.0.1/db`]);
    expect(positional.status).toBe(1);
    expect(positional.output).not.toContain(secret);
  });

  it("rejects --confirm without --apply", async () => {
    const { status, output } = runCli(["--confirm", tw.name]);

    expect(status).toBe(1);
    expect(output).toContain("only meaningful with --apply");
  });

  it("requires a value for --confirm", async () => {
    const { status, output } = runCli(["--apply", "--confirm"]);

    expect(status).toBe(1);
    expect(output).toContain("--confirm requires a value");
  });
});
