/**
 * Which reports an action proves right.
 *
 * `reports_accurate` is the raw material of the trust score: it has to count
 * reports that were actually borne out, and nothing else. What proves a report
 * right is the ACTION measured against what the report CLAIMS — never which
 * report a moderator happened to click, which would tie credit to an arbitrary
 * choice and give the moderator no sensible way to make it.
 *
 * Pulling a question out of play says "there is a problem with this question".
 * That is what a bad clue, a wrong accepted answer and inappropriate content
 * all claim, so pulling the question bears those reports out. It says nothing
 * about "my answer was valid too" (`alt_answer_valid`): a question can be
 * withdrawn without that answer being any more valid than before.
 *
 * Every resolved report still counts in `reports_resolved`, whatever its type.
 *
 * A Record over the report types on purpose: a new type does not compile until
 * someone decides what pulling a question means for it.
 */
import type { ReportType } from "./moderation-types";

export const PULL_VINDICATES: Readonly<Record<ReportType, boolean>> = Object.freeze({
  bad_clue: true,
  wrong_answer: true,
  inappropriate: true,
  alt_answer_valid: false,
});
