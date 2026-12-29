// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { asc, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { normalizeAnswer } from "../db/normalize";
import {
  acceptedAnswers,
  accounts,
  gameAnswers,
  gameSessions,
  questionReports,
  questionRevisions,
  questionReviews,
  questions,
  sessions,
  users,
} from "../db/schema";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createSession,
  createUser,
  dbNow,
  HOUR_MS,
  RIGHT,
  skewAppClock,
  trackSession,
  warmPool,
} from "../tests/support/db-fixtures";
import { holdRowGate } from "../tests/support/lock-gate";
import { db } from "./db";
import { addAnswerFromReport, pullQuestion, rejectReport } from "./resolve-report";
import { recordReview } from "./review-queue";
import {
  listManualLookQuestions,
  MAX_LOCK_ROUNDS,
  previewRevokeContributions,
  revokeContributions,
} from "./revoke-contributions";

beforeAll(warmPool);
afterEach(async () => {
  vi.useRealTimers();
  await cleanupFixtures();
});

async function createAdmin(): Promise<string> {
  const id = await createUser();
  await db.update(users).set({ role: "admin" }).where(eq(users.id, id));
  return id;
}

describe("previewRevokeContributions and revokeContributions — access and target guards", () => {
  it("returns not_found when the member does not exist", async () => {
    const adminId = await createAdmin();

    expect(
      await previewRevokeContributions({ memberId: "missing-member-id", adminId }),
    ).toEqual({ status: "not_found" });

    expect(
      await revokeContributions({ memberId: "missing-member-id", adminId }),
    ).toEqual({ status: "not_found" });
  });

  it("refuses to revoke the calling admin's own contributions or another admin's contributions", async () => {
    const adminA = await createAdmin();
    const adminB = await createAdmin();
    const q = await createQuestion("a", { status: "active" });
    const { reportId } = await createReport({
      questionId: q,
      userId: adminB,
      type: "bad_clue",
    });

    expect(await previewRevokeContributions({ memberId: adminA, adminId: adminA })).toEqual({
      status: "target_is_admin",
    });
    expect(await revokeContributions({ memberId: adminA, adminId: adminA })).toEqual({
      status: "target_is_admin",
    });

    expect(await previewRevokeContributions({ memberId: adminB, adminId: adminA })).toEqual({
      status: "target_is_admin",
    });
    expect(await revokeContributions({ memberId: adminB, adminId: adminA })).toEqual({
      status: "target_is_admin",
    });

    const [report] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, reportId));
    expect(report.status).toBe("pending");

    const [adminBRow] = await db.select().from(users).where(eq(users.id, adminB));
    expect(adminBRow.contributionsRevokedAt).toBeNull();
  });
});

describe("revokeContributions — reports, reviews, revisions and branches", () => {
  it("reverts live reports and reviews, sets contributions_revoked_at from DB clock, and leaves rejected reports alone", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    await db
      .update(users)
      .set({ name: "Deniz K.", email: "deniz.hidden@localhost" })
      .where(eq(users.id, badMember));

    const qPending = await createQuestion("a", { status: "active" });
    const qRejected = await createQuestion("b", { status: "active" });
    const qReview = await createQuestion("c", { status: "active" });

    const pendingRep = await createReport({
      questionId: qPending,
      userId: badMember,
      type: "bad_clue",
    });
    const rejectedRep = await createReport({
      questionId: qRejected,
      userId: badMember,
      type: "wrong_answer",
    });
    await rejectReport({ reportId: rejectedRep.reportId, moderatorId: adminId });

    await recordReview({ userId: badMember, questionId: qReview, verdict: "sound" });

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toEqual({
      status: "ok",
      memberId: badMember,
      displayName: "Deniz K.",
      alreadyRevoked: false,
      reportsCount: 1,
      reviewsCount: 1,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    // Skew the app clock by an hour to prove timestamps use Postgres now().
    const beforeDb = await dbNow();
    skewAppClock(HOUR_MS);

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 1,
      reviewsReverted: 1,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    vi.useRealTimers();
    const afterDb = await dbNow();

    const [pRow] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, pendingRep.reportId));
    expect(pRow.status).toBe("reverted");

    const [rRow] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, rejectedRep.reportId));
    expect(rRow.status).toBe("rejected");

    const [revRow] = await db
      .select()
      .from(questionReviews)
      .where(eq(questionReviews.questionId, qReview));
    expect(revRow.revertedByUserId).toBe(adminId);
    expect(revRow.revertedAt).toBeInstanceOf(Date);
    expect(revRow.revertedAt!.getTime()).toBeGreaterThanOrEqual(beforeDb.getTime() - 1000);
    expect(revRow.revertedAt!.getTime()).toBeLessThanOrEqual(afterDb.getTime() + 1000);

    const [memberRow] = await db.select().from(users).where(eq(users.id, badMember));
    expect(memberRow.contributionsRevokedAt).toBeInstanceOf(Date);
    expect(memberRow.contributionsRevokedAt!.getTime()).toBeLessThanOrEqual(
      afterDb.getTime() + 1000,
    );
  });

  it("undoes status_changed, answer_added and clue_edited revisions that rest only on this member's reports", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const badMember = await createUser();

    // 1. status_changed via pullQuestion
    const qPulled = await createQuestion("d", { status: "active" });
    const pullRep = await createReport({
      questionId: qPulled,
      userId: badMember,
      type: "bad_clue",
    });
    await pullQuestion({
      reportId: pullRep.reportId,
      moderatorId,
      target: "quarantined",
    });

    // 2. answer_added via addAnswerFromReport
    const qAnswer = await createQuestion("e", { status: "active" });
    const ansRep = await createReport({
      questionId: qAnswer,
      userId: badMember,
      type: "alt_answer_valid",
      userTypedAnswer: "uydurma cevap",
    });
    await addAnswerFromReport({
      reportId: ansRep.reportId,
      moderatorId,
      source: { kind: "typed" },
    });

    // 3. clue_edited revision resting solely on badMember's applied report
    const qClue = await createQuestion("f", { status: "active" });
    const clueRep = await createReport({
      questionId: qClue,
      userId: badMember,
      type: "bad_clue",
      status: "applied",
    });
    await db.update(questions).set({ clue: "bozuk düzenleme" }).where(eq(questions.id, qClue));
    const [clueRev] = await db
      .insert(questionRevisions)
      .values({
        questionId: qClue,
        type: "clue_edited",
        before: { clue: "test ipucu" },
        after: { clue: "bozuk düzenleme" },
        sourceReportIds: [clueRep.reportId],
        appliedByUserId: moderatorId,
      })
      .returning({ id: questionRevisions.id });

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toMatchObject({
      status: "ok",
      reportsCount: 3,
      reviewsCount: 0,
      changesUndone: 3,
      changesManual: 0,
      manualQuestions: [],
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 3,
      reviewsReverted: 0,
      changesUndone: 3,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    // 1. qPulled is active again, revision marked reverted
    const [pulledAfter] = await db.select().from(questions).where(eq(questions.id, qPulled));
    expect(pulledAfter.status).toBe("active");
    const [pulledRev] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, qPulled));
    expect(pulledRev.revertedAt).not.toBeNull();
    expect(pulledRev.revertedByUserId).toBe(adminId);

    // 2. qAnswer has only its canonical seed answer left, added answer removed
    const remainingAnswers = await db
      .select()
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, qAnswer));
    expect(remainingAnswers).toHaveLength(1);
    expect(remainingAnswers[0]).toMatchObject({
      answerText: RIGHT,
      normalizedAnswer: normalizeAnswer(RIGHT),
      isCanonical: true,
    });
    const [ansRev] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, qAnswer));
    expect(ansRev.revertedAt).not.toBeNull();
    expect(ansRev.revertedByUserId).toBe(adminId);

    // 3. qClue restored its before clue
    const [clueAfter] = await db.select().from(questions).where(eq(questions.id, qClue));
    expect(clueAfter.clue).toBe("test ipucu");
    const [clueRevAfter] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.id, clueRev.id));
    expect(clueRevAfter.revertedAt).not.toBeNull();
    expect(clueRevAfter.revertedByUserId).toBe(adminId);
  });

  it("keeps a revision when another member's report also supports it, without touching the other member's counters", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const badMember = await createUser();
    const goodMember = await createUser();

    const q = await createQuestion("g", { status: "active" });
    const repBad = await createReport({ questionId: q, userId: badMember, type: "bad_clue" });
    const repGood = await createReport({ questionId: q, userId: goodMember, type: "wrong_answer" });

    await pullQuestion({
      reportId: repBad.reportId,
      moderatorId,
      target: "quarantined",
    });

    const [goodBefore] = await db.select().from(users).where(eq(users.id, goodMember));
    expect(goodBefore.reportsResolved).toBe(1);
    expect(goodBefore.reportsAccurate).toBe(1);

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toMatchObject({
      status: "ok",
      reportsCount: 1,
      changesUndone: 0,
      changesManual: 0,
      manualQuestions: [],
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 1,
      reviewsReverted: 0,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    // Question stays quarantined, revision stays live, goodMember's report and trust counters stay untouched.
    const [qAfter] = await db.select().from(questions).where(eq(questions.id, q));
    expect(qAfter.status).toBe("quarantined");

    const [revAfter] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, q));
    expect(revAfter.revertedAt).toBeNull();

    const [badRepAfter] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, repBad.reportId));
    expect(badRepAfter.status).toBe("reverted");

    const [goodRepAfter] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, repGood.reportId));
    expect(goodRepAfter.status).toBe("applied");

    const [goodAfter] = await db.select().from(users).where(eq(users.id, goodMember));
    expect(goodAfter.reportsResolved).toBe(goodBefore.reportsResolved);
    expect(goodAfter.reportsAccurate).toBe(goodBefore.reportsAccurate);
    expect(goodAfter.trustScore).toBe(goodBefore.trustScore);
  });

  it("undoes a consensus quarantine when remaining live verdicts drop below the threshold, and keeps it when they still meet it", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    const m1 = await createUser();
    const m2 = await createUser();
    const m3 = await createUser();

    // qDrops: 3 broken verdicts (m1, m2, badMember) -> drops to 2 broken -> undone
    const qDrops = await createQuestion("h", { status: "active" });
    await recordReview({ userId: m1, questionId: qDrops, verdict: "broken" });
    await recordReview({ userId: m2, questionId: qDrops, verdict: "broken" });
    await recordReview({ userId: badMember, questionId: qDrops, verdict: "broken" });

    // qHolds: 3 broken verdicts from others (m1, m2, m3) after badMember voted broken first?
    // Since quarantine happens on the 3rd broken verdict, plant 2 sound + 4 broken so consensus
    // triggered on the 4th broken (4 >= 3 and 4 >= 2*2) or test dominance loss vs holding:
    // For qHolds, m1, m2, badMember, m3: wait — once quarantined on 3rd, recordReview stops on 4th.
    // Let's test both:
    // - qDominanceLost: 2 sound + 4 broken (m1, m2, m3, badMember -> triggers on 4th; removing badMember leaves 3 broken vs 2 sound -> 3 < 4 -> undone!)
    const qDominanceLost = await createQuestion("i", { status: "active" });
    const s1 = await createUser();
    const s2 = await createUser();
    await recordReview({ userId: s1, questionId: qDominanceLost, verdict: "sound" });
    await recordReview({ userId: s2, questionId: qDominanceLost, verdict: "sound" });
    await recordReview({ userId: m1, questionId: qDominanceLost, verdict: "broken" });
    await recordReview({ userId: m2, questionId: qDominanceLost, verdict: "broken" });
    await recordReview({ userId: m3, questionId: qDominanceLost, verdict: "broken" });
    await recordReview({ userId: badMember, questionId: qDominanceLost, verdict: "broken" });

    // - qHolds: badMember voted "unsure" before m1, m2, m3 quarantined it -> remaining is still 3 broken, 0 sound -> stays quarantined!
    const qHolds = await createQuestion("k", { status: "active" });
    await recordReview({ userId: badMember, questionId: qHolds, verdict: "unsure" });
    await recordReview({ userId: m1, questionId: qHolds, verdict: "broken" });
    await recordReview({ userId: m2, questionId: qHolds, verdict: "broken" });
    await recordReview({ userId: m3, questionId: qHolds, verdict: "broken" });

    // - qFourBrokenHolds: 4 live broken rows (planted before consensus revision) -> remaining 3 broken -> stays quarantined!
    const qFourBrokenHolds = await createQuestion("l", { status: "quarantined" });
    await db.insert(questionReviews).values([
      { questionId: qFourBrokenHolds, userId: m1, verdict: "broken" },
      { questionId: qFourBrokenHolds, userId: m2, verdict: "broken" },
      { questionId: qFourBrokenHolds, userId: m3, verdict: "broken" },
      { questionId: qFourBrokenHolds, userId: badMember, verdict: "broken" },
    ]);
    await db.insert(questionRevisions).values({
      questionId: qFourBrokenHolds,
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      reason: "Üye konsensüsü: 4 hatalı, 0 sağlam hüküm.",
      appliedByUserId: null,
    });

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toMatchObject({
      status: "ok",
      reviewsCount: 4,
      changesUndone: 2,
      changesManual: 0,
      manualQuestions: [],
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 0,
      reviewsReverted: 4,
      changesUndone: 2,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    const statusOf = async (id: number) => {
      const [row] = await db
        .select({ status: questions.status })
        .from(questions)
        .where(eq(questions.id, id));
      return row.status;
    };

    expect(await statusOf(qDrops)).toBe("active");
    expect(await statusOf(qDominanceLost)).toBe("active");
    expect(await statusOf(qHolds)).toBe("quarantined");
    expect(await statusOf(qFourBrokenHolds)).toBe("quarantined");
  });

  it("does not overwrite a question that changed again afterwards, and lists it for a manual look", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const badMember = await createUser();
    const otherMember = await createUser();

    // 1. Pulled to quarantined by badMember, then retired afterwards by another report
    const qStatusEdited = await createQuestion("ş", { status: "active" });
    const r1 = await createReport({
      questionId: qStatusEdited,
      userId: badMember,
      type: "bad_clue",
    });
    await pullQuestion({ reportId: r1.reportId, moderatorId, target: "quarantined" });

    const r2 = await createReport({
      questionId: qStatusEdited,
      userId: otherMember,
      type: "inappropriate",
    });
    await pullQuestion({ reportId: r2.reportId, moderatorId, target: "retired" });

    // 2. Clue edited because of badMember, then edited again afterwards
    const qClueEdited = await createQuestion("ç", { status: "active" });
    const rClue = await createReport({
      questionId: qClueEdited,
      userId: badMember,
      type: "bad_clue",
      status: "applied",
    });
    await db
      .insert(questionRevisions)
      .values({
        questionId: qClueEdited,
        type: "clue_edited",
        before: { clue: "test ipucu" },
        after: { clue: "ara ipucu" },
        sourceReportIds: [rClue.reportId],
        appliedByUserId: moderatorId,
      });
    await db
      .update(questions)
      .set({ clue: "sonradan düzeltilmiş ipucu" })
      .where(eq(questions.id, qClueEdited));

    // 3. Consensus quarantine with badMember, then moderator retired the question afterwards
    const qConsensusEdited = await createQuestion("a", { status: "active" });
    await recordReview({ userId: await createUser(), questionId: qConsensusEdited, verdict: "broken" });
    await recordReview({ userId: await createUser(), questionId: qConsensusEdited, verdict: "broken" });
    await recordReview({ userId: badMember, questionId: qConsensusEdited, verdict: "broken" });
    await db
      .update(questions)
      .set({ status: "retired" })
      .where(eq(questions.id, qConsensusEdited));

    const expectedManual = [
      { questionId: qConsensusEdited, locale: "tr", letter: "a", clue: "test ipucu" },
      { questionId: qClueEdited, locale: "tr", letter: "ç", clue: "sonradan düzeltilmiş ipucu" },
      { questionId: qStatusEdited, locale: "tr", letter: "ş", clue: "test ipucu" },
    ];

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toMatchObject({
      status: "ok",
      reportsCount: 2,
      reviewsCount: 1,
      changesUndone: 0,
      changesManual: 3,
      manualQuestions: expectedManual,
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 2,
      reviewsReverted: 1,
      changesUndone: 0,
      changesManual: 3,
      changesQuarantined: 0,
      manualQuestions: expectedManual,
    });

    // None of the three questions were overwritten.
    const [afterStatusQ] = await db
      .select()
      .from(questions)
      .where(eq(questions.id, qStatusEdited));
    expect(afterStatusQ.status).toBe("retired");

    const [afterClueQ] = await db.select().from(questions).where(eq(questions.id, qClueEdited));
    expect(afterClueQ.clue).toBe("sonradan düzeltilmiş ipucu");

    const [afterConsensusQ] = await db
      .select()
      .from(questions)
      .where(eq(questions.id, qConsensusEdited));
    expect(afterConsensusQ.status).toBe("retired");
  });

  it("keeps the member's account, role, auth sessions and games untouched, and doing it twice changes nothing", async () => {
    const adminId = await createAdmin();
    const memberId = await createUser();
    await db
      .update(users)
      .set({
        name: "Ege T.",
        role: "moderator",
        trustScore: 0.25,
        reportsResolved: 12,
        reportsAccurate: 3,
      })
      .where(eq(users.id, memberId));

    await db.insert(accounts).values({
      userId: memberId,
      type: "oauth",
      provider: "google",
      providerAccountId: `google-${memberId}`,
    });
    const sessionToken = `tok-${memberId}`;
    await db.insert(sessions).values({
      sessionToken,
      userId: memberId,
      expires: new Date("2027-01-01T00:00:00Z"),
    });

    const q = await createQuestion("m", { status: "active" });
    const gameSessionId = await createSession(memberId, [{ questionId: q, letter: "m" }]);
    const rep = await createReport({ questionId: q, userId: memberId, type: "bad_clue" });
    await pullQuestion({ reportId: rep.reportId, moderatorId: adminId, target: "quarantined" });

    const first = await revokeContributions({ memberId, adminId });
    expect(first).toMatchObject({
      status: "revoked",
      reportsReverted: 1,
      changesUndone: 1,
    });

    const [afterFirstUser] = await db.select().from(users).where(eq(users.id, memberId));
    expect(afterFirstUser).toMatchObject({
      name: "Ege T.",
      role: "moderator",
      trustScore: 0.25,
      reportsResolved: 13,
      reportsAccurate: 4,
    });
    expect(afterFirstUser.contributionsRevokedAt).toBeInstanceOf(Date);

    const [acct] = await db.select().from(accounts).where(eq(accounts.userId, memberId));
    expect(acct.providerAccountId).toBe(`google-${memberId}`);
    const [sess] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.sessionToken, sessionToken));
    expect(sess.userId).toBe(memberId);
    const [game] = await db
      .select()
      .from(gameSessions)
      .where(eq(gameSessions.id, gameSessionId));
    expect(game.userId).toBe(memberId);
    const answers = await db
      .select()
      .from(gameAnswers)
      .where(eq(gameAnswers.sessionId, gameSessionId));
    expect(answers).toHaveLength(1);

    const [revAfterFirst] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, q));

    // Re-quarantine the question after revocation to prove a second revoke call touches nothing.
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, q));

    const second = await revokeContributions({ memberId, adminId });
    expect(second).toEqual({
      status: "already_revoked",
      reportsReverted: 0,
      reviewsReverted: 0,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    const [afterSecondUser] = await db.select().from(users).where(eq(users.id, memberId));
    expect(afterSecondUser.contributionsRevokedAt?.getTime()).toBe(
      afterFirstUser.contributionsRevokedAt!.getTime(),
    );
    const [qAfterSecond] = await db.select().from(questions).where(eq(questions.id, q));
    expect(qAfterSecond.status).toBe("quarantined");
    const [revAfterSecond] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, q));
    expect(revAfterSecond.revertedAt?.getTime()).toBe(revAfterFirst.revertedAt!.getTime());
  });

  it("does not deadlock with concurrent pullQuestion and recordReview, and simultaneous revocations win once", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    const otherVoter = await createUser();

    const q1 = await createQuestion("n", { status: "active" });
    const q2 = await createQuestion("o", { status: "active" });
    expect(q1).toBeLessThan(q2);

    // Seed contributions in descending question order to verify revoke locks in ascending id order.
    const r2 = await createReport({ questionId: q2, userId: badMember, type: "bad_clue" });
    const r1 = await createReport({ questionId: q1, userId: badMember, type: "bad_clue" });
    const r3 = await createReport({ questionId: q1, userId: badMember, type: "wrong_answer" });

    const outcomes = await Promise.all([
      revokeContributions({ memberId: badMember, adminId }),
      revokeContributions({ memberId: badMember, adminId }),
      recordReview({ userId: badMember, questionId: q2, verdict: "broken" }),
      recordReview({ userId: otherVoter, questionId: q1, verdict: "sound" }),
      pullQuestion({ reportId: r1.reportId, moderatorId: adminId, target: "quarantined" }),
      pullQuestion({ reportId: r2.reportId, moderatorId: adminId, target: "quarantined" }),
      rejectReport({ reportId: r3.reportId, moderatorId: adminId }),
    ]);

    const revokes = outcomes.slice(0, 2);
    expect(revokes.filter((r) => r.status === "revoked")).toHaveLength(1);
    expect(revokes.filter((r) => r.status === "already_revoked")).toHaveLength(1);

    // After revocation settled, none of badMember's reports remain pending or applied,
    // and any review recorded by badMember is either refused or reverted.
    const finalReports = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.userId, badMember))
      .orderBy(asc(questionReports.id));
    for (const rep of finalReports) {
      expect(["reverted", "rejected"]).toContain(rep.status);
    }

    const finalReviews = await db
      .select()
      .from(questionReviews)
      .where(eq(questionReviews.userId, badMember));
    for (const rev of finalReviews) {
      expect(rev.revertedAt).not.toBeNull();
    }
  });
});

describe("revokeContributions — a revocation that pushes a question across the consensus", () => {
  it("quarantines an active question the remaining verdicts now condemn, and records the revision", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    const otherSound = await createUser();
    const m1 = await createUser();
    const m2 = await createUser();
    const m3 = await createUser();

    // Three broken (m1..m3) against two sound (badMember, otherSound): 3 < 2*2,
    // so the question stays active. The sound verdicts go first, so no setup
    // review can trip the quarantine before the tally is complete.
    const q = await createQuestion("t", { status: "active" });
    await recordReview({ userId: badMember, questionId: q, verdict: "sound" });
    await recordReview({ userId: otherSound, questionId: q, verdict: "sound" });
    await recordReview({ userId: m1, questionId: q, verdict: "broken" });
    await recordReview({ userId: m2, questionId: q, verdict: "broken" });
    await recordReview({ userId: m3, questionId: q, verdict: "broken" });

    const preview = await previewRevokeContributions({ memberId: badMember, adminId });
    expect(preview).toMatchObject({
      status: "ok",
      reviewsCount: 1,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 1,
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 0,
      reviewsReverted: 1,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 1,
      manualQuestions: [],
    });

    // The clue left the game pool ...
    const [after] = await db.select().from(questions).where(eq(questions.id, q));
    expect(after.status).toBe("quarantined");

    // ... with exactly the trail a verdict submission would leave: the shared
    // consensus write, so a later revocation can undo it by the same rule.
    const [revision] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, q));
    expect(revision).toMatchObject({
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      reason: "Üye konsensüsü: 3 hatalı, 1 sağlam hüküm.",
      appliedByUserId: null,
      revertedAt: null,
    });
  });

  it("leaves a question alone whose remaining verdicts still miss the threshold, and one already out of play", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    const m1 = await createUser();
    const m2 = await createUser();
    const m3 = await createUser();

    // Two broken from others: removing badMember's sound verdict leaves
    // 2 broken, 0 sound — below minBrokenVerdicts, so nothing is quarantined.
    const qStays = await createQuestion("u", { status: "active" });
    await recordReview({ userId: badMember, questionId: qStays, verdict: "sound" });
    await recordReview({ userId: m1, questionId: qStays, verdict: "broken" });
    await recordReview({ userId: m2, questionId: qStays, verdict: "broken" });

    // Already quarantined by consensus (planted as the real write leaves it):
    // removing the sound verdict changes nothing — it is out of the pool
    // either way, and no second revision is recorded.
    const qAlready = await createQuestion("v", { status: "quarantined" });
    await db.insert(questionReviews).values([
      { questionId: qAlready, userId: m1, verdict: "broken" },
      { questionId: qAlready, userId: m2, verdict: "broken" },
      { questionId: qAlready, userId: m3, verdict: "broken" },
      { questionId: qAlready, userId: badMember, verdict: "sound" },
    ]);
    await db.insert(questionRevisions).values({
      questionId: qAlready,
      type: "status_changed",
      before: { status: "active" },
      after: { status: "quarantined" },
      reason: "Üye konsensüsü: 3 hatalı, 0 sağlam hüküm.",
      appliedByUserId: null,
    });

    const result = await revokeContributions({ memberId: badMember, adminId });
    expect(result).toEqual({
      status: "revoked",
      reportsReverted: 0,
      reviewsReverted: 2,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    });

    const [qStaysAfter] = await db.select().from(questions).where(eq(questions.id, qStays));
    expect(qStaysAfter.status).toBe("active");
    expect(
      await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, qStays)),
    ).toEqual([]);

    const [qAlreadyAfter] = await db.select().from(questions).where(eq(questions.id, qAlready));
    expect(qAlreadyAfter.status).toBe("quarantined");
    const revisions = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, qAlready));
    expect(revisions).toHaveLength(1);
    expect(revisions[0].revertedAt).toBeNull();
  });
});

describe("revokeContributions — the lock set grows while locking", () => {
  it("locks a question that appeared after discovery by starting again with the union", async () => {
    const adminId = await createAdmin();
    const member = await createUser();
    const q1 = await createQuestion("a", { status: "active" });
    await createReport({ questionId: q1, userId: member, type: "bad_clue" });

    let late: { questionId: number; reportId: number } | null = null;
    const rounds: number[] = [];
    const result = await revokeContributions({
      memberId: member,
      adminId,
      testHooks: {
        afterDiscovery: async (round) => {
          rounds.push(round);
          if (round !== 1) return;
          const questionId = await createQuestion("b", { status: "active" });
          const { reportId } = await createReport({ questionId, userId: member, type: "bad_clue" });
          late = { questionId, reportId };
        },
      },
    });

    expect(rounds).toEqual([1, 2]);
    expect(result).toMatchObject({ status: "revoked", reportsReverted: 2 });
    const [lateReport] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, late!.reportId));
    expect(lateReport.status).toBe("reverted");
  });

  it("does not lock the member's reports on a question it has not locked: a pull that holds that question and its sibling reports cannot deadlock with it", async () => {
    const adminId = await createAdmin();
    const member = await createUser();
    const q1 = await createQuestion("a", { status: "active" });
    await createReport({ questionId: q1, userId: member, type: "bad_clue" });

    let reportA = 0;
    let reportB = 0;
    let gate: ReturnType<typeof holdRowGate> | null = null;
    const result = await revokeContributions({
      memberId: member,
      adminId,
      testHooks: {
        afterDiscovery: async (round) => {
          if (round !== 1) return;
          // Two reports of the member arrive on a new question; a pull has
          // locked the question and the higher-numbered report and is about to
          // close its sibling (the lower-numbered one).
          const q2 = await createQuestion("b", { status: "active" });
          reportB = (await createReport({ questionId: q2, userId: member, type: "wrong_answer" })).reportId;
          reportA = (await createReport({ questionId: q2, userId: member, type: "bad_clue" })).reportId;
          expect(reportB).toBeLessThan(reportA);
          gate = holdRowGate(
            async (tx) => {
              await tx.select({ id: questions.id }).from(questions).where(eq(questions.id, q2)).for("no key update");
              await tx.select({ id: questionReports.id }).from(questionReports).where(eq(questionReports.id, reportA)).for("update");
            },
            1,
            async (tx) => {
              await tx.select({ id: questionReports.id }).from(questionReports).where(eq(questionReports.id, reportB)).for("update");
            },
          );
          await gate.held;
        },
      },
    });
    await gate!.release; // a deadlock would have aborted one of the two with an error

    expect(result).toMatchObject({ status: "revoked", reportsReverted: 3 });
    const reports = await db.select().from(questionReports).where(eq(questionReports.userId, member));
    expect(reports.map((r) => r.status)).toEqual(Array(3).fill("reverted"));
  });

  it("gives up after a bounded number of rounds with an error and writes nothing", async () => {
    const adminId = await createAdmin();
    const member = await createUser();
    const q1 = await createQuestion("a", { status: "active" });
    const { reportId } = await createReport({ questionId: q1, userId: member, type: "bad_clue" });

    let rounds = 0;
    await expect(
      revokeContributions({
        memberId: member,
        adminId,
        testHooks: {
          // Every round a report lands on one more new question.
          afterDiscovery: async () => {
            rounds += 1;
            const questionId = await createQuestion("c", { status: "active" });
            await createReport({ questionId, userId: member, type: "bad_clue" });
          },
        },
      }),
    ).rejects.toThrow(/nothing was changed/);

    expect(rounds).toBe(MAX_LOCK_ROUNDS);
    const [row] = await db.select().from(users).where(eq(users.id, member));
    expect(row.contributionsRevokedAt).toBeNull();
    const reports = await db.select().from(questionReports).where(eq(questionReports.userId, member));
    expect(reports.every((r) => r.status === "pending")).toBe(true);
    expect(reports.some((r) => r.id === reportId)).toBe(true);
  });
});

describe("revokeContributions — a report on an already locked question while a moderator claims it", () => {
  it("restarts instead of deadlocking, and ends with a consistent status", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const q = await createQuestion("a", { status: "active" });
    await createReport({ questionId: q, userId: member, type: "bad_clue" });
    const [sessionRow] = await db
      .insert(gameSessions)
      .values({ userId: member })
      .returning({ id: gameSessions.id });
    trackSession(sessionRow.id);

    // The gate stands for a moderator's counter update: it holds the member's
    // row NO KEY UPDATE, so the revocation waits at its users lock, AFTER it
    // locked the member's existing reports.
    let rejection: ReturnType<typeof rejectReport> | null = null;
    const gate: ReturnType<typeof holdRowGate> = holdRowGate(
      async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, member)).for("no key update");
      },
      1,
      async () => {
        // A new report commits on the locked question, and a moderator claims it
        // (row held) and waits for the member's row, behind the gate.
        const [late] = await db
          .insert(questionReports)
          .values({
            questionId: q,
            userId: member,
            sessionId: sessionRow.id,
            type: "wrong_answer",
            weightAtReport: 0.5,
          })
          .returning({ id: questionReports.id });
        rejection = rejectReport({ reportId: late.id, moderatorId });
        await gate.waiters(2);
      },
    );
    await gate.held;
    const revoking = revokeContributions({ memberId: member, adminId });
    await gate.release;

    // A deadlock would abort one of the two with an error.
    const [result, rejected] = await Promise.all([revoking, rejection!]);

    expect(result).toMatchObject({ status: "revoked" });
    expect(rejected.status).toBe("resolved");
    const reports = await db.select().from(questionReports).where(eq(questionReports.userId, member));
    expect(reports.map((r) => r.status).sort()).toEqual(["rejected", "reverted"]);
    const [row] = await db.select().from(users).where(eq(users.id, member));
    expect(row.reportsResolved).toBe(1); // credited once, by the rejection
  });
});

describe("revokeContributions — a report that commits while the member is being revoked", () => {
  it.each([
    ["on a question the member already touched", true],
    ["on a question that is new to the member", false],
  ])("reverts a late report %s", async (_label, sameQuestion) => {
    const adminId = await createAdmin();
    const member = await createUser();
    const q1 = await createQuestion("a", { status: "active" });
    await createReport({ questionId: q1, userId: member, type: "bad_clue" });
    const lateQuestion = sameQuestion ? q1 : await createQuestion("b", { status: "active" });
    const [lateSessionRow] = await db
      .insert(gameSessions)
      .values({ userId: member })
      .returning({ id: gameSessions.id });
    const lateSession = lateSessionRow.id;
    trackSession(lateSession);

    // The report route has taken the member's row FOR SHARE and inserted, but
    // not committed yet: the revocation has to wait for it and then see it.
    const reportTx = holdRowGate(
      async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, member)).for("share");
      },
      1,
      async (tx) => {
        await tx.insert(questionReports).values({
          questionId: lateQuestion,
          userId: member,
          sessionId: lateSession,
          type: sameQuestion ? "wrong_answer" : "bad_clue",
          weightAtReport: 0.5,
        });
      },
    );
    await reportTx.held;
    const revoking = revokeContributions({ memberId: member, adminId });
    await reportTx.release;
    const result = await revoking;

    expect(result).toMatchObject({ status: "revoked", reportsReverted: 2 });
    const reports = await db.select().from(questionReports).where(eq(questionReports.userId, member));
    expect(reports).toHaveLength(2);
    expect(reports.every((r) => r.status === "reverted")).toBe(true);
  });
});

describe("revokeContributions — accepted answers", () => {
  it("leaves a later answer with the same spelling alone and lists the question", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const q = await createQuestion("e", { status: "active" });
    const { reportId } = await createReport({
      questionId: q,
      userId: member,
      type: "alt_answer_valid",
      userTypedAnswer: "uydurma cevap",
    });
    const added = await addAnswerFromReport({ reportId, moderatorId, source: { kind: "typed" } });
    if (added.status !== "resolved") throw new Error("setup failed");

    // The accepted answer was removed afterwards and the same spelling accepted
    // again as a different row, by someone else.
    await db.delete(acceptedAnswers).where(eq(acceptedAnswers.id, added.answerId));
    const [again] = await db
      .insert(acceptedAnswers)
      .values({
        questionId: q,
        answerText: "uydurma cevap",
        normalizedAnswer: normalizeAnswer("uydurma cevap"),
        isCanonical: false,
        origin: "moderator",
      })
      .returning({ id: acceptedAnswers.id });

    const result = await revokeContributions({ memberId: member, adminId });

    expect(result).toMatchObject({ status: "revoked", changesUndone: 0, changesManual: 1 });
    if (result.status !== "revoked") return;
    expect(result.manualQuestions.map((m) => m.questionId)).toEqual([q]);
    const answers = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, q));
    expect(answers.map((a) => a.id)).toContain(again.id);
    const [revision] = await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, q));
    expect(revision.revertedAt).toBeNull();
  });

  it("leaves the answers as they are when an addition and its later removal are both undone, and marks neither reverted", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const q = await createQuestion("e", { status: "active" });
    const { reportId } = await createReport({
      questionId: q,
      userId: member,
      type: "alt_answer_valid",
      userTypedAnswer: "uydurma cevap",
    });
    const added = await addAnswerFromReport({ reportId, moderatorId, source: { kind: "typed" } });
    if (added.status !== "resolved") throw new Error("setup failed");

    // The same member's later report got the answer removed again.
    const removal = await createReport({ questionId: q, userId: member, type: "wrong_answer", status: "applied" });
    await db.delete(acceptedAnswers).where(eq(acceptedAnswers.id, added.answerId));
    await db.insert(questionRevisions).values({
      questionId: q,
      type: "answer_removed",
      before: {
        answerText: "uydurma cevap",
        normalizedAnswer: normalizeAnswer("uydurma cevap"),
        isCanonical: false,
        origin: "moderator",
      },
      after: null,
      sourceReportIds: [removal.reportId],
      appliedByUserId: moderatorId,
    });
    const answersBefore = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, q));

    const result = await revokeContributions({ memberId: member, adminId });

    expect(result).toMatchObject({ status: "revoked", changesUndone: 0, changesManual: 2 });
    if (result.status !== "revoked") return;
    expect(result.manualQuestions.map((m) => m.questionId)).toEqual([q]);
    const answersAfter = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, q));
    expect(answersAfter).toEqual(answersBefore);
    const revisions = await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, q));
    expect(revisions).toHaveLength(2);
    expect(revisions.every((r) => r.revertedAt === null)).toBe(true);
  });

  it("restores a removed answer that nothing else touched, and undoes a removal alone", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const q = await createQuestion("e", { status: "active" });
    const removal = await createReport({ questionId: q, userId: member, type: "wrong_answer", status: "applied" });
    await db.insert(questionRevisions).values({
      questionId: q,
      type: "answer_removed",
      before: {
        answerText: "eski cevap",
        normalizedAnswer: normalizeAnswer("eski cevap"),
        isCanonical: false,
        origin: "moderator",
      },
      after: null,
      sourceReportIds: [removal.reportId],
      appliedByUserId: moderatorId,
    });

    const result = await revokeContributions({ memberId: member, adminId });

    expect(result).toMatchObject({ status: "revoked", changesUndone: 1, changesManual: 0 });
    const answers = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, q));
    expect(answers.map((a) => a.normalizedAnswer).sort()).toEqual(
      [normalizeAnswer(RIGHT), normalizeAnswer("eski cevap")].sort(),
    );
  });
});

describe("revokeContributions — which recorded reports support a pull", () => {
  it("does not keep a pull alive on a sibling report that only got closed along with it", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const sibling = await createUser();
    const q = await createQuestion("d", { status: "active" });
    const trigger = await createReport({ questionId: q, userId: member, type: "bad_clue" });
    const closedAlong = await createReport({ questionId: q, userId: sibling, type: "alt_answer_valid" });
    await pullQuestion({ reportId: trigger.reportId, moderatorId, target: "quarantined" });

    // The sibling is recorded as a source of the pull and was closed with it ...
    const [revision] = await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, q));
    expect(revision.sourceReportIds).toContain(closedAlong.reportId);

    const result = await revokeContributions({ memberId: member, adminId });

    // ... but the pull does not bear out "my answer was valid", so the member's
    // report was the only support and the pull is undone.
    expect(result).toMatchObject({ status: "revoked", changesUndone: 1, changesManual: 0 });
    const [question] = await db.select().from(questions).where(eq(questions.id, q));
    expect(question.status).toBe("active");
    // The other member's report and counters are not touched.
    const [siblingReport] = await db
      .select()
      .from(questionReports)
      .where(eq(questionReports.id, closedAlong.reportId));
    expect(siblingReport.status).toBe("applied");
  });

  it("keeps a pull when the member's own report was only the sibling and another member's report bears it out", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const other = await createUser();
    const q = await createQuestion("d", { status: "active" });
    const trigger = await createReport({ questionId: q, userId: other, type: "bad_clue" });
    await createReport({ questionId: q, userId: member, type: "alt_answer_valid" });
    await pullQuestion({ reportId: trigger.reportId, moderatorId, target: "quarantined" });

    const result = await revokeContributions({ memberId: member, adminId });

    expect(result).toMatchObject({ status: "revoked", changesUndone: 0, changesManual: 0 });
    const [question] = await db.select().from(questions).where(eq(questions.id, q));
    expect(question.status).toBe("quarantined");
  });
});

describe("revokeContributions — the manual list survives the response", () => {
  it("is derived from the tables: the same list for the preview and a repeat of a revoked member, nothing for undone or shared changes", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const other = await createUser();

    // Undone: no manual look.
    const qUndone = await createQuestion("a", { status: "active" });
    const r1 = await createReport({ questionId: qUndone, userId: member, type: "bad_clue" });
    await pullQuestion({ reportId: r1.reportId, moderatorId, target: "quarantined" });
    // Shared with another member's bad report: stays on purpose, no manual look.
    const qShared = await createQuestion("b", { status: "active" });
    const r2 = await createReport({ questionId: qShared, userId: member, type: "bad_clue" });
    await createReport({ questionId: qShared, userId: other, type: "wrong_answer" });
    await pullQuestion({ reportId: r2.reportId, moderatorId, target: "quarantined" });
    // Changed afterwards: manual look.
    const qManual = await createQuestion("c", { status: "active" });
    const r3 = await createReport({ questionId: qManual, userId: member, type: "bad_clue" });
    await pullQuestion({ reportId: r3.reportId, moderatorId, target: "quarantined" });
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, qManual));

    const first = await revokeContributions({ memberId: member, adminId });
    if (first.status !== "revoked") throw new Error("setup failed");
    expect(first.manualQuestions.map((m) => m.questionId)).toEqual([qManual]);

    const derived = await listManualLookQuestions(db, member);
    expect(derived).toEqual({ changesManual: 1, manualQuestions: first.manualQuestions });

    const again = await revokeContributions({ memberId: member, adminId });
    expect(again).toEqual({
      status: "already_revoked",
      reportsReverted: 0,
      reviewsReverted: 0,
      changesUndone: 0,
      changesManual: 1,
      changesQuarantined: 0,
      manualQuestions: first.manualQuestions,
    });
    expect(await previewRevokeContributions({ memberId: member, adminId })).toMatchObject({
      alreadyRevoked: true,
      manualQuestions: first.manualQuestions,
    });
  });

  it("lists a consensus quarantine that stayed because the question changed afterwards", async () => {
    const adminId = await createAdmin();
    const member = await createUser();
    const q = await createQuestion("a", { status: "active" });
    await recordReview({ userId: await createUser(), questionId: q, verdict: "broken" });
    await recordReview({ userId: await createUser(), questionId: q, verdict: "broken" });
    await recordReview({ userId: member, questionId: q, verdict: "broken" });
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, q));

    const result = await revokeContributions({ memberId: member, adminId });
    if (result.status !== "revoked") throw new Error("setup failed");

    expect(result.manualQuestions.map((m) => m.questionId)).toEqual([q]);
    expect((await listManualLookQuestions(db, member)).manualQuestions).toEqual(result.manualQuestions);
  });
});

describe("the manual list follows the member's own revocation", () => {
  it("does not change A's list when B, who shared the support, is revoked later", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const a = await createUser();
    const b = await createUser();
    const c = await createUser();
    const q = await createQuestion("a", { status: "active" });
    const ra = await createReport({ questionId: q, userId: a, type: "bad_clue" });
    await createReport({ questionId: q, userId: b, type: "wrong_answer" });
    await pullQuestion({ reportId: ra.reportId, moderatorId, target: "quarantined" });
    const rc = await createReport({ questionId: q, userId: c, type: "inappropriate" });
    await pullQuestion({ reportId: rc.reportId, moderatorId, target: "retired" });

    // A: B's report still supports the quarantine, so it stays; nothing to look at.
    expect(await revokeContributions({ memberId: a, adminId })).toMatchObject({
      status: "revoked",
      changesManual: 0,
    });
    expect((await listManualLookQuestions(db, a)).manualQuestions).toEqual([]);

    // B: the quarantine rests on B alone now, the retirement stands: manual.
    const second = await revokeContributions({ memberId: b, adminId });
    expect(second).toMatchObject({ status: "revoked", changesManual: 1 });
    expect((await listManualLookQuestions(db, b)).manualQuestions.map((m) => m.questionId)).toEqual([q]);

    // A's recovered list is untouched by B's later revocation.
    expect(await listManualLookQuestions(db, a)).toEqual({ changesManual: 0, manualQuestions: [] });
    expect(await revokeContributions({ memberId: a, adminId })).toMatchObject({
      status: "already_revoked",
      changesManual: 0,
      manualQuestions: [],
    });
  });
});
