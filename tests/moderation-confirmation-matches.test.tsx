// Imports the route handlers, which reach the database: the guard must come first
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({ auth: vi.fn() }));

import { POST as addAnswerRoute } from "../app/api/moderation/reports/[id]/add-answer/route";
import { POST as pullRoute } from "../app/api/moderation/reports/[id]/pull/route";
import { QuestionDetailView } from "../app/moderation/questions/[id]/question-detail";
import { ReportActions } from "../app/moderation/questions/[id]/report-actions";
import { ReportActionsView, type ReportActionsViewProps } from "../app/moderation/questions/[id]/report-actions-view";
import { auth } from "../auth";
import { acceptedAnswers, questionReports } from "../db/schema";
import { db } from "../lib/db";
import { getQuestionDetail } from "../lib/moderation-question";
import { createResolveFlow, type ResolveFlowState } from "../lib/resolve-flow";
import type { ResolveAction, SubmitResolveResult } from "../lib/submit-resolve";
import {
  addRejectedAnswer,
  cleanupFixtures,
  createQuestion,
  createReport,
  createUser,
  createWrongAnswer,
  warmPool,
} from "./support/db-fixtures";
import { buttonLabelled, byTag, findAll, findOne, handler, textOf } from "./support/element-tree";

/**
 * What the confirmation says is what happens. Over the real data path: the
 * detail query feeds the detail view, which feeds the panel the moderator sees;
 * the real endpoints then do the work and the rows are counted.
 */

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const ROUTES = { "add-answer": addAnswerRoute, pull: pullRoute } as const;

async function viaRoute(reportId: number, action: ResolveAction, body: unknown): Promise<SubmitResolveResult> {
  if (action === "reject") throw new Error("not used here");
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

/** The panel for one report exactly as the detail screen builds it from the database. */
async function realPanel(questionId: number, reportId: number) {
  const detail = await getQuestionDetail(questionId);
  const tree = QuestionDetailView({ detail: detail! });
  const [actions] = findAll(tree, (el) => el.type === ReportActions && el.props.reportId === reportId);
  const props = actions.props as unknown as Pick<
    ReportActionsViewProps,
    "question" | "pendingCount" | "typedAnswer" | "rejectedAnswers"
  >;

  let state: ResolveFlowState = { busy: false, confirming: null, lastResult: null };
  const submitted: { action: ResolveAction; body: unknown }[] = [];
  const flow = createResolveFlow(
    {
      submit: (action, body) => {
        submitted.push({ action, body });
        return viaRoute(reportId, action, body);
      },
    },
    (next) => {
      state = next;
    },
  );
  const render = () => ReportActionsView({ state, flow, ...props });
  const click = (label: string) => handler(findOne(render(), buttonLabelled(label)), "onClick")();
  const confirm = () => handler(findOne(render(), buttonLabelled("Onayla")), "onClick")();
  const panelText = () => textOf(findAll(render(), (el) => el.props["aria-label"] === "Onay")[0]);
  const exactText = () => textOf(findAll(render(), byTag("code"))[0]);
  return { props, click, confirm, panelText, exactText, submitted };
}

const TYPES = ["bad_clue", "wrong_answer", "inappropriate", "alt_answer_valid"] as const;

/** `n` pending reports on a fresh question, plus settled ones that must not be counted. */
async function questionWithPending(n: number, settled = 2) {
  const q = await createQuestion("z");
  const pending = [];
  for (let i = 0; i < n; i++) pending.push(await createReport({ questionId: q, type: TYPES[i % TYPES.length] }));
  for (let i = 0; i < settled; i++) {
    await createReport({ questionId: q, type: TYPES[i % TYPES.length], status: i % 2 ? "rejected" : "applied" });
  }
  return { q, pending };
}

const closedCount = async (questionId: number) =>
  (await db.select().from(questionReports).where(eq(questionReports.questionId, questionId))).filter(
    (r) => r.status === "applied" && r.resolvedAt !== null,
  ).length;

beforeAll(warmPool);
beforeEach(async () => {
  authMock.mockReset();
  authMock.mockResolvedValue({ user: { id: await createUser(), role: "moderator" } });
});
afterEach(cleanupFixtures);

describe("nothing is sent before Onayla", () => {
  it("opening the pull confirmation sends nothing and changes no row", async () => {
    const { q, pending } = await questionWithPending(3);
    const p = await realPanel(q, pending[0].reportId);
    const before = await closedCount(q);

    p.click("Soruyu karantinaya al");

    expect(p.submitted).toEqual([]);
    expect(await closedCount(q)).toBe(before);
    const rows = await db.select().from(questionReports).where(eq(questionReports.questionId, q));
    expect(rows.filter((r) => r.status === "pending")).toHaveLength(3);
  });

  it("opening the add-answer confirmation sends nothing and adds nothing", async () => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, userTypedAnswer: "bahar" });
    const p = await realPanel(q, r.reportId);

    p.click("“bahar” (oyuncunun yazdığı)");

    expect(p.submitted).toEqual([]);
    expect(await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, q))).toHaveLength(1);
  });
});

describe("the number in the pull confirmation is the number that closes", () => {
  it.each([1, 2, 3, 4])("%i pending: the text says %i, and exactly %i reports close", async (n) => {
    const { q, pending } = await questionWithPending(n);
    const p = await realPanel(q, pending[0].reportId);

    p.click("Soruyu emekli et");
    const said = Number(/(\d+) bekleyen şikâyet kapanacak/.exec(p.panelText())?.[1]);
    const before = await closedCount(q);
    await p.confirm();

    expect(said).toBe(n);
    expect(await closedCount(q)).toBe(before + n);
    // ... and what the server reports having closed is the same number.
    const rows = await db.select().from(questionReports).where(eq(questionReports.questionId, q));
    expect(rows.filter((r) => pending.some((x) => x.reportId === r.id) && r.status === "applied")).toHaveLength(said);
    expect(rows.filter((r) => r.status === "pending")).toHaveLength(0);
  });

  it("does not count reports that are already settled, so 3 pending among 5 says 3", async () => {
    const { q, pending } = await questionWithPending(3, 4);
    const p = await realPanel(q, pending[1].reportId);

    p.click("Soruyu karantinaya al");

    expect(p.panelText()).toContain("3 bekleyen şikâyet kapanacak");
  });

  it("says the same number whichever pending report the pull starts from", async () => {
    const { q, pending } = await questionWithPending(3);

    for (const { reportId } of pending) {
      const p = await realPanel(q, reportId);
      p.click("Soruyu karantinaya al");

      expect(p.panelText(), String(reportId)).toContain("3 bekleyen şikâyet kapanacak");
    }
  });

  it("sends the number it showed, and the server closes that many", async () => {
    const { q, pending } = await questionWithPending(3);
    const p = await realPanel(q, pending[2].reportId);

    p.click("Soruyu emekli et");
    await p.confirm();

    expect(p.submitted).toEqual([
      { action: "pull", body: { status: "retired", expectedCloseCount: 3 } },
    ]);
  });

  it("names the same status the question ends up in", async () => {
    const { q, pending } = await questionWithPending(2);
    const p = await realPanel(q, pending[0].reportId);

    p.click("Soruyu emekli et");
    const named = /“(Karantinada|Emekli)” durumuna/.exec(p.panelText())?.[1];
    await p.confirm();

    const detail = await getQuestionDetail(q);
    expect(named).toBe("Emekli");
    expect(detail?.question.status).toBe("retired");
  });
});

describe("the text in the add-answer confirmation is the text that is stored", () => {
  async function storedTexts(questionId: number) {
    return (await db.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId)))
      .filter((a) => a.origin === "moderator")
      .map((a) => a.answerText);
  }

  it("typed answer: the text shown, trimmed, is what is written", async () => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, userTypedAnswer: "  Zeytin  Yağı  " });
    const p = await realPanel(q, r.reportId);

    p.click("“  Zeytin  Yağı  ” (oyuncunun yazdığı)");
    const shown = p.exactText();
    await p.confirm();

    expect(shown).toBe("Zeytin  Yağı");
    expect(await storedTexts(q)).toEqual([shown]);
  });

  it("rejected answer: the spelling players typed most often is shown and is what is written", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "Çekiç", 8);
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "cekic");
    const r = await createReport({ questionId: q });
    const p = await realPanel(q, r.reportId);

    p.click("“Çekiç” (8 kez reddedildi)");
    const shown = p.exactText();
    await p.confirm();

    expect(shown).toBe("Çekiç");
    expect(await storedTexts(q)).toEqual([shown]);
  });

  it("rejected answer with no raw spelling left: the normalized text is shown and written", async () => {
    const q = await createQuestion("z");
    await addRejectedAnswer(q, "kurek", 6);
    const r = await createReport({ questionId: q });
    const p = await realPanel(q, r.reportId);

    p.click("“kurek” (6 kez reddedildi)");
    const shown = p.exactText();
    await p.confirm();

    expect(shown).toBe("kurek");
    expect(await storedTexts(q)).toEqual([shown]);
  });

  it("sends only the source: the text shown is for reading, the server writes its own", async () => {
    const q = await createQuestion("z");
    const r = await createReport({ questionId: q, userTypedAnswer: "bahar" });
    const p = await realPanel(q, r.reportId);

    p.click("“bahar” (oyuncunun yazdığı)");
    await p.confirm();

    expect(p.submitted).toEqual([{ action: "add-answer", body: { source: "typed" } }]);
  });
});
