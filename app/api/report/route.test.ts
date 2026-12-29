// Imports the route handler, which reaches the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth", () => ({ auth: vi.fn() }));

import { auth } from "../../../auth";
import { gameAnswers, questionReports, reportType, users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { rejectReport } from "../../../lib/resolve-report";
import { holdRowGate } from "../../../tests/support/lock-gate";
import { NOTE_MAX_LENGTH } from "../../../lib/report-note";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  warmPool,
  WRONG,
} from "../../../tests/support/db-fixtures";
import { POST } from "./route";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeAll(warmPool);
beforeEach(() => authMock.mockReset());
afterEach(cleanupFixtures);

/**
 * A player who typed a wrong answer to a question, signed in — the outcome an
 * alt-answer appeal defends, and a fine state for every other report type.
 */
async function playedQuestion() {
  const userId = await createUser();
  const questionId = await createQuestion("z");
  const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
  await db
    .update(gameAnswers)
    .set({ outcome: "wrong", submittedAnswer: WRONG })
    .where(eq(gameAnswers.sessionId, sessionId));
  authMock.mockResolvedValue({ user: { id: userId, role: "user" } });
  return { userId, questionId, sessionId };
}

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

async function reportsFor(questionId: number) {
  return db.select().from(questionReports).where(eq(questionReports.questionId, questionId));
}

describe("POST /api/report — the note", () => {
  it("stores a note on a report of a type that used to drop it", async () => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({
      sessionId,
      questionId,
      type: "alt_answer_valid",
      note: "the clue also fits this word",
    });

    expect(response.status).toBe(200);
    const [report] = await reportsFor(questionId);
    expect(report.type).toBe("alt_answer_valid");
    expect(report.note).toBe("the clue also fits this word");
  });

  it("still stores a note on the types that always took one", async () => {
    const { questionId, sessionId } = await playedQuestion();

    await post({ sessionId, questionId, type: "bad_clue", note: "unclear" });

    expect((await reportsFor(questionId))[0].note).toBe("unclear");
  });

  it("rejects a note over the limit with 400 and stores nothing", async () => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({
      sessionId,
      questionId,
      type: "wrong_answer",
      note: "a".repeat(NOTE_MAX_LENGTH + 1),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "note too long" });
    expect(await reportsFor(questionId)).toEqual([]);
  });
});

const TYPES = ["alt_answer_valid", "wrong_answer", "bad_clue", "inappropriate"] as const;

describe("POST /api/report — every type takes an optional note", () => {
  it("has a case for every report type in the schema", () => {
    expect([...TYPES].sort()).toEqual([...reportType.enumValues].sort());
  });

  it.each(TYPES)("%s: accepts a report with a note and stores it", async (type) => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({ sessionId, questionId, type, note: "here is why" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, alreadyReported: false });
    expect((await reportsFor(questionId))[0]).toMatchObject({ type, note: "here is why" });
  });

  it.each(TYPES)("%s: accepts a report with no note at all", async (type) => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({ sessionId, questionId, type });

    expect(response.status).toBe(200);
    expect((await reportsFor(questionId))[0]).toMatchObject({ type, note: null });
  });

  it.each(TYPES)("%s: stores an empty or whitespace-only note as no note", async (type) => {
    for (const note of ["", "   ", "\n\t "]) {
      const { questionId, sessionId } = await playedQuestion();

      const response = await post({ sessionId, questionId, type, note });

      expect(response.status, JSON.stringify(note)).toBe(200);
      expect((await reportsFor(questionId))[0].note, JSON.stringify(note)).toBeNull();
    }
  });

  it.each(TYPES)("%s: accepts a null note", async (type) => {
    const { questionId, sessionId } = await playedQuestion();

    expect((await post({ sessionId, questionId, type, note: null })).status).toBe(200);
    expect((await reportsFor(questionId))[0].note).toBeNull();
  });

  it.each(TYPES)("%s: trims the note it stores", async (type) => {
    const { questionId, sessionId } = await playedQuestion();

    await post({ sessionId, questionId, type, note: "  spaced out \n" });

    expect((await reportsFor(questionId))[0].note).toBe("spaced out");
  });
});

describe("POST /api/report — the length limit", () => {
  it.each(TYPES)("%s: accepts a note of exactly the limit, whole", async (type) => {
    const { questionId, sessionId } = await playedQuestion();
    const note = "n".repeat(NOTE_MAX_LENGTH);

    const response = await post({ sessionId, questionId, type, note });

    expect(response.status).toBe(200);
    expect((await reportsFor(questionId))[0].note).toBe(note);
  });

  it.each(TYPES)("%s: rejects a note one character over the limit, and stores nothing", async (type) => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({ sessionId, questionId, type, note: "n".repeat(NOTE_MAX_LENGTH + 1) });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "note too long" });
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("rejects a far too long note instead of cutting it down to the limit", async () => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({
      sessionId,
      questionId,
      type: "bad_clue",
      note: "n".repeat(NOTE_MAX_LENGTH * 20),
    });

    expect(response.status).toBe(400);
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("counts characters the way the database does: 500 emoji are accepted and stored whole", async () => {
    const { questionId, sessionId } = await playedQuestion();
    const note = "😀".repeat(NOTE_MAX_LENGTH);
    expect(note.length).toBe(NOTE_MAX_LENGTH * 2);

    const response = await post({ sessionId, questionId, type: "wrong_answer", note });

    expect(response.status).toBe(200);
    expect((await reportsFor(questionId))[0].note).toBe(note);
  });

  it("rejects 501 emoji", async () => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({
      sessionId,
      questionId,
      type: "wrong_answer",
      note: "😀".repeat(NOTE_MAX_LENGTH + 1),
    });

    expect(response.status).toBe(400);
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("measures the limit after trimming", async () => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({
      sessionId,
      questionId,
      type: "inappropriate",
      note: `   ${"n".repeat(NOTE_MAX_LENGTH)}   `,
    });

    expect(response.status).toBe(200);
    expect((await reportsFor(questionId))[0].note).toBe("n".repeat(NOTE_MAX_LENGTH));
  });
});

describe("POST /api/report — a note that is not text", () => {
  it.each([5, true, {}, ["a"]])("answers 400, not a server error, for %j", async (note) => {
    const { questionId, sessionId } = await playedQuestion();

    const response = await post({ sessionId, questionId, type: "bad_clue", note });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "note must be a string" });
    expect(await reportsFor(questionId)).toEqual([]);
  });
});

describe("POST /api/report — an alt-answer appeal needs a wrong answer", () => {
  it("rejects an appeal on a letter the player never answered with 400 and stores nothing", async () => {
    const userId = await createUser();
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    authMock.mockResolvedValue({ user: { id: userId, role: "user" } });

    const response = await post({
      sessionId,
      questionId,
      type: "alt_answer_valid",
      note: "never typed one",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "alt_answer_valid requires a wrong answer you typed",
    });
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("still accepts the other report types on an unanswered letter", async () => {
    const userId = await createUser();
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    authMock.mockResolvedValue({ user: { id: userId, role: "user" } });

    const response = await post({ sessionId, questionId, type: "bad_clue" });

    expect(response.status).toBe(200);
    expect(await reportsFor(questionId)).toHaveLength(1);
  });
});

describe("POST /api/report — the rest of the endpoint is unchanged", () => {
  it("keeps the first report when the same player reports the same type again, note and all", async () => {
    const { questionId, sessionId } = await playedQuestion();

    await post({ sessionId, questionId, type: "wrong_answer", note: "first note" });
    const again = await post({ sessionId, questionId, type: "wrong_answer", note: "second note" });

    expect(await again.json()).toEqual({ ok: true, alreadyReported: true });
    const reports = await reportsFor(questionId);
    expect(reports).toHaveLength(1);
    expect(reports[0].note).toBe("first note");
  });

  it("still answers 401 to a visitor who is not signed in", async () => {
    authMock.mockResolvedValue(null);

    expect((await post({ sessionId: 1, questionId: 1, type: "bad_clue", note: "x" })).status).toBe(401);
  });

  it("still answers 403 for a question the player did not play", async () => {
    const { sessionId } = await playedQuestion();
    const other = await createQuestion("y");

    const response = await post({ sessionId, questionId: other, type: "bad_clue", note: "x" });

    expect(response.status).toBe(403);
    expect(await reportsFor(other)).toEqual([]);
  });

  it("still answers 400 to an unknown report type", async () => {
    const { questionId, sessionId } = await playedQuestion();

    expect((await post({ sessionId, questionId, type: "nonsense", note: "x" })).status).toBe(400);
  });

  it("keeps the answer the player typed with the report, apart from the note", async () => {
    const userId = await createUser();
    const questionId = await createQuestion("z");
    const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
    await db
      .update(gameAnswers)
      .set({ outcome: "wrong", submittedAnswer: "Zeytinyağı" })
      .where(eq(gameAnswers.sessionId, sessionId));
    authMock.mockResolvedValue({ user: { id: userId, role: "user" } });

    await post({ sessionId, questionId, type: "alt_answer_valid", note: "it is the same thing" });

    expect((await reportsFor(questionId))[0]).toMatchObject({
      userTypedAnswer: "Zeytinyağı",
      note: "it is the same thing",
    });
  });

  it("refuses a member whose contributions were revoked with 403 and writes nothing", async () => {
    const { userId, questionId, sessionId } = await playedQuestion();
    await db
      .update(users)
      .set({ contributionsRevokedAt: new Date() })
      .where(eq(users.id, userId));

    const response = await post({
      sessionId,
      questionId,
      type: "bad_clue",
      note: "revoked member attempt",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Revoked members cannot submit reports",
    });
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("refuses a report that was already past the check while the member was being revoked, and writes nothing", async () => {
    const { userId, questionId, sessionId } = await playedQuestion();

    // The revocation: holds the member's row and stamps it. The request below
    // read an active member before this commit, so only the locked recheck inside
    // the insert transaction can still refuse it.
    const revocation = holdRowGate(
      (tx) => tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update"),
      1,
      async (tx) => {
        await tx.update(users).set({ contributionsRevokedAt: new Date() }).where(eq(users.id, userId));
      },
    );
    await revocation.held;

    const response = post({ sessionId, questionId, type: "bad_clue", note: "in flight" });
    await revocation.release;

    expect((await response).status).toBe(403);
    expect(await reportsFor(questionId)).toEqual([]);
  });

  it("answers alreadyReported to a duplicate submission that overlaps the rejection of the first report, without deadlock and crediting once", async () => {
    const { userId, questionId, sessionId } = await playedQuestion();
    const moderatorId = await createUser();
    const [first] = await db
      .insert(questionReports)
      .values({ questionId, userId, sessionId, type: "bad_clue", weightAtReport: 0.5 })
      .returning({ id: questionReports.id });

    // The gate holds the member's row FOR SHARE, so the moderator, after claiming
    // the report, waits to update the member's counters. The duplicate then
    // arrives while the report is held by the moderator: its insert waits for
    // that claim. With FOR SHARE taken by the route the two would wait for each
    // other; FOR KEY SHARE leaves the counter update free.
    let rejection: ReturnType<typeof rejectReport> | null = null;
    let duplicate: ReturnType<typeof post> | null = null;
    const gate: ReturnType<typeof holdRowGate> = holdRowGate(
      async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("share");
      },
      1,
      async () => {
        await gate.waiters(2);
      },
    );
    await gate.held;
    rejection = rejectReport({ reportId: first.id, moderatorId });
    await gate.waiters(1);
    duplicate = post({ sessionId, questionId, type: "bad_clue" });
    await gate.release;

    const [response, rejected] = await Promise.all([duplicate, rejection]);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, alreadyReported: true });
    expect(rejected.status).toBe("resolved");
    const [member] = await db.select().from(users).where(eq(users.id, userId));
    expect(member.reportsResolved).toBe(1);
    expect(await reportsFor(questionId)).toHaveLength(1);
  });
});
