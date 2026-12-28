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

/** Active question: the review queue only inspects active questions. */
async function activeQuestion(letter = "z") {
  return createQuestion(letter, { status: "active" });
}

/** Finished game: session with ended_at set. */
async function finishedSession(userId: string, questionId: number, letter = "z") {
  const sessionId = await createSession(userId, [{ questionId, letter }]);
  await db.update(gameSessions).set({ endedAt: new Date() }).where(eq(gameSessions.id, sessionId));
  return sessionId;
}

type ReviewOverrides = { revertedAt?: Date; createdAt?: Date; revoked?: boolean };

/** Direct review fixture matching what recordReview inserts. */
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

describe("pickReviewQuestion — gate: own finished game, active, not yet judged", () => {
  it("returns an active question from the member's finished game with its canonical answer", async () => {
    const userId = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(userId, questionId);

    await expect(pickReviewQuestion(userId)).resolves.toEqual({
      questionId,
      locale: "tr",
      letter: "z",
      clue: "test ipucu",
      answer: "zeytin",
    });
  });

  it("carries the pool language of an English question", async () => {
    const userId = await createUser();
    const questionId = await createQuestion("j", { status: "active", locale: "en" });
    await finishedSession(userId, questionId);

    await expect(pickReviewQuestion(userId)).resolves.toMatchObject({ locale: "en" });
  });

  it("returns null when no reviewable questions remain", async () => {
    const userId = await createUser();

    await expect(pickReviewQuestion(userId)).resolves.toBeNull();
  });

  it("skips questions already judged (even if the review was reverted)", async () => {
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

  it("excludes unfinished games, other users' games, and inactive questions", async () => {
    const member = await createUser();
    const unfinished = await activeQuestion("z");
    await createSession(member, [{ questionId: unfinished, letter: "z" }]);

    const stranger = await createUser();
    const strangersQuestion = await activeQuestion("y");
    await finishedSession(stranger, strangersQuestion, "y");

    const inactive = await createQuestion("v"); // draft
    await finishedSession(member, inactive, "v");

    await expect(pickReviewQuestion(member)).resolves.toBeNull();
  });

  it("orders by fewest live verdicts first", async () => {
    const member = await createUser();
    const fresh = await activeQuestion("z");
    const onceJudged = await activeQuestion("s");
    const twiceJudged = await activeQuestion("v");
    for (const questionId of [fresh, onceJudged, twiceJudged]) {
      await finishedSession(member, questionId);
    }
    const voter = await createUser();
    await createReview(onceJudged, voter, "broken");
    await createReview(twiceJudged, voter, "broken");
    await createReview(twiceJudged, await createUser(), "unsure");

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: fresh });

    await recordReview({ userId: member, questionId: fresh, verdict: "sound" });
    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: onceJudged });
  });

  it("breaks live verdict ties by Turkish alphabet order rather than id", async () => {
    const member = await createUser();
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

  it("picks the canonical answer by isCanonical rather than id order", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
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

  it("excludes reverted reviews and revoked members from live verdict counts", async () => {
    const member = await createUser();
    const lessLive = await activeQuestion("z");
    const moreLive = await activeQuestion("y");
    for (const questionId of [lessLive, moreLive]) await finishedSession(member, questionId);

    await createReview(lessLive, await createUser(), "broken");
    await createReview(lessLive, await createUser(), "broken", { revertedAt: new Date() });
    await createReview(lessLive, await createUser(), "broken", { revoked: true });
    await createReview(moreLive, await createUser(), "broken");
    await createReview(moreLive, await createUser(), "broken");

    await expect(pickReviewQuestion(member)).resolves.toMatchObject({ questionId: lessLive });
  });
});

describe("countJudgedToday", () => {
  it("counts today's verdicts for the member only, excluding older days and other users", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);
    await createReview(questionId, member, "sound");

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

  it("returns 0 for a member with no verdicts", async () => {
    await expect(countJudgedToday(await createUser())).resolves.toBe(0);
  });
});

describe("canReviewQuestion — POST gate matches GET", () => {
  it("returns true for an active question from the member's finished game", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(true);
  });

  it("returns false for an unplayed question", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(await createUser(), questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("returns false for a question in an unfinished game", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await createSession(member, [{ questionId, letter: "z" }]);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("returns false for a question in someone else's finished game", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(await createUser(), questionId);

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });

  it("returns false when the question is no longer active", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await finishedSession(member, questionId);
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, questionId));

    await expect(canReviewQuestion(member, questionId)).resolves.toBe(false);
  });
});

describe("recordReview — review rows", () => {
  it("writes a verdict", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");

    await expect(recordReview({ userId: member, questionId, verdict: "broken" })).resolves.toEqual({
      status: "recorded",
    });
    await expect(reviewsOf(questionId)).resolves.toMatchObject([{ userId: member, verdict: "broken" }]);
  });

  it("is a no-op when submitting the same verdict twice", async () => {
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

  it("does not re-run consensus on identical repeat verdict after question was restored", async () => {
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

  it("writes nothing for an inactive question: question_not_active", async () => {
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

  it("writes nothing for a revoked member: member_revoked", async () => {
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

  it("updates the existing row on verdict change without creating a duplicate", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");
    await recordReview({ userId: member, questionId, verdict: "broken" });

    await recordReview({ userId: member, questionId, verdict: "sound" });

    const rows = await reviewsOf(questionId);
    expect(rows).toHaveLength(1);
    expect(rows[0].verdict).toBe("sound");
  });

  it("returns question_gone when the question does not exist", async () => {
    const member = await createUser();

    await expect(
      recordReview({ userId: member, questionId: 2_147_483_647, verdict: "sound" }),
    ).resolves.toEqual({ status: "question_gone" });
  });
});

/** Round thresholds for unit-style boundary checks independent of production values. */
const T = { minBrokenVerdicts: 3, brokenOverSound: 2 } as const;

async function verdictsFrom(questionId: number, verdict: Verdict, n: number) {
  for (let i = 0; i < n; i++) {
    await recordReview({ userId: await createUser(), questionId, verdict, consensus: T });
  }
}

describe("recordReview — consensus", () => {
  it("with shared thresholds: 3 live broken verdicts quarantine the question with one revision", async () => {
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

  it("does not quarantine one below threshold", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", T.minBrokenVerdicts - 1);

    await expect(statusOf(questionId)).resolves.toBe("active");
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
  });

  it("sound verdicts defend: 3 broken vs 2 sound stays active; 4 broken vs 2 sound quarantines", async () => {
    const defended = await activeQuestion("z");
    await verdictsFrom(defended, "sound", 2);
    await verdictsFrom(defended, "broken", T.minBrokenVerdicts);
    await expect(statusOf(defended)).resolves.toBe("active");

    const outnumbered = await activeQuestion("y");
    await verdictsFrom(outnumbered, "sound", 2);
    await verdictsFrom(outnumbered, "broken", T.minBrokenVerdicts + 1);
    await expect(statusOf(outnumbered)).resolves.toBe("quarantined");
  });

  it("with production thresholds: 4 broken vs 2 sound quarantines, 3 vs 2 does not", async () => {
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

  it("unsure counts on neither side", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", T.minBrokenVerdicts - 1);
    await verdictsFrom(questionId, "unsure", 10);

    await expect(statusOf(questionId)).resolves.toBe("active");

    await verdictsFrom(questionId, "broken", 1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
  });

  it("excludes reverted reviews from live consensus count", async () => {
    const questionId = await activeQuestion("z");
    await createReview(questionId, await createUser(), "broken", { revertedAt: new Date() });
    await createReview(questionId, await createUser(), "broken");
    await createReview(questionId, await createUser(), "broken");

    await verdictsFrom(questionId, "sound", 1);
    await expect(statusOf(questionId)).resolves.toBe("active");

    await verdictsFrom(questionId, "broken", 1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
  });

  it("excludes reviews from revoked members in live consensus count", async () => {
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
 * External row-lock gate for concurrency tests. Collects waiting callers in
 * the lock queue, mutates state inside `whileHeld` while they wait, and
 * releases them together.
 */
type GateTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type HeldGate = {
  held: Promise<void>;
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
      if (!gathered) throw new Error(`${expectedWaiters} waiters did not gather in lock queue`);

      await whileHeld(tx);
    })
    .then(() => {});

  return { held, release };
}

/** Holds the question row: blocks recordReview on its FIRST lock. */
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

/** Holds the member row: blocks recordReview on its SECOND lock (FOR SHARE). */
function holdMemberRow(userId: string, whileHeld: (tx: GateTx) => Promise<void>): HeldGate {
  return holdRowGate(
    (tx) => tx.select({ one: sql`1` }).from(users).where(eq(users.id, userId)).for("update"),
    1,
    whileHeld,
  );
}

describe("recordReview — verdicts queued behind row locks", () => {
  it("two concurrent verdicts hitting threshold produce one revision", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", 2);
    const first = await createUser();
    const second = await createUser();

    const gate = holdQuestionRow(questionId, 2);
    await gate.held;
    const a = recordReview({ userId: first, questionId, verdict: "broken", consensus: T });
    const b = recordReview({ userId: second, questionId, verdict: "broken", consensus: T });
    await gate.release;

    const results = await Promise.all([a, b]);

    expect(results.filter((r) => r.status === "quarantined")).toHaveLength(1);
    expect(results.filter((r) => r.status === "question_not_active")).toHaveLength(1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
    await expect(revisionsOf(questionId)).resolves.toHaveLength(1);
    await expect(reviewsOf(questionId)).resolves.toHaveLength(3);
  });

  it("verdict change racing with another verdict produces one quarantine and one revision", async () => {
    const questionId = await activeQuestion("z");
    await verdictsFrom(questionId, "broken", 2);
    const changer = await createUser();
    await createReview(questionId, changer, "sound");
    const voter = await createUser();

    const gate = holdQuestionRow(questionId, 2);
    await gate.held;
    const a = recordReview({ userId: changer, questionId, verdict: "broken", consensus: T });
    const b = recordReview({ userId: voter, questionId, verdict: "broken", consensus: T });
    await gate.release;

    const results = await Promise.all([a, b]);

    expect(results.filter((r) => r.status === "quarantined")).toHaveLength(1);
    expect(results.filter((r) => r.status === "question_not_active")).toHaveLength(1);
    await expect(statusOf(questionId)).resolves.toBe("quarantined");
    await expect(revisionsOf(questionId)).resolves.toHaveLength(1);
  });

  it("revocation occurring while question lock is held returns member_revoked with zero writes", async () => {
    const member = await createUser();
    const questionId = await activeQuestion("z");

    const gate = holdMemberRow(member, async (tx) => {
      await tx
        .update(users)
        .set({ contributionsRevokedAt: new Date() })
        .where(eq(users.id, member));
    });
    await gate.held;

    const pending = recordReview({ userId: member, questionId, verdict: "broken", consensus: T });
    await gate.release;

    await expect(pending).resolves.toEqual({ status: "member_revoked" });
    await expect(reviewsOf(questionId)).resolves.toEqual([]);
    await expect(revisionsOf(questionId)).resolves.toEqual([]);
  });
});

describe("liveVerdictTallies — counts for moderation triage", () => {
  it("counts live broken and sound verdicts and ignores unsure, reverted, and revoked", async () => {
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
