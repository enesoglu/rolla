/**
 * CLI for resetting gameplay and moderation state before a clean launch.
 *
 *   npm run -s db:reset-pilot                          # dry run (default)
 *   npm run -s db:reset-pilot '--' --apply --confirm <database>
 *   npm run -s db:reset-pilot '--' --help
 *
 * Stop the application before running `--apply`.
 */
import { resetPilotState, type PilotResetSummary } from "./reset-pilot-state";
import { parseApplyArgs, runTransactionalCommand } from "./apply-command";

const HELP = `Resets gameplay and moderation state while keeping accounts and seed clues.

  npm run -s db:reset-pilot
      Dry run: shows what would be deleted or reset without changing anything.
  npm run -s db:reset-pilot '--' --apply --confirm <database>
      Applies the reset. Stop the app FIRST and wait for in-flight requests to finish.`;

function printSummary(summary: PilotResetSummary, target: string, applied: boolean): void {
  const bar = "=".repeat(64);
  const deletes: [string, number][] = [
    ["question_reviews", summary.deletes.questionReviews],
    ["question_reports", summary.deletes.questionReports],
    ["question_revisions", summary.deletes.questionRevisions],
    ["game_answers", summary.deletes.gameAnswers],
    ["game_sessions", summary.deletes.gameSessions],
    ["rejected_answers", summary.deletes.rejectedAnswers],
    ["question_stats", summary.deletes.questionStats],
    ["accepted_answers", summary.deletes.acceptedAnswers],
  ];

  console.log(bar);
  console.log(
    applied
      ? "ROLLA PILOT RESET — APPLIED (committed in single transaction)"
      : "ROLLA PILOT RESET — DRY RUN (no changes made)",
  );
  console.log(`Target : ${target} / ${summary.database}`);
  console.log(bar);

  console.log("Rows to delete:");
  for (const [table, count] of deletes) {
    const note = table === "accepted_answers" ? "   (only origin: moderator/consensus)" : "";
    console.log(`  ${table.padEnd(18)}: ${count}${note}`);
  }

  console.log("\nRows to reset:");
  console.log(
    `  ${"users".padEnd(18)}: ${summary.usersReset}` +
      "   (trust_score 0.5, four counters 0, contributions_revoked_at null)",
  );
  console.log(`  ${"questions".padEnd(18)}: ${summary.questionsActivated}   (quarantined -> active)`);

  const { retired, draft, liveEdited } = summary.manual;
  console.log("\nMANUAL REVIEW — not deleted, listed:");
  if (!retired.length && !draft.length && !liveEdited.length) {
    console.log("  (none)");
  } else {
    if (retired.length) {
      console.log(`  retired (${retired.length}):`);
      for (const q of retired) console.log(`     ${q.id}  ${q.letter}  ${q.clue}`);
    }
    if (draft.length) {
      console.log(`  draft (${draft.length}):`);
      for (const q of draft) console.log(`     ${q.id}  ${q.letter}  ${q.clue}`);
    }
    if (liveEdited.length) {
      console.log(
        `  modified by live revisions (${liveEdited.length}) — deleting revisions removes history:`,
      );
      for (const q of liveEdited) {
        for (const edit of q.edits) {
          console.log(
            `     ${q.id}  ${q.letter}  ${q.clue}   [${edit.type}: ` +
              `${JSON.stringify(edit.before)} -> ${JSON.stringify(edit.after)}]`,
          );
        }
      }
    }
  }

  console.log("");
  if (applied) {
    console.log("Applied. Items under MANUAL REVIEW remain untouched.");
  } else {
    console.log(`To apply: npm run -s db:reset-pilot '--' --apply --confirm ${summary.database}`);
    console.log("WARNING: stop the app first and wait for in-flight requests to finish.");
  }
}

const { apply, confirm } = parseApplyArgs(process.argv.slice(2), { help: HELP });

await runTransactionalCommand({ label: "Pilot reset", work: resetPilotState, print: printSummary }, { apply, confirm });
