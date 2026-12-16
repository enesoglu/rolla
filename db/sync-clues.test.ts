// Touches the database: refuses to run unless DATABASE_URL targets localhost.
// Must be imported before any DB-touching module (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Used only for the compile-time @ts-expect-error guard below.
import { db as sharedDb } from "../lib/db";
import type { DbExecutor } from "../lib/db-executor";
import { acceptedAnswers, questionRevisions, questions } from "./schema";
import { normalizeAnswer } from "./normalize";
import { syncClues, type ClueFile, type SyncTx } from "./sync-clues";
import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";

let tw: ThrowawayDb;

beforeAll(async () => {
  tw = await createThrowawayDatabase("clues");
});

afterAll(async () => {
  await tw.drop();
});

class AlwaysRollback extends Error {}

async function rolledBack<T>(work: (tx: SyncTx) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await tw.db.transaction(async (tx) => {
      value = await work(tx);
      throw new AlwaysRollback();
    });
  } catch (error) {
    if (!(error instanceof AlwaysRollback)) throw error;
  }
  return value as T;
}

type Scenario = {
  qA: number;
  qB: number;
  qC: number;
  qD: number;
  qE1: number;
  qE2: number;
  qF: number;
  qG: number;
  qY: number;
  qZ: number;
  keptAnswerId: number;
  modAnswerId: number;
};

async function plantScenario(executor: DbExecutor): Promise<Scenario> {
  const [qA] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "a",
      clue: "old text",
      difficulty: 2,
      style: "plain",
      status: "active",
      difficultySource: "estimate",
      sourceEntryId: 101,
    })
    .returning({ id: questions.id });
  const [qB] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "b",
      clue: "moderator clue",
      difficulty: 2,
      style: "plain",
      status: "active",
      difficultySource: "estimate",
      sourceEntryId: 102,
    })
    .returning({ id: questions.id });
  const [qC] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "c",
      clue: "play clue",
      difficulty: 2,
      style: "plain",
      status: "active",
      difficultySource: "play",
      sourceEntryId: 103,
    })
    .returning({ id: questions.id });
  const [qD] = await executor
    .insert(questions)
    .values({
      locale: "tr",
      letter: "d",
      clue: "reverted clue",
      difficulty: 2,
      status: "active",
      sourceEntryId: 104,
    })
    .returning({ id: questions.id });
  const [qE1] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "e", clue: "dup one", sourceEntryId: 105 })
    .returning({ id: questions.id });
  const [qE2] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "e", clue: "dup two", sourceEntryId: 105 })
    .returning({ id: questions.id });
  const [qF] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "f", clue: "skip clue", sourceEntryId: 106 })
    .returning({ id: questions.id });
  const [qG] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "g", clue: "letter clue", sourceEntryId: 107 })
    .returning({ id: questions.id });
  const [qY] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "y", clue: "y style", style: "plain", sourceEntryId: 112 })
    .returning({ id: questions.id });
  const [qZ] = await executor
    .insert(questions)
    .values({ locale: "tr", letter: "z", clue: "bad difficulty", sourceEntryId: 110 })
    .returning({ id: questions.id });

  const [keptAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: qA.id,
      answerText: "old answer",
      normalizedAnswer: normalizeAnswer("old answer"),
      isCanonical: true,
      origin: "seed",
    })
    .returning({ id: acceptedAnswers.id });
  await executor.insert(acceptedAnswers).values({
    questionId: qA.id,
    answerText: "removed answer",
    normalizedAnswer: normalizeAnswer("removed answer"),
    origin: "seed",
  });
  const [modAnswer] = await executor
    .insert(acceptedAnswers)
    .values({
      questionId: qA.id,
      answerText: "mod answer",
      normalizedAnswer: normalizeAnswer("mod answer"),
      origin: "moderator",
    })
    .returning({ id: acceptedAnswers.id });
  await executor.insert(acceptedAnswers).values({
    questionId: qB.id,
    answerText: "old b answer",
    normalizedAnswer: normalizeAnswer("old b answer"),
    isCanonical: true,
    origin: "seed",
  });
  await executor.insert(acceptedAnswers).values({
    questionId: qC.id,
    answerText: "c answer",
    normalizedAnswer: normalizeAnswer("c answer"),
    isCanonical: true,
    origin: "seed",
  });

  await executor.insert(questionRevisions).values([
    { questionId: qB.id, type: "clue_edited", before: { clue: "old b" }, after: { clue: "moderator clue" } },
    { questionId: qB.id, type: "difficulty_changed", before: { difficulty: 2 }, after: { difficulty: 3 } },
    {
      questionId: qD.id,
      type: "clue_edited",
      before: { clue: "older" },
      after: { clue: "reverted clue" },
      revertedAt: new Date("2030-06-02T00:00:00Z"),
    },
  ]);

  return {
    qA: qA.id,
    qB: qB.id,
    qC: qC.id,
    qD: qD.id,
    qE1: qE1.id,
    qE2: qE2.id,
    qF: qF.id,
    qG: qG.id,
    qY: qY.id,
    qZ: qZ.id,
    keptAnswerId: keptAnswer.id,
    modAnswerId: modAnswer.id,
  };
}

const TR_FILE: ClueFile = {
  path: "tr-fixture.jsonl",
  rows: [
    {
      letter: "a",
      clue: "new text",
      accepted: ["new answer", "OLD ANSWER", "mod answer"],
      difficulty: 3,
      style: "playful",
      source_entry_id: 101,
    },
    {
      letter: "b",
      clue: "file b clue",
      accepted: ["new b answer"],
      difficulty: 1,
      style: "playful",
      source_entry_id: 102,
    },
    { letter: "c", clue: "new c clue", accepted: ["c answer"], difficulty: 1, source_entry_id: 103 },
    { letter: "d", clue: "new d clue", accepted: ["d answer"], source_entry_id: 104 },
    { letter: "e", clue: "dup", accepted: ["e answer"], source_entry_id: 105 },
    { letter: "f", skip: true, source_entry_id: 106 },
    { letter: "h", clue: "letter shift", accepted: ["g answer"], source_entry_id: 107 },
    { letter: "y", clue: "new question", accepted: ["y answer"], source_entry_id: 999 },
    { letter: "z", clue: "new z clue", accepted: ["z answer"], difficulty: 9, source_entry_id: 110 },
    {
      letter: "y",
      clue: "new y clue",
      accepted: ["y answer"],
      style: "playfull" as unknown as "plain" | "playful",
      source_entry_id: 112,
    },
  ],
};

describe("db/sync-clues — syncClues", () => {
  it("applies all sync rules in one transaction, protects guarded fields, and returns a summary", async () => {
    await rolledBack(async (tx) => {
      const f = await plantScenario(tx);
      const summary = await syncClues(tx, { locale: "tr", files: [TR_FILE] });

      expect(summary.database).toBe(tw.name);
      expect(summary.locale).toBe("tr");
      expect(summary.rowsRead).toBe(10);
      expect(summary.rowsSkippedInFile).toBe(1);
      expect(summary.changes.clues).toEqual([
        { id: f.qA, letter: "a", before: "old text", after: "new text" },
        { id: f.qC, letter: "c", before: "play clue", after: "new c clue" },
        { id: f.qD, letter: "d", before: "reverted clue", after: "new d clue" },
      ]);
      expect(summary.changes.difficulty).toBe(1);
      expect(summary.changes.style).toBe(2);
      expect(summary.changes.answersAdded).toBe(3);
      expect(summary.changes.answersChanged).toBe(1);
      expect(summary.changes.answersRemoved).toBe(2);

      expect(summary.protectedFields).toEqual([
        {
          id: f.qB,
          letter: "b",
          clue: "moderator clue",
          field: "clue",
          before: "moderator clue",
          after: "file b clue",
          why: "moderator_revision",
          file: "tr-fixture.jsonl",
          line: 2,
        },
        {
          id: f.qB,
          letter: "b",
          clue: "moderator clue",
          field: "difficulty",
          before: 2,
          after: 1,
          why: "moderator_revision",
          file: "tr-fixture.jsonl",
          line: 2,
        },
        {
          id: f.qC,
          letter: "c",
          clue: "play clue",
          field: "difficulty",
          before: 2,
          after: 1,
          why: "difficulty_source_play",
          file: "tr-fixture.jsonl",
          line: 3,
        },
      ]);

      expect(summary.missing).toEqual([
        { file: "tr-fixture.jsonl", line: 8, sourceId: 999, letter: "y", clue: "new question" },
      ]);
      expect(summary.ambiguousSources).toEqual([
        { file: "tr-fixture.jsonl", line: 5, sourceId: 105, questionIds: [f.qE1, f.qE2] },
      ]);
      expect(summary.skippedExisting).toEqual([
        { id: f.qF, letter: "f", clue: "skip clue", file: "tr-fixture.jsonl", line: 6 },
      ]);
      expect(summary.problems.map((problem) => problem.line)).toEqual([7, 9, 10]);

      const [qA] = await tx.select().from(questions).where(eq(questions.id, f.qA));
      expect(qA).toMatchObject({
        id: f.qA,
        locale: "tr",
        letter: "a",
        clue: "new text",
        difficulty: 3,
        style: "playful",
        status: "active",
        sourceEntryId: 101,
      });

      const qAAnswers = await tx
        .select({ answerText: acceptedAnswers.answerText, origin: acceptedAnswers.origin, isCanonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qA))
        .orderBy(acceptedAnswers.id);
      expect(qAAnswers).toEqual([
        { answerText: "OLD ANSWER", origin: "seed", isCanonical: false },
        { answerText: "mod answer", origin: "moderator", isCanonical: false },
        { answerText: "new answer", origin: "seed", isCanonical: true },
      ]);
      const [keptRow] = await tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.keptAnswerId));
      expect(keptRow.answerText).toBe("OLD ANSWER");
      expect(keptRow.isCanonical).toBe(false);
      const [modRow] = await tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.modAnswerId));
      expect(modRow).toMatchObject({ answerText: "mod answer", origin: "moderator", isCanonical: false });

      const [qB] = await tx.select().from(questions).where(eq(questions.id, f.qB));
      expect(qB).toMatchObject({ clue: "moderator clue", difficulty: 2, style: "playful" });
      const qBAnswers = await tx
        .select({ answerText: acceptedAnswers.answerText, isCanonical: acceptedAnswers.isCanonical, origin: acceptedAnswers.origin })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, f.qB));
      expect(qBAnswers).toEqual([{ answerText: "new b answer", isCanonical: true, origin: "seed" }]);
      expect((await tx.select({ id: questionRevisions.id }).from(questionRevisions).where(eq(questionRevisions.questionId, f.qB))).length).toBe(2);

      const [qC] = await tx.select().from(questions).where(eq(questions.id, f.qC));
      expect(qC).toMatchObject({ clue: "new c clue", difficulty: 2, difficultySource: "play" });

      const [qD] = await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qD));
      expect(qD.clue).toBe("new d clue");

      for (const [id, clue] of [
        [f.qE1, "dup one"],
        [f.qE2, "dup two"],
        [f.qF, "skip clue"],
        [f.qG, "letter clue"],
        [f.qY, "y style"],
        [f.qZ, "bad difficulty"],
      ] as const) {
        expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, id)))[0].clue).toBe(clue);
      }
      const [qY] = await tx.select().from(questions).where(eq(questions.id, f.qY));
      expect(qY.style).toBe("plain");

      expect((await tx.select({ id: questions.id }).from(questions)).length).toBe(10);
    });

    expect(await tw.db.select({ id: questions.id }).from(questions)).toEqual([]);
  });

  it("reports zero changes on the second run while keeping review lists", async () => {
    await rolledBack(async (tx) => {
      const f = await plantScenario(tx);

      await syncClues(tx, { locale: "tr", files: [TR_FILE] });
      const second = await syncClues(tx, { locale: "tr", files: [TR_FILE] });

      expect(second.changes).toEqual({
        clues: [],
        difficulty: 0,
        style: 0,
        answersAdded: 0,
        answersChanged: 0,
        answersRemoved: 0,
      });

      expect(second.protectedFields.map((entry) => [entry.id, entry.field])).toEqual([
        [f.qB, "clue"],
        [f.qB, "difficulty"],
        [f.qC, "difficulty"],
      ]);
      expect(second.missing).toHaveLength(1);
      expect(second.ambiguousSources).toHaveLength(1);
      expect(second.skippedExisting).toHaveLength(1);
      expect(second.problems.map((problem) => problem.line)).toEqual([7, 9, 10]);
    });
  });

  it("isolates locale pools when matching source_entry_id", async () => {
    await rolledBack(async (tx) => {
      const [qEn] = await tx
        .insert(questions)
        .values({ locale: "en", letter: "a", clue: "english clue", status: "active", sourceEntryId: 108 })
        .returning({ id: questions.id });
      const [qTr] = await tx
        .insert(questions)
        .values({ locale: "tr", letter: "a", clue: "turkish clue", status: "active", sourceEntryId: 108 })
        .returning({ id: questions.id });

      const trRun = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "tr.jsonl", rows: [{ letter: "a", clue: "turkish new", accepted: ["tr"], source_entry_id: 108 }] }],
      });
      expect(trRun.changes.clues).toEqual([{ id: qTr.id, letter: "a", before: "turkish clue", after: "turkish new" }]);
      expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, qEn.id)))[0].clue).toBe("english clue");

      const enRun = await syncClues(tx, {
        locale: "en",
        files: [{ path: "en.jsonl", rows: [{ letter: "a", clue: "english clue v2", accepted: ["en"], source_entry_id: 108 }] }],
      });
      expect(enRun.changes.clues).toEqual([{ id: qEn.id, letter: "a", before: "english clue", after: "english clue v2" }]);
      expect((await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, qTr.id)))[0].clue).toBe("turkish new");
    });
  });

  async function plantQuestion(
    tx: SyncTx,
    answers: { text: string; canonical: boolean; origin: "seed" | "moderator" }[],
  ): Promise<number> {
    const [q] = await tx
      .insert(questions)
      .values({ letter: "a", clue: "clue", difficulty: 1, sourceEntryId: 501 })
      .returning({ id: questions.id });
    await tx.insert(acceptedAnswers).values(
      answers.map((answer) => ({
        questionId: q.id,
        answerText: answer.text,
        normalizedAnswer: normalizeAnswer(answer.text),
        isCanonical: answer.canonical,
        origin: answer.origin,
      })),
    );
    return q.id;
  }
  const row501 = { letter: "a", clue: "clue", difficulty: 1, source_entry_id: 501 };

  it("leaves answers unchanged and reports when canonical answer was added by a moderator", async () => {
    await rolledBack(async (tx) => {
      const questionId = await plantQuestion(tx, [
        { text: "primary", canonical: true, origin: "seed" },
        { text: "Candidate", canonical: false, origin: "moderator" },
      ]);
      const readRows = () =>
        tx.select().from(acceptedAnswers).where(eq(acceptedAnswers.questionId, questionId)).orderBy(acceptedAnswers.id);
      const before = await readRows();

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, accepted: ["candidate", "new", "primary"] }] }],
      });

      expect(await readRows()).toEqual(before);
      expect(summary.protectedFields).toEqual([
        expect.objectContaining({ id: questionId, field: "answers", before: "primary", after: "candidate", why: "answer_not_seed" }),
      ]);
    });
  });

  it("does not demote a non-seed canonical answer", async () => {
    await rolledBack(async (tx) => {
      const questionId = await plantQuestion(tx, [
        { text: "primary", canonical: false, origin: "seed" },
        { text: "candidate", canonical: true, origin: "moderator" },
      ]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, accepted: ["primary", "new"] }] }],
      });

      const rows = await tx
        .select({ text: acceptedAnswers.answerText, canonical: acceptedAnswers.isCanonical })
        .from(acceptedAnswers)
        .where(eq(acceptedAnswers.questionId, questionId))
        .orderBy(acceptedAnswers.id);
      expect(rows).toEqual([{ text: "primary", canonical: false }, { text: "candidate", canonical: true }]);
      expect(summary.protectedFields.map((field) => [field.field, field.before, field.after])).toEqual([
        ["answers", "candidate", "primary"],
      ]);
    });
  });

  it("lists rows whose first answer normalizes to empty without updating the question", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "primary", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [{ ...row501, clue: "new", accepted: ["!!", "primary"] }] }],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("rejects duplicate source_entry_id across files", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "primary", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [
          { path: "one.jsonl", rows: [{ ...row501, clue: "one", accepted: ["primary"] }] },
          { path: "two.jsonl", rows: [{ ...row501, clue: "two", accepted: ["primary"] }] },
        ],
      });

      expect(summary.problems.map((p) => p.file)).toEqual(["one.jsonl", "two.jsonl"]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("rejects conflicting skip and active rows for the same source_entry_id", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "primary", canonical: true, origin: "seed" }]);

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [
          {
            path: "a.jsonl",
            rows: [
              { skip: true, source_entry_id: 501, accepted: null } as unknown as ClueFile["rows"][number],
              { ...row501, clue: "new", accepted: ["primary"] },
            ],
          },
        ],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1, 2]);
      expect(summary.changes.clues).toEqual([]);
    });
  });

  it("lists malformed rows while continuing to process valid rows", async () => {
    await rolledBack(async (tx) => {
      await plantQuestion(tx, [{ text: "primary", canonical: true, origin: "seed" }]);
      const broken = [
        null,
        { ...row501, source_entry_id: "501", accepted: ["primary"] },
        { ...row501, source_entry_id: 2_147_483_648, accepted: ["primary"] },
        { ...row501, source_entry_id: undefined, accepted: [7] },
        { ...row501, source_entry_id: undefined, accepted: "primary" },
        { ...row501, source_entry_id: undefined, clue: 7, accepted: ["primary"] },
      ] as unknown as ClueFile["rows"];

      const summary = await syncClues(tx, {
        locale: "tr",
        files: [{ path: "a.jsonl", rows: [...broken, { ...row501, clue: "new", accepted: ["primary"] }] }],
      });

      expect(summary.problems.map((p) => p.line)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(summary.changes.clues.map((c) => c.after)).toEqual(["new"]);
    });
  });

  it("rolls back the entire transaction on mid-flight error", async () => {
    const f = await plantScenario(tw.db);

    let caught: unknown;
    let clueInsideTx: string | undefined;
    try {
      await tw.db.transaction(async (tx) => {
        const failing = executorThatFailsOnUpdateOf(acceptedAnswers, tx, async () => {
          const [row] = await tx.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qA));
          clueInsideTx = row.clue;
        });
        await syncClues(failing, { locale: "tr", files: [TR_FILE] });
      });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).message).toContain("intentional");
    expect(clueInsideTx).toBeDefined();
    expect(clueInsideTx).not.toBe("old text");

    const [qA] = await tw.db.select().from(questions).where(eq(questions.id, f.qA));
    expect(qA).toMatchObject({ clue: "old text", difficulty: 2, style: "plain" });
    const [qD] = await tw.db.select({ clue: questions.clue }).from(questions).where(eq(questions.id, f.qD));
    expect(qD.clue).toBe("reverted clue");
    expect(
      (await tw.db.select({ id: acceptedAnswers.id }).from(acceptedAnswers).where(eq(acceptedAnswers.questionId, f.qA))).length,
    ).toBe(3);
    const [keptRow] = await tw.db.select().from(acceptedAnswers).where(eq(acceptedAnswers.id, f.keptAnswerId));
    expect(keptRow.answerText).toBe("old answer");
    expect(keptRow.isCanonical).toBe(true);
  });

  it.skip("rejects the shared pool — compile-time check only", () => {
    // @ts-expect-error sharedDb is a pool, not a transaction handle
    syncClues(sharedDb, { locale: "tr", files: [] });
  });
});

function executorThatFailsOnUpdateOf(table: object, tx: SyncTx, beforeFailure: () => Promise<void>): SyncTx {
  return new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop !== "update") {
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
      return (...args: Parameters<typeof target.update>) => {
        if (args[0] !== table) return target.update(...args);
        const fail = async () => {
          await beforeFailure();
          throw new Error("test error: intentional update failure");
        };
        return { set: () => ({ where: fail }) };
      };
    },
  });
}
