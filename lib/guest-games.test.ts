// Touches the database: the guard must come before the first import that does.
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { gameSessions } from "../db/schema";
import { cleanupFixtures, createQuestion, trackSession, warmPool } from "../tests/support/db-fixtures";
import { createGameSession, ownsSession } from "./create-game";
import { db } from "./db";
import { finishGame } from "./finish-game";
import { recordAnswer } from "./record-answer";

beforeAll(warmPool);
afterEach(cleanupFixtures);

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

describe("ownsSession", () => {
  it.each([
    ["user owns own game", { userId: "u1", guestKeyHash: null }, { userId: "u1", guestKeyHash: null }, true],
    ["user vs other user", { userId: "u1", guestKeyHash: null }, { userId: "u2", guestKeyHash: null }, false],
    ["guest owns own game", { userId: null, guestKeyHash: HASH_A }, { userId: null, guestKeyHash: HASH_A }, true],
    ["guest vs other guest", { userId: null, guestKeyHash: HASH_A }, { userId: null, guestKeyHash: HASH_B }, false],
    ["guest vs a user's game with the same hash", { userId: null, guestKeyHash: HASH_A }, { userId: "u1", guestKeyHash: HASH_A }, false],
    ["nobody", { userId: null, guestKeyHash: null }, { userId: null, guestKeyHash: null }, false],
  ])("%s", (_name, owner, session, expected) => {
    expect(ownsSession(owner, session)).toBe(expected);
  });
});

async function startGuestGame(hash: string) {
  const questionId = await createQuestion("z");
  const { sessionId } = await createGameSession(null, [{ id: questionId, letter: "z" }], "tr", hash);
  trackSession(sessionId);
  return { sessionId, questionId };
}

describe("guest games", () => {
  it("are stored without a user and with the key hash", async () => {
    const { sessionId } = await startGuestGame(HASH_A);
    const [row] = await db
      .select({ userId: gameSessions.userId, guestKeyHash: gameSessions.guestKeyHash })
      .from(gameSessions)
      .where(eq(gameSessions.id, sessionId));
    expect(row).toEqual({ userId: null, guestKeyHash: HASH_A });
  });

  it("accept answers only from the same guest", async () => {
    const { sessionId, questionId } = await startGuestGame(HASH_A);
    const other = await recordAnswer({
      userId: null, guestKeyHash: HASH_B, sessionId, questionId, answer: "x", explicitPass: false,
    });
    expect(other).toEqual({ status: "forbidden" });
    const own = await recordAnswer({
      userId: null, guestKeyHash: HASH_A, sessionId, questionId, answer: "x", explicitPass: false,
    });
    expect(own.status).toBe("ok");
  });

  it("hand the answer key only to the same guest", async () => {
    const { sessionId } = await startGuestGame(HASH_A);
    expect(await finishGame({ userId: null, guestKeyHash: HASH_B, sessionId })).toEqual({ status: "forbidden" });
    const own = await finishGame({ userId: null, guestKeyHash: HASH_A, sessionId });
    expect(own.status).toBe("ok");
    if (own.status === "ok") expect(own.result.answerKey).toHaveLength(1);
  });
});
