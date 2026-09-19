// Imports the route handler, which reaches the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth", () => ({ auth: vi.fn() }));

import { auth } from "../../../auth";
import { questionReports } from "../../../db/schema";
import { db } from "../../../lib/db";
import { NOTE_MAX_LENGTH } from "../../../lib/report-note";
import {
  cleanupFixtures,
  createQuestion,
  createSession,
  createUser,
  warmPool,
} from "../../../tests/support/db-fixtures";
import { POST } from "./route";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

beforeAll(warmPool);
beforeEach(() => authMock.mockReset());
afterEach(cleanupFixtures);

/** A player who has played a question, signed in. */
async function playedQuestion() {
  const userId = await createUser();
  const questionId = await createQuestion("z");
  const sessionId = await createSession(userId, [{ questionId, letter: "z" }]);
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
