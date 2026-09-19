// Reads the live database's constraint definition: refuses to run against a non-local target or
// with NODE_ENV=production. Must come before the first import that reaches the database
// (see tests/db-test-guard.test.ts).
import "./support/require-local-database";
import { sql } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { questionReports } from "../db/schema";
import { db } from "../lib/db";
import { NOTE_MAX_LENGTH } from "../lib/report-note";

/**
 * The server enforces its own limit (lib/report-note.ts) and the database has a
 * CHECK behind it. If the two drift, either players get a 400 for a note the
 * database would take, or a note that passes the server is stopped by the CHECK
 * as a server error. These tests keep the constant, the schema and the database
 * saying the same thing.
 */

const CONSTRAINT_NAME = "question_reports_note_length";

/** The number in a `char_length(...) <= N` predicate. */
function limitIn(predicate: string): number | null {
  const match = /char_length\([^)]*\)\s*<=\s*(\d+)/.exec(predicate);
  return match ? Number(match[1]) : null;
}

describe("limitIn", () => {
  it("reads the number out of the spellings Drizzle and Postgres produce", () => {
    expect(limitIn('"question_reports"."note" IS NULL OR char_length("question_reports"."note") <= 500')).toBe(500);
    expect(limitIn("CHECK (((note IS NULL) OR (char_length(note) <= 500)))")).toBe(500);
    expect(limitIn("char_length(note) <= 12")).toBe(12);
  });

  it("finds nothing in a predicate that is not a length limit", () => {
    expect(limitIn("note IS NOT NULL")).toBeNull();
    expect(limitIn("octet_length(note) <= 500")).toBeNull();
  });
});

describe("NOTE_MAX_LENGTH", () => {
  it("equals the CHECK on question_reports.note in db/schema.ts", () => {
    const check = getTableConfig(questionReports).checks.find((c) => c.name === CONSTRAINT_NAME);
    expect(check, `${CONSTRAINT_NAME} is missing from db/schema.ts`).toBeDefined();

    const predicate = new PgDialect().sqlToQuery(check!.value).sql;

    expect(limitIn(predicate), predicate).toBe(NOTE_MAX_LENGTH);
  });

  it("equals the CHECK in the database", async () => {
    const result = await db.execute(
      sql`select pg_get_constraintdef(oid) as definition from pg_constraint where conname = ${CONSTRAINT_NAME}`,
    );
    const definition = (result.rows[0] as { definition?: string } | undefined)?.definition;
    expect(definition, `${CONSTRAINT_NAME} does not exist in the database`).toBeDefined();

    expect(limitIn(definition!), definition).toBe(NOTE_MAX_LENGTH);
  });

  it("is the limit the form's textarea uses: one constant, imported by both", async () => {
    const { readFileSync } = await import("node:fs");
    const form = readFileSync("app/play/report-controls.tsx", "utf-8");
    const route = readFileSync("app/api/report/route.ts", "utf-8");

    expect(form).toContain("NOTE_MAX_LENGTH");
    expect(route).toContain("parseReportNote");
    // No second copy of the number in either file.
    expect(form).not.toMatch(/maxLength=\{\s*500\s*\}/);
    expect(route).not.toMatch(/\b500\b/);
  });
});
