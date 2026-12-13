// Reads the live database's index definition: refuses to run against a non-local target or with
// NODE_ENV=production. Must come before the first import that reaches the database
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { rejectedAnswers } from "../db/schema";
import { db } from "../lib/db";
import { REVIEW_CONSENSUS, TRIAGE_THRESHOLDS } from "../lib/moderation-thresholds";

/**
 * `hotRejectedCount` is not a free number: it is the predicate of the partial
 * index `rejected_answers_hot_idx` (`WHERE count >= 5`). If the two drift, the
 * triage query stops using the index and it sits orphaned, silently. These tests
 * keep the constant, the schema and the database the index actually lives in
 * saying the same thing.
 */

const INDEX_NAME = "rejected_answers_hot_idx";

/** The number in a `... count >= N` predicate. */
function thresholdIn(predicate: string): number | null {
  const match = /count"?\s*>=\s*(\d+)/.exec(predicate);
  return match ? Number(match[1]) : null;
}

describe("thresholdIn", () => {
  it("reads the number out of the predicate spellings Drizzle and Postgres produce", () => {
    expect(thresholdIn('"rejected_answers"."count" >= 5')).toBe(5);
    expect(thresholdIn('"count" >= 12')).toBe(12);
    expect(thresholdIn("WHERE (count >= 5)")).toBe(5);
  });

  it("finds nothing in a predicate that is not a count threshold", () => {
    expect(thresholdIn("WHERE (shown > 5)")).toBeNull();
  });
});

describe("hotRejectedCount", () => {
  it("equals the predicate of rejected_answers_hot_idx in db/schema.ts", () => {
    const index = getTableConfig(rejectedAnswers).indexes.find(
      (candidate) => candidate.config.name === INDEX_NAME,
    );
    expect(index?.config.where, `${INDEX_NAME} has no predicate in db/schema.ts`).toBeDefined();

    const predicate = new PgDialect().sqlToQuery(index!.config.where!).sql;

    expect(thresholdIn(predicate), predicate).toBe(TRIAGE_THRESHOLDS.hotRejectedCount);
  });

  it("equals the predicate of the index in the database", async () => {
    const result = await db.execute(
      sql`select indexdef from pg_indexes where indexname = ${INDEX_NAME}`,
    );
    const definition = (result.rows[0] as { indexdef?: string } | undefined)?.indexdef;
    expect(definition, `${INDEX_NAME} does not exist in the database`).toBeDefined();

    expect(thresholdIn(definition!), definition).toBe(TRIAGE_THRESHOLDS.hotRejectedCount);
  });
});

describe("review consensus against the triage list", () => {
  it("keeps the suspicious list strictly below the consensus", () => {
    // The list must flag questions the consensus has NOT dealt with yet. If the
    // list's threshold ever reaches the consensus minimum, every question the
    // list flags is one the consensus would have quarantined on the same
    // verdict — the list stops being an early signal and becomes an echo.
    expect(TRIAGE_THRESHOLDS.brokenVerdicts).toBeLessThan(REVIEW_CONSENSUS.minBrokenVerdicts);
  });

  it("keeps the consensus numbers whole and the dominance at least double", () => {
    expect(Number.isInteger(REVIEW_CONSENSUS.minBrokenVerdicts)).toBe(true);
    expect(REVIEW_CONSENSUS.minBrokenVerdicts).toBeGreaterThanOrEqual(2);
    expect(REVIEW_CONSENSUS.brokenOverSound).toBeGreaterThanOrEqual(2);
  });
});
