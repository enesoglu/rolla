/**
 * Synchronizes existing database questions against clue JSONL files.
 *
 * Unlike `db:seed` (which inserts new questions), `syncClues` updates existing
 * questions in place by `(locale, source_entry_id)`, preserving question IDs
 * and linked sessions, reports, and answers.
 *
 * Protected fields: live (unreverted) moderator revisions on clue/difficulty,
 * `difficulty_source = 'play'`, and non-seed canonical answers are never
 * overwritten; they are listed in `summary.protectedFields`.
 *
 * Runs inside a caller-supplied transaction (`SyncTx`); dry runs execute the
 * exact same function and roll back.
 */
import { and, eq, isNull, sql } from "drizzle-orm";

import type { DbExecutor } from "../lib/db-executor";
import { acceptedAnswers, questionRevisions, questions } from "./schema";
import { normalizeAnswer } from "./normalize";

/** Real transaction handle required by syncClues; shared pool cannot satisfy `rollback()`. */
export type SyncTx = DbExecutor & { rollback(): never };

export type SyncLocale = "tr" | "en";

export type ClueFileRow = {
  letter?: string;
  clue?: string;
  accepted?: string[];
  difficulty?: number;
  style?: "plain" | "playful";
  source_entry_id?: number;
  skip?: boolean;
  reason?: string;
};

/** Positive 32-bit signed Postgres integer check. */
function isSourceId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 2_147_483_647;
}

/** Validates untrusted JSONL row field types before database queries run. */
export function rowTypeProblem(row: unknown): string | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return "row is not a JSON object";
  const { letter, clue, accepted, source_entry_id } = row as Record<string, unknown>;
  const isText = (value: unknown) => value === undefined || typeof value === "string";
  if (!isText(letter) || !isText(clue)) return "letter and clue must be strings";
  if (accepted !== undefined && !(Array.isArray(accepted) && accepted.every((a) => typeof a === "string"))) {
    return "accepted must be an array of strings";
  }
  if (source_entry_id !== undefined && !isSourceId(source_entry_id)) {
    return "source_entry_id must be an integer between 1 and 2147483647";
  }
  return null;
}

export type ClueFile = { path: string; rows: ClueFileRow[] };

export type SyncCluesInput = {
  locale: SyncLocale;
  files: ClueFile[];
};

export type ChangedClue = { id: number; letter: string; before: string; after: string };

export type ProtectedField = {
  id: number;
  letter: string;
  clue: string;
  field: "clue" | "difficulty" | "answers";
  before: number | string;
  after: number | string;
  why: "moderator_revision" | "difficulty_source_play" | "answer_not_seed";
  file: string;
  line: number;
};

export type MissingRow = { file: string; line: number; sourceId: number; letter: string; clue: string };

export type AmbiguousSource = { file: string; line: number; sourceId: number; questionIds: number[] };

export type SkippedExisting = { id: number; letter: string; clue: string; file: string; line: number };

export type ProblemRow = { file: string; line: number; detail: string };

export type SyncCluesChanges = {
  clues: ChangedClue[];
  difficulty: number;
  style: number;
  answersAdded: number;
  answersChanged: number;
  answersRemoved: number;
};

export type SyncCluesSummary = {
  database: string;
  locale: SyncLocale;
  files: string[];
  rowsRead: number;
  rowsSkippedInFile: number;
  changes: SyncCluesChanges;
  protectedFields: ProtectedField[];
  missing: MissingRow[];
  ambiguousSources: AmbiguousSource[];
  skippedExisting: SkippedExisting[];
  problems: ProblemRow[];
};

function findQuestions(tx: SyncTx, locale: SyncLocale, sourceId: number) {
  return tx
    .select({
      id: questions.id,
      letter: questions.letter,
      clue: questions.clue,
      difficulty: questions.difficulty,
      style: questions.style,
      status: questions.status,
      difficultySource: questions.difficultySource,
    })
    .from(questions)
    .where(and(eq(questions.locale, locale), eq(questions.sourceEntryId, sourceId)));
}

async function hasLiveRevision(
  tx: SyncTx,
  questionId: number,
  type: "clue_edited" | "difficulty_changed",
): Promise<boolean> {
  const rows = await tx
    .select({ id: questionRevisions.id })
    .from(questionRevisions)
    .where(
      and(
        eq(questionRevisions.questionId, questionId),
        eq(questionRevisions.type, type),
        isNull(questionRevisions.revertedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Syncs `seed`-origin accepted answers with the file. Moderator and consensus
 * answers are untouched; if canonical promotion/demotion would touch a
 * non-seed answer, no answer rows are changed and the conflict is reported.
 */
async function syncSeedAnswers(
  tx: SyncTx,
  summary: SyncCluesSummary,
  questionId: number,
  accepted: string[],
): Promise<{ currentCanonical: string } | null> {
  const fileAnswers: { raw: string; normalized: string }[] = [];
  const seen = new Set<string>();
  for (const raw of accepted) {
    const normalized = normalizeAnswer(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    fileAnswers.push({ raw, normalized });
  }

  const existing = await tx
    .select({
      id: acceptedAnswers.id,
      answerText: acceptedAnswers.answerText,
      normalizedAnswer: acceptedAnswers.normalizedAnswer,
      isCanonical: acceptedAnswers.isCanonical,
      origin: acceptedAnswers.origin,
    })
    .from(acceptedAnswers)
    .where(eq(acceptedAnswers.questionId, questionId));

  const byNorm = new Map(existing.map((row) => [row.normalizedAnswer, row]));

  const canonicalNorm = normalizeAnswer(accepted[0]);
  if (existing.some((row) => row.origin !== "seed" && row.isCanonical !== (row.normalizedAnswer === canonicalNorm))) {
    return { currentCanonical: existing.find((row) => row.isCanonical)?.answerText ?? "" };
  }

  for (const answer of fileAnswers) {
    if (byNorm.has(answer.normalized)) continue;
    await tx.insert(acceptedAnswers).values({
      questionId,
      answerText: answer.raw,
      normalizedAnswer: answer.normalized,
      isCanonical: answer.normalized === canonicalNorm,
      origin: "seed",
    });
    summary.changes.answersAdded++;
  }

  for (const row of existing) {
    if (row.origin !== "seed") continue;
    const match = fileAnswers.find((answer) => answer.normalized === row.normalizedAnswer);
    if (!match) {
      await tx.delete(acceptedAnswers).where(eq(acceptedAnswers.id, row.id));
      summary.changes.answersRemoved++;
      continue;
    }
    const isCanonical = row.normalizedAnswer === canonicalNorm;
    if (row.answerText === match.raw && row.isCanonical === isCanonical) continue;
    await tx
      .update(acceptedAnswers)
      .set({ answerText: match.raw, isCanonical })
      .where(eq(acceptedAnswers.id, row.id));
    summary.changes.answersChanged++;
  }
  return null;
}

export async function syncClues(tx: SyncTx, input: SyncCluesInput): Promise<SyncCluesSummary> {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(sql`lock table questions, accepted_answers in share row exclusive mode`);

  const nameResult = await tx.execute(sql`select current_database() as database`);
  const database = (nameResult.rows[0] as { database: string }).database;

  const summary: SyncCluesSummary = {
    database,
    locale: input.locale,
    files: input.files.map((file) => file.path),
    rowsRead: 0,
    rowsSkippedInFile: 0,
    changes: { clues: [], difficulty: 0, style: 0, answersAdded: 0, answersChanged: 0, answersRemoved: 0 },
    protectedFields: [],
    missing: [],
    ambiguousSources: [],
    skippedExisting: [],
    problems: [],
  };

  const rowsPerSource = new Map<number, number>();
  for (const row of input.files.flatMap((file) => file.rows)) {
    const sourceId = row?.source_entry_id;
    if (isSourceId(sourceId)) rowsPerSource.set(sourceId, (rowsPerSource.get(sourceId) ?? 0) + 1);
  }

  for (const file of input.files) {
    for (const [i, row] of file.rows.entries()) {
      const line = i + 1;
      summary.rowsRead++;

      const typeProblem = rowTypeProblem(row);
      if (typeProblem) {
        summary.problems.push({ file: file.path, line, detail: typeProblem });
        continue;
      }

      const sourceId = row.source_entry_id;

      if (row.skip) {
        summary.rowsSkippedInFile++;
        if (sourceId) {
          const existing = await findQuestions(tx, input.locale, sourceId);
          for (const question of existing) {
            summary.skippedExisting.push({
              id: question.id,
              letter: question.letter,
              clue: question.clue,
              file: file.path,
              line,
            });
          }
        }
        continue;
      }

      if (!row.letter || !row.clue || !row.accepted?.length) {
        summary.problems.push({ file: file.path, line, detail: "missing required fields (letter, clue, accepted)" });
        continue;
      }
      if (!sourceId) {
        summary.problems.push({ file: file.path, line, detail: "missing source_entry_id" });
        continue;
      }

      if (!normalizeAnswer(row.accepted[0])) {
        summary.problems.push({ file: file.path, line, detail: "first answer is invalid: cannot determine canonical answer" });
        continue;
      }
      if (rowsPerSource.get(sourceId)! > 1) {
        summary.problems.push({ file: file.path, line, detail: `source_entry_id ${sourceId} appears multiple times in files` });
        continue;
      }

      const matches = await findQuestions(tx, input.locale, sourceId);
      if (matches.length === 0) {
        summary.missing.push({ file: file.path, line, sourceId, letter: row.letter, clue: row.clue });
        continue;
      }
      if (matches.length > 1) {
        summary.ambiguousSources.push({
          file: file.path,
          line,
          sourceId,
          questionIds: matches.map((question) => question.id),
        });
        continue;
      }

      const question = matches[0];

      if (row.letter !== question.letter) {
        summary.problems.push({
          file: file.path,
          line,
          detail: `question ${question.id} has letter '${question.letter}' in DB, '${row.letter}' in file`,
        });
        continue;
      }

      const fileDifficulty = row.difficulty ?? 2;
      if (!Number.isInteger(fileDifficulty) || fileDifficulty < 1 || fileDifficulty > 3) {
        summary.problems.push({ file: file.path, line, detail: "difficulty must be an integer between 1 and 3" });
        continue;
      }
      const fileStyle = (row.style ?? "plain") as string;
      if (fileStyle !== "plain" && fileStyle !== "playful") {
        summary.problems.push({ file: file.path, line, detail: "style must be 'plain' or 'playful'" });
        continue;
      }

      if (row.clue !== question.clue) {
        if (await hasLiveRevision(tx, question.id, "clue_edited")) {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "clue",
            before: question.clue,
            after: row.clue,
            why: "moderator_revision",
            file: file.path,
            line,
          });
        } else {
          await tx.update(questions).set({ clue: row.clue }).where(eq(questions.id, question.id));
          summary.changes.clues.push({
            id: question.id,
            letter: question.letter,
            before: question.clue,
            after: row.clue,
          });
        }
      }

      if (fileDifficulty !== question.difficulty) {
        if (await hasLiveRevision(tx, question.id, "difficulty_changed")) {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "difficulty",
            before: question.difficulty,
            after: fileDifficulty,
            why: "moderator_revision",
            file: file.path,
            line,
          });
        } else if (question.difficultySource === "play") {
          summary.protectedFields.push({
            id: question.id,
            letter: question.letter,
            clue: question.clue,
            field: "difficulty",
            before: question.difficulty,
            after: fileDifficulty,
            why: "difficulty_source_play",
            file: file.path,
            line,
          });
        } else {
          await tx.update(questions).set({ difficulty: fileDifficulty }).where(eq(questions.id, question.id));
          summary.changes.difficulty++;
        }
      }

      if (fileStyle !== question.style) {
        await tx
          .update(questions)
          .set({ style: fileStyle as "plain" | "playful" })
          .where(eq(questions.id, question.id));
        summary.changes.style++;
      }

      const blocked = await syncSeedAnswers(tx, summary, question.id, row.accepted);
      if (blocked) {
        summary.protectedFields.push({
          id: question.id,
          letter: question.letter,
          clue: question.clue,
          field: "answers",
          before: blocked.currentCanonical,
          after: row.accepted[0],
          why: "answer_not_seed",
          file: file.path,
          line,
        });
      }
    }
  }

  return summary;
}
