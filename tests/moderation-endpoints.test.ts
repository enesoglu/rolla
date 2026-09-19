// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { POST as reject } from "../app/api/moderasyon/reports/[id]/reject/route";
import { auth } from "../auth";
import { questionReports, questionRevisions, questions, users } from "../db/schema";
import { db } from "../lib/db";
import {
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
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
};

const ENDPOINTS: Endpoint[] = [
  { name: "reject", handler: reject, body: () => ({}), succeeds: { status: "resolved" } },
];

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
  const request = new Request(`http://localhost/api/moderasyon/reports/${reportId}/${endpoint.name}`, {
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
  return { report, question, reporter, revisionCount: revisions.length };
}

describe.each(ENDPOINTS)("POST /api/moderasyon/reports/[id]/$name", (endpoint) => {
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

    const response = await call(endpoint, 2_000_000_000, {});

    expect(response.status).toBe(404);
  });

  it("answers 400 to a moderator whose report id is not an id", async () => {
    authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });

    for (const bad of ["abc", "0", "-1", "1.5"]) {
      expect((await call(endpoint, bad, {})).status, bad).toBe(400);
    }
  });

  it("checks the role before it looks at the report id", async () => {
    authMock.mockResolvedValue({ user: { id: "someone", role: "user" } });

    expect((await call(endpoint, "abc", {})).status).toBe(403);
  });
});
