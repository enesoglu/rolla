// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { POST as addAnswer } from "../app/api/moderation/reports/[id]/add-answer/route";
import { POST as pull } from "../app/api/moderation/reports/[id]/pull/route";
import { POST as reject } from "../app/api/moderation/reports/[id]/reject/route";
import { auth } from "../auth";
import { acceptedAnswers, questionReports, questionRevisions, questions, users } from "../db/schema";
import { db } from "../lib/db";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  createWrongAnswer,
  warmPool,
} from "./support/db-fixtures";

/**
 * Every moderation action endpoint, against every kind of caller. Protecting
 * the page protects nothing here: each endpoint must turn a caller without the
 * role away by itself, and turning them away must change nothing.
 */

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

type Fixture = { questionId: number; reportId: number; reporterId: string };

type Endpoint = {
  name: string;
  handler: Handler;
  /** The request body this endpoint expects for a fixture. */
  body: (fixture: Fixture) => unknown;
  /** What a successful call answers. */
  succeeds: { status: string };
  /** How much the reporter's accurate counter goes up for a resolved report. */
  accurate: 0 | 1;
  /** How many revisions a resolved report writes. */
  revisions: 0 | 1;
};

const ENDPOINTS: Endpoint[] = [
  {
    name: "reject",
    handler: reject,
    body: () => ({}),
    succeeds: { status: "resolved" },
    accurate: 0,
    revisions: 0,
  },
  {
    name: "pull",
    handler: pull,
    body: () => ({ status: "quarantined" }),
    succeeds: { status: "resolved" },
    // The fixture's report is alt_answer_valid, which pulling a question does not bear out
    // (lib/report-credit.ts): resolved, but not accurate. The credit rule is tested by type in
    // lib/resolve-report.test.ts.
    accurate: 0,
    revisions: 1,
  },
  {
    name: "add-answer",
    handler: addAnswer,
    body: () => ({ source: "typed" }),
    succeeds: { status: "resolved" },
    accurate: 1,
    revisions: 1,
  },
];

/** For calls that never get as far as a real report: only the body has to be valid for the endpoint. */
const NO_FIXTURE: Fixture = { questionId: 0, reportId: 0, reporterId: "" };

beforeAll(warmPool);
beforeEach(() => authMock.mockReset());
afterEach(cleanupFixtures);

async function createFixture(): Promise<Fixture> {
  const questionId = await createQuestion("z");
  const { reportId, userId } = await createReport({
    questionId,
    type: "alt_answer_valid",
    userTypedAnswer: "zeytinyağı",
  });
  return { questionId, reportId, reporterId: userId };
}

function call(endpoint: Endpoint, reportId: number | string, body: unknown) {
  const request = new Request(`http://localhost/api/moderation/reports/${reportId}/${endpoint.name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return endpoint.handler(request, { params: Promise.resolve({ id: String(reportId) }) });
}

/** Everything a rejected call must leave exactly as it found it. */
async function stateOf(fixture: Fixture) {
  const [report] = await db.select().from(questionReports).where(eq(questionReports.id, fixture.reportId));
  const [question] = await db.select().from(questions).where(eq(questions.id, fixture.questionId));
  const [reporter] = await db
    .select({ resolved: users.reportsResolved, accurate: users.reportsAccurate })
    .from(users)
    .where(eq(users.id, fixture.reporterId));
  const revisions = await db
    .select({ id: questionRevisions.id })
    .from(questionRevisions)
    .where(eq(questionRevisions.questionId, fixture.questionId));
  const answers = await db
    .select({ id: acceptedAnswers.id })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, fixture.questionId));
  return { report, question, reporter, revisionCount: revisions.length, answerCount: answers.length };
}

describe.each(ENDPOINTS)("POST /api/moderation/reports/[id]/$name", (endpoint) => {
  it.each([
    ["nobody is signed in", null, 401],
    ["the user role", { id: "someone", role: "user" }, 403],
    ["an unknown role", { id: "someone", role: "superuser" }, 403],
  ] as const)("turns away a caller when %s, and changes nothing", async (_who, user, status) => {
    const fixture = await createFixture();
    const before = await stateOf(fixture);
    authMock.mockResolvedValue(user ? { user } : null);

    const response = await call(endpoint, fixture.reportId, endpoint.body(fixture));

    expect(response.status).toBe(status);
    expect(await stateOf(fixture)).toEqual(before);
    expect(before.report.status).toBe("pending");
  });

  it.each(["moderator", "admin"] as const)("lets %s through and resolves the report", async (role) => {
    const fixture = await createFixture();
    const moderatorId = await createUser();
    authMock.mockResolvedValue({ user: { id: moderatorId, role } });

    const response = await call(endpoint, fixture.reportId, endpoint.body(fixture));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject(endpoint.succeeds);
    const after = await stateOf(fixture);
    expect(after.report.status).not.toBe("pending");
    expect(after.report.resolvedByUserId).toBe(moderatorId);
  });

  it("answers 404 to a moderator asking about a report that does not exist", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(endpoint, 2_000_000_000, endpoint.body(NO_FIXTURE));

    expect(response.status).toBe(404);
  });

  it("answers 400 to a moderator whose report id is not an id", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    for (const bad of ["abc", "0", "-1", "1.5"]) {
      expect((await call(endpoint, bad, endpoint.body(NO_FIXTURE))).status, bad).toBe(400);
    }
  });

  it("checks the role before it looks at the report id", async () => {
    authMock.mockResolvedValue({ user: { id: "someone", role: "user" } });

    expect((await call(endpoint, "abc", endpoint.body(NO_FIXTURE))).status).toBe(403);
  });
});

describe("POST /api/moderation/reports/[id]/pull — body", () => {
  const pullEndpoint = ENDPOINTS.find((endpoint) => endpoint.name === "pull")!;

  it("answers 400 to a moderator whose body has no valid target status, and changes nothing", async () => {
    const fixture = await createFixture();
    const before = await stateOf(fixture);
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    for (const body of [{}, { status: "active" }, { status: "draft" }, { status: 1 }, null, "retired"]) {
      const response = await call(pullEndpoint, fixture.reportId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(await stateOf(fixture)).toEqual(before);
  });

  it("answers 400 to a body that is not JSON", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    const request = new Request("http://localhost/api/moderation/reports/1/pull", {
      method: "POST",
      body: "not json",
    });

    const response = await pull(request, { params: Promise.resolve({ id: String(fixture.reportId) }) });

    expect(response.status).toBe(400);
  });

  it("retires the question when asked to, and answers what it closed", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "admin" } });

    const response = await call(pullEndpoint, fixture.reportId, { status: "retired" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "resolved",
      closedReportIds: [fixture.reportId],
    });
    expect((await stateOf(fixture)).question.status).toBe("retired");
  });

  it("answers already_in_status, and leaves the report pending, when the question is there already", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    await call(pullEndpoint, fixture.reportId, { status: "quarantined" });
    const second = await createReport({ questionId: fixture.questionId, type: "bad_clue" });

    const response = await call(pullEndpoint, second.reportId, { status: "quarantined" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "already_in_status", currentStatus: "quarantined" });
    const [row] = await db.select().from(questionReports).where(eq(questionReports.id, second.reportId));
    expect(row.status).toBe("pending");
  });
});

describe("POST /api/moderation/reports/[id]/add-answer — source", () => {
  const addEndpoint = ENDPOINTS.find((endpoint) => endpoint.name === "add-answer")!;

  it("answers 400 to a moderator whose body names no valid source, and changes nothing", async () => {
    const fixture = await createFixture();
    const before = await stateOf(fixture);
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    for (const body of [
      {},
      null,
      "typed",
      { source: "nonsense" },
      { source: "rejected" },
      { source: "rejected", normalizedAnswer: "" },
      { source: "rejected", normalizedAnswer: 5 },
    ]) {
      const response = await call(addEndpoint, fixture.reportId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(await stateOf(fixture)).toEqual(before);
  });

  it("answers 400 to a body that is not JSON", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    const request = new Request("http://localhost/api/moderation/reports/1/add-answer", {
      method: "POST",
      body: "not json",
    });

    const response = await addAnswer(request, { params: Promise.resolve({ id: String(fixture.reportId) }) });

    expect(response.status).toBe(400);
  });

  it("adds the typed answer, and answers what it added", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(addEndpoint, fixture.reportId, { source: "typed" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "resolved", answerText: "zeytinyağı" });
    expect((await stateOf(fixture)).answerCount).toBe(2);
  });

  it("adds a rejected answer as the spelling players typed", async () => {
    const fixture = await createFixture();
    await addRejectedAnswer(fixture.questionId, "Çekiç", 7);
    await createWrongAnswer(fixture.questionId, "z", "Çekiç");
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "admin" } });

    const response = await call(addEndpoint, fixture.reportId, { source: "rejected", normalizedAnswer: "cekic" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "resolved", answerText: "Çekiç" });
  });

  it("answers already_accepted with 200, and leaves the report pending, for an answer the question already accepts", async () => {
    const fixture = await createFixture();
    const same = await createReport({
      questionId: fixture.questionId,
      type: "wrong_answer",
      userTypedAnswer: "Zeytin",
    });
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(addEndpoint, same.reportId, { source: "typed" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "already_accepted" });
    const [row] = await db.select().from(questionReports).where(eq(questionReports.id, same.reportId));
    expect(row.status).toBe("pending");
  });

  it("answers unknown_rejected_answer with 200 and changes nothing for a rejected answer the question does not have", async () => {
    const fixture = await createFixture();
    const before = await stateOf(fixture);
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(addEndpoint, fixture.reportId, { source: "rejected", normalizedAnswer: "nothing" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "unknown_rejected_answer" });
    expect(await stateOf(fixture)).toEqual(before);
  });
});

describe("the matrix covers every endpoint that exists", () => {
  it("has one entry for each route folder under app/api/moderation/reports/[id]", () => {
    const folders = readdirSync("app/api/moderation/reports/[id]").filter((entry) =>
      statSync(join("app/api/moderation/reports/[id]", entry)).isDirectory(),
    );

    expect(ENDPOINTS.map((endpoint) => endpoint.name).sort()).toEqual(folders.sort());
  });
});

describe("double submission through the endpoints", () => {
  const asModerator = async () =>
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

  it.each(ENDPOINTS)("$name: sending the same request twice counts once", async (endpoint) => {
    const fixture = await createFixture();
    await asModerator();

    const first = await call(endpoint, fixture.reportId, endpoint.body(fixture));
    const second = await call(endpoint, fixture.reportId, endpoint.body(fixture));

    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ status: "resolved" });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "already_resolved" });
    const after = await stateOf(fixture);
    expect(after.reporter).toEqual({ resolved: 1, accurate: endpoint.accurate });
    expect(after.revisionCount).toBe(endpoint.revisions);
  });

  it.each(ENDPOINTS)("$name: ten simultaneous requests count once", async (endpoint) => {
    const fixture = await createFixture();
    await asModerator();

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => call(endpoint, fixture.reportId, endpoint.body(fixture))),
    );

    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
    expect(bodies.filter((body) => body.status === "resolved")).toHaveLength(1);
    expect(bodies.filter((body) => body.status === "already_resolved")).toHaveLength(9);
    const after = await stateOf(fixture);
    expect(after.reporter).toEqual({ resolved: 1, accurate: endpoint.accurate });
    expect(after.revisionCount).toBe(endpoint.revisions);
  });
});

describe("re-adding an answer through the endpoint", () => {
  const addEndpoint = ENDPOINTS.find((endpoint) => endpoint.name === "add-answer")!;

  it("gives no error and writes no second revision when the answer is already accepted", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    await call(addEndpoint, fixture.reportId, { source: "typed" });
    const again = await createReport({
      questionId: fixture.questionId,
      type: "wrong_answer",
      userTypedAnswer: "ZEYTİNYAĞI",
    });
    const before = await stateOf(fixture);

    const response = await call(addEndpoint, again.reportId, { source: "typed" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "already_accepted" });
    const after = await stateOf(fixture);
    expect(after.revisionCount).toBe(1);
    expect(after).toEqual(before);
    const [row] = await db.select().from(questionReports).where(eq(questionReports.id, again.reportId));
    expect(row.status).toBe("pending");
  });

  it("does the same for a rejected answer that has been accepted since", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    await addRejectedAnswer(fixture.questionId, "zeytinyağı", 6);
    await call(addEndpoint, fixture.reportId, { source: "typed" });
    const again = await createReport({ questionId: fixture.questionId, type: "bad_clue" });
    const before = await stateOf(fixture);

    const response = await call(addEndpoint, again.reportId, {
      source: "rejected",
      normalizedAnswer: "zeytinyagi",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "already_accepted" });
    expect(await stateOf(fixture)).toEqual(before);
  });
});

describe("rejecting through the endpoint", () => {
  const rejectEndpoint = ENDPOINTS.find((endpoint) => endpoint.name === "reject")!;

  it("does not change the question, its answers or its revisions", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
    const before = await stateOf(fixture);

    const response = await call(rejectEndpoint, fixture.reportId, {});

    expect(response.status).toBe(200);
    const after = await stateOf(fixture);
    expect(after.question).toEqual(before.question);
    expect(after.answerCount).toBe(before.answerCount);
    expect(after.revisionCount).toBe(0);
    expect(after.report.status).toBe("rejected");
    expect(after.reporter).toEqual({ resolved: 1, accurate: 0 });
  });
});

describe("POST /api/moderation/reports/[id]/pull — the confirmed count", () => {
  const pullEndpoint = ENDPOINTS.find((endpoint) => endpoint.name === "pull")!;

  it("answers 400 to an expectedCloseCount that is not a positive integer, and changes nothing", async () => {
    const fixture = await createFixture();
    const before = await stateOf(fixture);
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    for (const expectedCloseCount of [0, -1, 1.5, "1", null, true, [1], {}]) {
      const response = await call(pullEndpoint, fixture.reportId, {
        status: "quarantined",
        expectedCloseCount,
      });
      expect(response.status, JSON.stringify(expectedCloseCount)).toBe(400);
    }
    expect(await stateOf(fixture)).toEqual(before);
  });

  it("pulls when the count it is sent is the count that closes", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(pullEndpoint, fixture.reportId, {
      status: "quarantined",
      expectedCloseCount: 1,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "resolved",
      closedReportIds: [fixture.reportId],
    });
  });

  it("answers close_count_changed with 200, and resolves nothing, when the count is not the one that would close", async () => {
    const fixture = await createFixture();
    await createReport({ questionId: fixture.questionId, type: "bad_clue" });
    const before = await stateOf(fixture);
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(pullEndpoint, fixture.reportId, {
      status: "quarantined",
      expectedCloseCount: 1,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "close_count_changed", closeCount: 2 });
    expect(await stateOf(fixture)).toEqual(before);
  });

  it("still pulls when no count is sent", async () => {
    const fixture = await createFixture();
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    const response = await call(pullEndpoint, fixture.reportId, { status: "retired" });

    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("resolved");
  });
});
