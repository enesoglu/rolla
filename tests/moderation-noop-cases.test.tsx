// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { POST as addAnswerRoute } from "../app/api/moderation/reports/[id]/add-answer/route";
import { POST as pullRoute } from "../app/api/moderation/reports/[id]/pull/route";
import { POST as rejectRoute } from "../app/api/moderation/reports/[id]/reject/route";
import { ReportActionsView } from "../app/moderation/questions/[id]/report-actions-view";
import { auth } from "../auth";
import { acceptedAnswers, questionReports, questionRevisions, questions, users } from "../db/schema";
import { db } from "../lib/db";
import type { DetailRejectedAnswer } from "../lib/moderation-question";
import { createResolveFlow, type ResolveFlowState } from "../lib/resolve-flow";
import type { ResolveAction, SubmitResolveResult } from "../lib/submit-resolve";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  warmPool,
} from "./support/db-fixtures";
import { buttonLabelled, findOne, handler, textOf } from "./support/element-tree";

/**
 * The cases where nothing should be resolved — an answer that is already
 * accepted, a question already in the requested status, a report someone else
 * settled, a count that changed — behave exactly as they did before there was a
 * confirmation step. Checked from the click to the database: the real view and
 * flow, the real route handlers, the real rows. Nothing is resolved, and the
 * moderator is told why.
 */

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;

const ROUTES = { "add-answer": addAnswerRoute, pull: pullRoute, reject: rejectRoute } as const;

/** What the client's submitResolve does with the answer, with the route handler as the "network". */
async function viaRoute(reportId: number, action: ResolveAction, body: unknown): Promise<SubmitResolveResult> {
  const request = new Request(`http://localhost/api/moderation/reports/${reportId}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await ROUTES[action](request, { params: Promise.resolve({ id: String(reportId) }) });
  return response.ok
    ? { ok: true, response: await response.json() }
    : { ok: false, reason: "http", status: response.status };
}

const IDLE: ResolveFlowState = { busy: false, confirming: null, lastResult: null };

/** The moderator's panel for one report, wired to the real routes. */
function panelFor(
  reportId: number,
  props: { pendingCount: number; typedAnswer?: string | null; rejectedAnswers?: DetailRejectedAnswer[] },
) {
  let state: ResolveFlowState = IDLE;
  const flow = createResolveFlow({ submit: (action, body) => viaRoute(reportId, action, body) }, (next) => {
    state = next;
  });
  const render = () =>
    ReportActionsView({
      state,
      flow,
      question: { locale: "tr", letter: "z", clue: "test clue" },
      pendingCount: props.pendingCount,
      typedAnswer: props.typedAnswer ?? null,
      rejectedAnswers: props.rejectedAnswers ?? [],
    });
  const click = (label: string) => handler(findOne(render(), buttonLabelled(label)), "onClick")();
  /** Click the button, confirm, and wait for the answer. */
  const clickAndConfirm = async (label: string) => {
    click(label);
    await handler(findOne(render(), buttonLabelled("Onayla")), "onClick")();
  };
  return { render, click, clickAndConfirm, text: () => textOf(render()) };
}

/** Everything the no-op cases must leave alone. */
async function snapshot(questionId: number, reporterIds: string[], reportIds: number[]) {
  const [question] = await db.select().from(questions).where(eq(questions.id, questionId));
  const answers = await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId));
  const revisions = await db.select().from(questionRevisions).where(eq(questionRevisions.questionId, questionId));
  const reports = [];
  for (const id of reportIds) {
    const [row] = await db.select().from(questionReports).where(eq(questionReports.id, id));
    reports.push(row);
  }
  const reporters = [];
  for (const id of reporterIds) {
    const [row] = await db
      .select({ resolved: users.reportsResolved, accurate: users.reportsAccurate })
      .from(users)
      .where(eq(users.id, id));
    reporters.push(row);
  }
  return { question, answers, revisionCount: revisions.length, reports, reporters };
}

beforeAll(warmPool);
beforeEach(async () => {
  authMock.mockReset();
  authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
});
afterEach(cleanupFixtures);

describe("an answer that is already accepted, behind the confirmation", () => {
  it("typed answer: nothing is resolved, and the moderator is told why", async () => {
    const q = await createQuestion("z");
    // "Zeytin" normalizes to the fixture's seed answer.
    const r = await createReport({ questionId: q, userTypedAnswer: "Zeytin" });
    const before = await snapshot(q, [r.userId], [r.reportId]);
    const panel = panelFor(r.reportId, { pendingCount: 1, typedAnswer: "Zeytin" });

    await panel.clickAndConfirm("“Zeytin” (oyuncunun yazdığı)");

    expect(panel.text()).toContain("Bu cevap zaten kabul ediliyor");
    expect(panel.text()).toContain("Şikâyet açık kaldı");
    expect(panel.text()).not.toContain("sonuçlandırıldı");
    expect(await snapshot(q, [r.userId], [r.reportId])).toEqual(before);
    expect(before.reports[0].status).toBe("pending");
  });

  it("rejected answer that has been accepted since: nothing is resolved, and the moderator is told why", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "zeytin", 6);
    const r = await createReport({ questionId: q });
    const before = await snapshot(q, [r.userId], [r.reportId]);
    const panel = panelFor(r.reportId, {
      pendingCount: 1,
      rejectedAnswers: [{ normalizedAnswer: "zeytin", displayText: "zeytin", count: 6 }],
    });

    await panel.clickAndConfirm("“zeytin” (6 kez reddedildi)");

    expect(panel.text()).toContain("Bu cevap zaten kabul ediliyor");
    expect(await snapshot(q, [r.userId], [r.reportId])).toEqual(before);
  });

  it("gives no error and writes no second revision when the same answer is added twice through the panel", async () => {
    const q = await createQuestion("z");
    const first = await createReport({ questionId: q, type: "alt_answer_valid", userTypedAnswer: "bahar" });
    const second = await createReport({ questionId: q, type: "wrong_answer", userTypedAnswer: "Bahar" });

    await panelFor(first.reportId, { pendingCount: 2, typedAnswer: "bahar" }).clickAndConfirm(
      "“bahar” (oyuncunun yazdığı)",
    );
    const afterFirst = await snapshot(q, [second.userId], [second.reportId]);
    const panel = panelFor(second.reportId, { pendingCount: 1, typedAnswer: "Bahar" });
    await panel.clickAndConfirm("“Bahar” (oyuncunun yazdığı)");

    expect(panel.text()).toContain("Bu cevap zaten kabul ediliyor");
    expect(afterFirst.revisionCount).toBe(1);
    expect(await snapshot(q, [second.userId], [second.reportId])).toEqual(afterFirst);
  });
});

describe("a question that is already in the requested status, behind the confirmation", () => {
  it("nothing is resolved, and the moderator is told which status it is in", async () => {
    const q = await createQuestion("z");
    await db.update(questions).set({ status: "quarantined" }).where(eq(questions.id, q));
    const a = await createReport({ questionId: q, type: "bad_clue" });
    const b = await createReport({ questionId: q, type: "wrong_answer" });
    const before = await snapshot(q, [a.userId, b.userId], [a.reportId, b.reportId]);
    const panel = panelFor(a.reportId, { pendingCount: 2 });

    await panel.clickAndConfirm("Soruyu karantinaya al");

    expect(panel.text()).toContain("Soru zaten “Karantinada” durumunda");
    expect(panel.text()).toContain("Şikâyet açık kaldı");
    expect(panel.text()).not.toContain("sonuçlandırıldı");
    expect(await snapshot(q, [a.userId, b.userId], [a.reportId, b.reportId])).toEqual(before);
    expect(before.reports.map((r) => r.status)).toEqual(["pending", "pending"]);
  });

  it("says it is in that status even when the count on the page was out of date", async () => {
    const q = await createQuestion("z");
    await db.update(questions).set({ status: "retired" }).where(eq(questions.id, q));
    const a = await createReport({ questionId: q, type: "bad_clue" });
    await createReport({ questionId: q, type: "wrong_answer" });
    const panel = panelFor(a.reportId, { pendingCount: 5 });

    await panel.clickAndConfirm("Soruyu emekli et");

    expect(panel.text()).toContain("Soru zaten “Emekli” durumunda");
    expect(panel.text()).not.toContain("sayısı değişti");
  });
});

describe("a report someone else has already settled, behind the confirmation", () => {
  it.each(["Reddet", "Soruyu emekli et", "“bahar” (oyuncunun yazdığı)"] as const)(
    "%s: nothing changes, and the moderator is told it was settled",
    async (label) => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, status: "rejected", userTypedAnswer: "bahar" });
    const before = await snapshot(q, [r.userId], [r.reportId]);
    const panel = panelFor(r.reportId, { pendingCount: 1, typedAnswer: "bahar" });

    if (label === "Reddet") await handler(findOne(panel.render(), buttonLabelled(label)), "onClick")();
    else await panel.clickAndConfirm(label);

    expect(panel.text()).toContain("Bu şikâyet zaten sonuçlandırılmış");
    expect(await snapshot(q, [r.userId], [r.reportId])).toEqual(before);
    },
  );
});

describe("a pending count that changed since the page loaded, behind the confirmation", () => {
  it("resolves nothing, and tells the moderator the real number", async () => {
    const q = await createQuestion("z");
    const a = await createReport({ questionId: q, type: "bad_clue" });
    const b = await createReport({ questionId: q, type: "wrong_answer" });
    const c = await createReport({ questionId: q, type: "inappropriate" });
    const before = await snapshot(q, [a.userId, b.userId, c.userId], [a.reportId, b.reportId, c.reportId]);
    // The page said 2 and was confirmed; a third report has arrived since.
    const panel = panelFor(a.reportId, { pendingCount: 2 });

    await panel.clickAndConfirm("Soruyu karantinaya al");

    expect(panel.text()).toContain("(şimdi 3)");
    expect(panel.text()).toContain("Hiçbir şikâyet sonuçlanmadı");
    expect(await snapshot(q, [a.userId, b.userId, c.userId], [a.reportId, b.reportId, c.reportId])).toEqual(before);
  });
});
