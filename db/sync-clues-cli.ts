/**
 * CLI for synchronizing database questions with clue JSONL files.
 *
 *   npm run -s db:sync-clues '--' data/clues                 # dry run
 *   npm run -s db:sync-clues '--' data/en/clues --locale en  # English pool
 *   npm run -s db:sync-clues '--' <file|dir>... --apply --confirm <database>
 *   npm run -s db:sync-clues '--' --help
 *
 * Stop the application before running `--apply`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseApplyArgs, runTransactionalCommand } from "./apply-command";
import { syncClues, type ClueFileRow, type SyncCluesSummary, type SyncLocale } from "./sync-clues";

const HELP = `Synchronizes existing database questions with clue files (db:seed inserts new questions; this updates existing ones).

  npm run -s db:sync-clues '--' <file|dir>...
      Dry run: shows planned changes without modifying the database.
  npm run -s db:sync-clues '--' <file|dir>... --locale tr|en
      Target locale pool (default: tr). Rows match by source_entry_id.
  npm run -s db:sync-clues '--' <file|dir>... --apply --confirm <database>
      Applies changes. Stop the app first and wait for in-flight requests to finish.`;

function printSummary(summary: SyncCluesSummary, target: string, applied: boolean): void {
  const bar = "=".repeat(64);
  const changes: [string, number][] = [
    ["clue", summary.changes.clues.length],
    ["difficulty", summary.changes.difficulty],
    ["style", summary.changes.style],
    ["accepted answers (added)", summary.changes.answersAdded],
    ["accepted answers (changed)", summary.changes.answersChanged],
    ["accepted answers (removed)", summary.changes.answersRemoved],
  ];

  console.log(bar);
  console.log(
    applied
      ? "ROLLA CLUE SYNC — APPLIED (committed in single transaction)"
      : "ROLLA CLUE SYNC — DRY RUN (no changes made)",
  );
  console.log(`Target : ${target} / ${summary.database}`);
  console.log(`Files (${summary.files.length}): ${summary.files.join(", ")}   (locale: ${summary.locale})`);
  console.log(`Rows: ${summary.rowsRead} (skipped in file: ${summary.rowsSkippedInFile})`);
  console.log(bar);

  console.log("Changes:");
  for (const [kind, count] of changes) {
    console.log(`  ${kind.padEnd(26)}: ${count}`);
  }

  console.log("\nChanged clues (before -> after):");
  if (!summary.changes.clues.length) {
    console.log("  (none)");
  } else {
    for (const clue of summary.changes.clues) {
      console.log(`   ${clue.id}  ${clue.letter}  ${JSON.stringify(clue.before)} -> ${JSON.stringify(clue.after)}`);
    }
  }

  console.log("\nPROTECTED — skipped, listed for review:");
  if (!summary.protectedFields.length) {
    console.log("  (none)");
  } else {
    for (const field of summary.protectedFields) {
      const why = {
        moderator_revision: "live moderator revision",
        difficulty_source_play: "difficulty source is 'play'",
        answer_not_seed: "canonical flag would touch a moderator or consensus answer",
      }[field.why];
      console.log(
        `   ${field.id}  ${field.letter}  ${field.clue}   [${field.field}: ` +
          `${JSON.stringify(field.before)} -> ${JSON.stringify(field.after)}] (${why})`,
      );
    }
  }

  const lists: [string, { file: string; line: number; text: string }[]][] = [
    [
      "MISSING IN DATABASE (requires db:seed):",
      summary.missing.map((row) => ({
        file: row.file,
        line: row.line,
        text: `source ${row.sourceId}  ${row.letter}  ${JSON.stringify(row.clue)}`,
      })),
    ],
    [
      "AMBIGUOUS SOURCE IDS (matched multiple questions):",
      summary.ambiguousSources.map((row) => ({
        file: row.file,
        line: row.line,
        text: `source ${row.sourceId} -> questions ${row.questionIds.join(", ")}`,
      })),
    ],
    [
      "SKIPPED IN FILE BUT PRESENT IN DATABASE:",
      summary.skippedExisting.map((row) => ({
        file: row.file,
        line: row.line,
        text: `question ${row.id}  ${row.letter}  ${JSON.stringify(row.clue)}`,
      })),
    ],
    [
      "PROBLEM ROWS:",
      summary.problems.map((row) => ({ file: row.file, line: row.line, text: row.detail })),
    ],
  ];

  for (const [title, rows] of lists) {
    console.log(`\n${title}`);
    if (!rows.length) {
      console.log("  (none)");
    } else {
      for (const row of rows) console.log(`   ${row.file} line ${row.line}: ${row.text}`);
    }
  }

  console.log("");
  if (applied) {
    console.log("Applied. Listed rows above were not modified and require manual review.");
  } else {
    console.log(`To apply: npm run -s db:sync-clues '--' <files> --apply --confirm ${summary.database}`);
    console.log("WARNING: stop the app first and wait for in-flight requests to finish.");
  }
}

const args = parseApplyArgs(process.argv.slice(2), { help: HELP, valueFlags: ["locale"], allowPositional: true });

const localeFlag = args.flagValues.locale;
if (localeFlag !== undefined && localeFlag !== "tr" && localeFlag !== "en") {
  console.error("Invalid --locale value (expected tr or en); value hidden for safety.");
  process.exit(1);
}
const locale: SyncLocale = localeFlag ?? "tr";

if (!args.positional.length) {
  console.error("File path is required: npm run -s db:sync-clues '--' <file|dir>...");
  process.exit(1);
}

function readClueFiles(path: string): { path: string; text: string }[] {
  const paths = statSync(path).isDirectory()
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.name.endsWith(".jsonl"))
        .map((entry) => join(path, entry.name))
        .filter((file) => statSync(file).isFile())
        .sort()
    : [path];
  return paths.map((file) => ({ path: file, text: readFileSync(file, "utf-8") }));
}

const files = args.positional.flatMap((positional, position) => {
  let found: { path: string; text: string }[];
  try {
    found = readClueFiles(positional);
  } catch {
    console.error(`Could not read path #${position + 1}. Value hidden for safety.`);
    process.exit(1);
  }
  if (!found.length) {
    console.error(`Path #${position + 1}: directory contains no .jsonl files.`);
    process.exit(1);
  }
  return found.map(({ path, text }) => {
    const lines = text.split("\n").filter((line) => line.trim());
    const rows = lines.map((line, i): ClueFileRow => {
      try {
        return JSON.parse(line);
      } catch {
        console.error(`${path} line ${i + 1}: invalid JSON.`);
        process.exit(1);
      }
    });
    return { path, rows };
  });
});

await runTransactionalCommand({ label: "Clue sync", work: (tx) => syncClues(tx, { locale, files }), print: printSummary }, args);
