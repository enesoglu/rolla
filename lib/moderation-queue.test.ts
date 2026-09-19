// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  createQuestion,
  createReport,
  warmPool,
} from "../tests/support/db-fixtures";
import { getPendingQueue } from "./moderation-queue";
import type { QueueGroup } from "./queue-grouping";

beforeAll(warmPool);
afterEach(cleanupFixtures);

/** The dev database holds real pending reports too; look at the fixture questions only. */
const only = (groups: QueueGroup[], questionIds: number[]) =>
  groups.filter((g) => questionIds.includes(g.questionId));

describe("getPendingQueue — type filter", () => {
  it("returns only reports of the requested type", async () => {
    const q1 = await createQuestion("z");
    const q2 = await createQuestion("y");
    await createReport({ questionId: q1, type: "bad_clue" });
    await createReport({ questionId: q1, type: "alt_answer_valid" });
    await createReport({ questionId: q2, type: "wrong_answer" });

    const groups = only(await getPendingQueue({ type: "bad_clue" }), [q1, q2]);

    expect(groups.map((g) => g.questionId)).toEqual([q1]);
    expect(groups[0].reports.map((r) => r.type)).toEqual(["bad_clue"]);
  });

  it("drops a question from the queue when none of its reports match", async () => {
    const q1 = await createQuestion("z");
    await createReport({ questionId: q1, type: "inappropriate" });

    const groups = only(await getPendingQueue({ type: "bad_clue" }), [q1]);

    expect(groups).toEqual([]);
  });

  it("returns every type when no filter is given", async () => {
    const q1 = await createQuestion("z");
    await createReport({ questionId: q1, type: "bad_clue" });
    await createReport({ questionId: q1, type: "alt_answer_valid" });

    const groups = only(await getPendingQueue(), [q1]);

    expect(groups).toHaveLength(1);
    expect(groups[0].reports.map((r) => r.type).sort()).toEqual(["alt_answer_valid", "bad_clue"]);
  });
});
