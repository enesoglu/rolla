// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../../../../../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../../auth", () => ({ auth: vi.fn() }));

import { auth } from "../../../../../../auth";
import {
  gameSessions,
  questionReports,
  questionRevisions,
  questions,
  users,
} from "../../../../../../db/schema";
import { db } from "../../../../../../lib/db";
import { rateLimiter, RATE_LIMITS_PER_MINUTE } from "../../../../../../lib/rate-limit";
import { MAX_BODY_BYTES } from "../../../../../../lib/read-json-body";
import { pullQuestion } from "../../../../../../lib/resolve-report";
import { recordReview } from "../../../../../../lib/review-queue";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createSession,
  createUser,
  warmPool,
} from "../../../../../../tests/support/db-fixtures";
import { GET as reviewGet, POST as reviewPost } from "../../../../review/route";
import { POST as reportPost } from "../../../../report/route";
import { GET, POST } from "./route";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

const FROZEN_NOW = new Date("2026-12-13T14:20:15.000Z");

beforeAll(warmPool);
beforeEach(() => {
  authMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FROZEN_NOW);
});
afterEach(async () => {
  vi.useRealTimers();
  await cleanupFixtures();
});

async function createAdmin(): Promise<string> {
  const id = await createUser();
  await db.update(users).set({ role: "admin" }).where(eq(users.id, id));
  return id;
}

function callGet(memberId: string) {
  const request = new Request(
    `http://localhost/api/moderation/members/${encodeURIComponent(memberId)}/revoke`,
    { method: "GET" },
  );
  return GET(request, { params: Promise.resolve({ id: memberId }) });
}

const NO_CHANGES = {
  reportsCount: 0,
  reviewsCount: 0,
  changesUndone: 0,
  changesManual: 0,
  changesQuarantined: 0,
};
const confirmed = (expected: Record<string, number> = NO_CHANGES) =>
  JSON.stringify({ expected });

function callPost(memberId: string, rawBody: string | undefined = confirmed()) {
  const init: RequestInit = { method: "POST" };
  if (rawBody !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = rawBody;
  }
  const request = new Request(
    `http://localhost/api/moderation/members/${encodeURIComponent(memberId)}/revoke`,
    init,
  );
  return POST(request, { params: Promise.resolve({ id: memberId }) });
}

describe("GET & POST /api/moderation/members/[id]/revoke — admin gate and rate limits", () => {
  it.each([
    ["nobody signed in", null, 401],
    ["plain member", { id: "u-member", role: "user" }, 403],
    ["moderator", { id: "u-mod", role: "moderator" }, 403],
    ["unknown role", { id: "u-super", role: "superuser" }, 403],
  ] as const)("refuses %s on both GET and POST with %i, touching neither limiter nor DB", async (_label, user, status) => {
    const target = await createUser();
    const q = await createQuestion("z", { status: "active" });
    const { reportId } = await createReport({ questionId: q, userId: target, type: "bad_clue" });

    authMock.mockResolvedValue(user ? { user } : null);
    const limiterBefore = rateLimiter.size;

    expect((await callGet(target)).status).toBe(status);
    expect((await callPost(target)).status).toBe(status);

    expect(rateLimiter.size).toBe(limiterBefore);
    const [report] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
    expect(report.status).toBe("pending");
    const [member] = await db.select().from(users).where(eq(users.id, target));
    expect(member.contributionsRevokedAt).toBeNull();
  });

  it("answers 400 for invalid member ids before reading the POST body", async () => {
    const adminId = await createAdmin();
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });
    const oversize = "x".repeat(MAX_BODY_BYTES + 1);

    for (const badId of ["", "   ", " padded", "padded ", "x".repeat(256)]) {
      expect((await callGet(badId)).status, badId).toBe(400);
      expect((await callPost(badId, oversize)).status, badId).toBe(400);
    }
  });

  it("rejects malformed or non-object bodies with 400 and oversized bodies with 413 on POST", async () => {
    const adminId = await createAdmin();
    const target = await createUser();
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    for (const bad of ["{bad", "null", "7", "[]", '"text"', "true"]) {
      expect((await callPost(target, bad)).status, bad).toBe(400);
    }
    expect((await callPost(target, "x".repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
  });

  it("shares the admin-members rate-limit bucket across GET and POST and writes nothing on 429", async () => {
    const adminId = await createAdmin();
    const target = await createUser();
    const q = await createQuestion("z", { status: "active" });
    const { reportId } = await createReport({ questionId: q, userId: target, type: "bad_clue" });
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    const limit = RATE_LIMITS_PER_MINUTE["admin-members"];
    for (let i = 0; i < limit; i++) {
      const res = i % 2 === 0 ? await callGet(target) : await callPost(target, "{bad");
      expect(res.status, `call ${i}`).toBe(i % 2 === 0 ? 200 : 400);
    }

    const blockedGet = await callGet(target);
    expect(blockedGet.status).toBe(429);
    expect(blockedGet.headers.get("Retry-After")).toBe("45");

    const blockedPost = await callPost(target, "{}");
    expect(blockedPost.status).toBe(429);

    const [report] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
    expect(report.status).toBe("pending");
    const [member] = await db.select().from(users).where(eq(users.id, target));
    expect(member.contributionsRevokedAt).toBeNull();
  });
});

describe("GET & POST /api/moderation/members/[id]/revoke — preview, revocation and safeguards", () => {
  it("answers 404 when the member does not exist", async () => {
    const adminId = await createAdmin();
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    expect((await callGet("nonexistent-member")).status).toBe(404);
    expect((await callPost("nonexistent-member")).status).toBe(404);
  });

  it("answers 403 when an admin tries to preview or revoke themselves or another admin", async () => {
    const adminA = await createAdmin();
    const adminB = await createAdmin();
    authMock.mockResolvedValue({ user: { id: adminA, role: "admin" } });

    expect((await callGet(adminA)).status).toBe(403);
    expect((await callPost(adminA)).status).toBe(403);
    expect((await callGet(adminB)).status).toBe(403);
    expect((await callPost(adminB)).status).toBe(403);
  });

  it("previews counts via GET without changing state, revokes once via POST, and is idempotent on repeat", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const badMember = await createUser();
    await db.update(users).set({ name: "Deniz K." }).where(eq(users.id, badMember));

    // Question 1: pulled solely because of badMember -> undone
    const qUndo = await createQuestion("a", { status: "active" });
    const repUndo = await createReport({ questionId: qUndo, userId: badMember, type: "bad_clue" });
    await pullQuestion({ reportId: repUndo.reportId, moderatorId, target: "quarantined" });

    // Question 2: pulled by badMember, then retired afterwards -> manual look
    const qManual = await createQuestion("b", { status: "active" });
    const repManual = await createReport({
      questionId: qManual,
      userId: badMember,
      type: "bad_clue",
    });
    await pullQuestion({ reportId: repManual.reportId, moderatorId, target: "quarantined" });
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, qManual));

    // Question 3: live review by badMember
    const qReview = await createQuestion("c", { status: "active" });
    await recordReview({ userId: badMember, questionId: qReview, verdict: "broken" });

    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    const previewRes = await callGet(badMember);
    expect(previewRes.status).toBe(200);
    expect(await previewRes.json()).toEqual({
      status: "ok",
      memberId: badMember,
      displayName: "Deniz K.",
      alreadyRevoked: false,
      reportsCount: 2,
      reviewsCount: 1,
      changesUndone: 1,
      changesManual: 1,
      changesQuarantined: 0,
      manualQuestions: [{ questionId: qManual, locale: "tr" as const, letter: "b", clue: "test ipucu" }],
    });

    // Preview touched nothing.
    const [qUndoBefore] = await db.select().from(questions).where(eq(questions.id, qUndo));
    expect(qUndoBefore.status).toBe("quarantined");

    const firstPost = await callPost(
      badMember,
      confirmed({
        reportsCount: 2,
        reviewsCount: 1,
        changesUndone: 1,
        changesManual: 1,
        changesQuarantined: 0,
      }),
    );
    expect(firstPost.status).toBe(200);
    expect(await firstPost.json()).toEqual({
      status: "revoked",
      reportsReverted: 2,
      reviewsReverted: 1,
      changesUndone: 1,
      changesManual: 1,
      changesQuarantined: 0,
      manualQuestions: [{ questionId: qManual, locale: "tr" as const, letter: "b", clue: "test ipucu" }],
    });

    const [qUndoAfter] = await db.select().from(questions).where(eq(questions.id, qUndo));
    expect(qUndoAfter.status).toBe("active");
    const [revUndo] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, qUndo));
    expect(revUndo.revertedAt).not.toBeNull();

    // Repeat POST changes nothing and returns the same manual list, read back
    // from the database; so does the preview of a member who is revoked already.
    const manualQuestions = [{ questionId: qManual, locale: "tr" as const, letter: "b", clue: "test ipucu" }];
    const secondPost = await callPost(badMember);
    expect(secondPost.status).toBe(200);
    expect(await secondPost.json()).toEqual({
      status: "already_revoked",
      reportsReverted: 0,
      reviewsReverted: 0,
      changesUndone: 0,
      changesManual: 1,
      changesQuarantined: 0,
      manualQuestions,
    });
    const againPreview = await (await callGet(badMember)).json();
    expect(againPreview).toMatchObject({ alreadyRevoked: true, changesManual: 1, manualQuestions });
  });

  it("refuses a POST without the five confirmed counts with 400 and writes nothing", async () => {
    const adminId = await createAdmin();
    const target = await createUser();
    const q = await createQuestion("z", { status: "active" });
    const { reportId } = await createReport({ questionId: q, userId: target, type: "bad_clue" });
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    for (const bad of [
      "{}",
      JSON.stringify({ expected: null }),
      JSON.stringify({ expected: { reportsCount: 1 } }),
      JSON.stringify({
        expected: { reportsCount: 0, reviewsCount: 0, changesUndone: 0, changesManual: 0 },
      }),
      JSON.stringify({ expected: { ...NO_CHANGES, changesManual: -1 } }),
      JSON.stringify({ expected: { ...NO_CHANGES, changesManual: "0" } }),
    ]) {
      expect((await callPost(target, bad)).status, bad).toBe(400);
    }

    const [report] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
    expect(report.status).toBe("pending");
  });

  it("answers 409 with the new counts and writes nothing when the plan changed after the preview", async () => {
    const adminId = await createAdmin();
    const moderatorId = await createUser();
    const member = await createUser();
    const q = await createQuestion("z", { status: "active" });
    const { reportId } = await createReport({ questionId: q, userId: member, type: "bad_clue" });
    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    const preview = await (await callGet(member)).json();
    expect(preview).toMatchObject({ reportsCount: 1, changesUndone: 0 });

    // A moderator pulls the question on the member's report after the admin looked.
    await pullQuestion({ reportId, moderatorId, target: "quarantined" });

    const stale = await callPost(
      member,
      confirmed({
        reportsCount: preview.reportsCount,
        reviewsCount: preview.reviewsCount,
        changesUndone: preview.changesUndone,
        changesManual: preview.changesManual,
        changesQuarantined: preview.changesQuarantined,
      }),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      status: "plan_changed",
      reportsCount: 1,
      reviewsCount: 0,
      changesUndone: 1,
      changesManual: 0,
    });

    // Nothing was written: the member is not revoked, the quarantine stands.
    const [row] = await db.select().from(users).where(eq(users.id, member));
    expect(row.contributionsRevokedAt).toBeNull();
    const [question] = await db.select().from(questions).where(eq(questions.id, q));
    expect(question.status).toBe("quarantined");
    const [report] = await db.select().from(questionReports).where(eq(questionReports.id, reportId));
    expect(report.status).toBe("applied");

    // Confirming the new counts goes through.
    const fresh = await callPost(
      member,
      confirmed({
        reportsCount: 1,
        reviewsCount: 0,
        changesUndone: 1,
        changesManual: 0,
        changesQuarantined: 0,
      }),
    );
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({ status: "revoked", changesUndone: 1 });
    const [after] = await db.select().from(questions).where(eq(questions.id, q));
    expect(after.status).toBe("active");
  });

  it("handles simultaneous POST calls cleanly and blocks subsequent reviews from the revoked member with 403", async () => {
    const adminId = await createAdmin();
    const badMember = await createUser();
    const q = await createQuestion("z", { status: "active" });
    const sessionId = await createSession(badMember, [{ questionId: q, letter: "z" }]);
    await db
      .update(gameSessions)
      .set({ endedAt: new Date() })
      .where(eq(gameSessions.id, sessionId));

    authMock.mockResolvedValue({ user: { id: adminId, role: "admin" } });

    const responses = await Promise.all(Array.from({ length: 6 }, () => callPost(badMember)));
    expect(responses.map((r) => r.status)).toEqual(Array(6).fill(200));
    const bodies = await Promise.all(responses.map((r) => r.json()));
    expect(bodies.filter((b) => b.status === "revoked")).toHaveLength(1);
    expect(bodies.filter((b) => b.status === "already_revoked")).toHaveLength(5);

    // Later review and report attempts by the revoked member are refused with 403.
    authMock.mockResolvedValue({ user: { id: badMember, role: "user" } });
    expect((await reviewGet()).status).toBe(403);
    const reviewPostRes = await reviewPost(
      new Request("http://localhost/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: q, verdict: "broken" }),
      }),
    );
    expect(reviewPostRes.status).toBe(403);

    const reportPostRes = await reportPost(
      new Request("http://localhost/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, questionId: q, type: "bad_clue" }),
      }),
    );
    expect(reportPostRes.status).toBe(403);
    expect(await reportPostRes.json()).toEqual({
      error: "Revoked members cannot submit reports",
    });
  });
});
