// Touches the database: refuses to run unless DATABASE_URL targets localhost.
// Must be imported before any DB-touching module (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "../lib/db";
import { acceptedAnswers, questions } from "./schema";

const OVERLAP_ID = 9_000_101;
const CLUE = "seed test: same source_entry_id and clue across locales";

const tempDir = mkdtempSync(join(tmpdir(), "rolla-seed-test-"));
const enFile = join(tempDir, "en.jsonl");
const trFile = join(tempDir, "tr.jsonl");

beforeEach(() => {
  writeFileSync(enFile, `${JSON.stringify({
    letter: "a",
    clue: CLUE,
    accepted: ["alpha"],
    source_entry_id: OVERLAP_ID,
  })}\n`);
  writeFileSync(trFile, `${JSON.stringify({
    letter: "a",
    clue: CLUE,
    accepted: ["alfa"],
    source_entry_id: OVERLAP_ID,
  })}\n`);
});

function runSeed(args: string[]): string {
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/seed.ts", ...args], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`db/seed.ts ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return `${result.stdout}\n${result.stderr}`;
}

function tryRunSeed(args: string[]) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "db/seed.ts", ...args], {
    encoding: "utf8",
  });
  return {
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
  };
}

const seededRows = () =>
  db
    .select()
    .from(questions)
    .where(and(eq(questions.sourceEntryId, OVERLAP_ID), eq(questions.clue, CLUE)));

afterEach(async () => {
  await db
    .delete(questions)
    .where(and(eq(questions.sourceEntryId, OVERLAP_ID), eq(questions.clue, CLUE)));
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("db/seed --locale en", () => {
  it("writes an English row with source_entry_id, locale='en', difficulty_source='frequency'", async () => {
    const output = runSeed([enFile, "draft", "--locale", "en"]);
    expect(output).toContain("locale: en");

    const rows = await seededRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      locale: "en",
      sourceEntryId: OVERLAP_ID,
      difficultySource: "frequency",
      status: "draft",
    });

    const answers = await db
      .select()
      .from(acceptedAnswers)
      .where(eq(acceptedAnswers.questionId, rows[0].id));
    expect(answers.map((a) => a.answerText)).toEqual(["alpha"]);
  });

  it("is idempotent on repeated runs", async () => {
    runSeed([enFile, "draft", "--locale", "en"]);
    const before = await seededRows();

    runSeed([enFile, "draft", "--locale", "en"]);

    const after = await seededRows();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
  });

  it("defaults to Turkish and keeps overlapping source_entry_id + clue separate by locale", async () => {
    runSeed([enFile, "draft", "--locale", "en"]);

    const output = runSeed([trFile, "draft"]);
    expect(output).toContain("locale: tr");

    const rows = await seededRows();
    expect(rows).toHaveLength(2);

    const byLocale = Object.fromEntries(rows.map((row) => [row.locale, row]));
    expect(byLocale.tr.difficultySource).toBe("estimate");
    expect(byLocale.tr.sourceEntryId).toBe(OVERLAP_ID);
    expect(byLocale.en.difficultySource).toBe("frequency");
  });

  it("exits immediately on invalid locale without echoing its value", async () => {
    const result = tryRunSeed([enFile, "draft", "--locale", "secret-password-xx"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("Invalid locale");
    expect(result.output).not.toContain("secret-password-xx");
    expect(await seededRows()).toHaveLength(0);
  });

  it("requires a file path when --locale en is passed", async () => {
    const result = tryRunSeed(["--locale", "en"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("File path is required");
  });

  it("rejects malformed JSON without echoing line contents", async () => {
    const broken = join(tempDir, "broken.jsonl");
    writeFileSync(broken, "DATABASE_URL=postgres://user:secret-value@host/db\n");
    const result = tryRunSeed([broken, "draft"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("line 1: invalid JSON.");
    expect(result.output).not.toContain("secret-value");
    expect(await seededRows()).toHaveLength(0);
  });

  it("exits immediately on unknown flag without echoing its value", async () => {
    const result = tryRunSeed([enFile, "draft", "--secret-flag"]);

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("Unknown option");
    expect(result.output).not.toContain("secret-flag");
    expect(await seededRows()).toHaveLength(0);
  });
});
