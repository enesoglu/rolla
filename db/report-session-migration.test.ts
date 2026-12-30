import "../tests/support/require-local-database";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";

import { createThrowawayDatabase, type ThrowawayDb } from "../tests/support/throwaway-db";
import { gameAnswers, legacyQuestionReports, questionReports } from "./schema";

const migrationsFolder = "db/migrations";
const journalPath = "meta/_journal.json";
const journal = JSON.parse(readFileSync(join(migrationsFolder, journalPath), "utf-8")) as {
  entries: { tag: string; when: number }[];
};

/** Recreate the released migration history before the reconciliation was added. */
async function withHistoricalDatabase(through: string, run: (tw: ThrowawayDb) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "rolla-migrations-"));
  let tw: ThrowawayDb | undefined;
  try {
    const last = journal.entries.findIndex(({ tag }) => tag === through);
    const entries = journal.entries.slice(0, last + 1).filter(({ tag }) => !tag.startsWith("0004a_"));
    mkdirSync(join(dir, "meta"));
    writeFileSync(join(dir, journalPath), JSON.stringify({ ...journal, entries }));
    for (const { tag } of entries) {
      copyFileSync(join(migrationsFolder, `${tag}.sql`), join(dir, `${tag}.sql`));
    }
    tw = await createThrowawayDatabase("report_upgrade", dir);
    await tw.db.execute(sql`
      insert into users (id) values ('reporter'), ('other');
      insert into questions (letter, clue) values ('a', 'A clue'), ('b', 'B clue');
      insert into game_sessions (user_id) values ('reporter'), ('other');
      insert into game_answers (session_id, question_id, letter) values (1, 1, 'a'), (2, 1, 'a');
    `);
    await run(tw);
  } finally {
    try {
      await tw?.drop();
    } finally {
      rmSync(dir, { recursive: true });
    }
  }
}

it("upgrades populated pre-0005 reports, keeping verified links and archiving the original unlinked rows", async () => {
  await withHistoricalDatabase("0004_sleepy_tinkerer", async ({ db }) => {
    await db.execute(sql`
      insert into question_reports (question_id, user_id, type, session_id, user_typed_answer) values
        (1, 'reporter', 'bad_clue', ' +0001 ', 'valid link'),
        (1, 'reporter', 'wrong_answer', null, 'legacy null'),
        (1, 'reporter', 'alt_answer_valid', '999', 'orphan'),
        (1, 'reporter', 'inappropriate', 'unknown', 'invalid text'),
        (1, 'other', 'bad_clue', '2147483648', 'out of range'),
        (1, 'other', 'wrong_answer', '1', 'other player'),
        (2, 'reporter', 'bad_clue', '1', 'question never dealt');
    `);
    const { rows: originalUnlinked } = await db.execute(sql`
      select id, to_jsonb(question_reports) as report from question_reports where id > 1 order by id
    `);

    await migrate(db, { migrationsFolder });

    expect(await db.select().from(questionReports)).toMatchObject([
      { id: 1, sessionId: 1, userTypedAnswer: "valid link" },
    ]);
    expect(await db.select().from(legacyQuestionReports).orderBy(legacyQuestionReports.id))
      .toEqual(originalUnlinked);
    expect(await db.select({ snapshot: gameAnswers.questionSnapshot }).from(gameAnswers))
      .toEqual([{ snapshot: null }, { snapshot: null }]);
  });
});

it("upgrades a database that already ran 0005 without rerunning the reconciliation", async () => {
  await withHistoricalDatabase("0005_fancy_storm", async ({ db }) => {
    await db.execute(sql`
      insert into question_reports (question_id, user_id, type, session_id) values (1, 'reporter', 'bad_clue', 1)
    `);

    await migrate(db, { migrationsFolder });

    expect(await db.select().from(questionReports)).toMatchObject([{ id: 1, sessionId: 1 }]);
    expect(await db.select().from(legacyQuestionReports)).toEqual([]);
    const { rows } = await db.execute(sql`select created_at from drizzle.__drizzle_migrations`);
    const reconciliation = journal.entries.find(({ tag }) => tag === "0004a_reconcile_report_sessions");
    expect(rows.map(({ created_at }) => Number(created_at))).not.toContain(reconciliation!.when);
  });
});
