/**
 * The optional note a player can attach to a report, of any type.
 *
 * The limit is counted in CHARACTERS (Unicode code points), the way the
 * database's CHECK does it (`char_length(note) <= 500`). JavaScript's
 * `.length` counts UTF-16 units instead: 500 emoji are 500 characters to
 * Postgres and 1000 to `.length`, so a `.length` check would turn away notes
 * the database accepts.
 *
 * A note that is too long is REJECTED, never cut down: trimming what a player
 * wrote without telling them is the worst way to enforce a limit. The form's
 * textarea already stops at the limit, so this only catches other callers.
 */

/** Keep equal to the CHECK on question_reports.note (tests/report-note-limit.test.ts). */
export const NOTE_MAX_LENGTH = 500;

export type ParsedNote =
  /** `note` is null when the player wrote nothing (or only whitespace). */
  | { ok: true; note: string | null }
  | { ok: false; error: "note must be a string" | "note too long" };

export function parseReportNote(input: unknown): ParsedNote {
  if (input === undefined || input === null) return { ok: true, note: null };
  if (typeof input !== "string") return { ok: false, error: "note must be a string" };

  const note = input.trim();
  if (note === "") return { ok: true, note: null };

  // Stops counting at the first character over the limit, so a huge body costs no more than a big one.
  let characters = 0;
  for (const _character of note) {
    characters++;
    if (characters > NOTE_MAX_LENGTH) return { ok: false, error: "note too long" };
  }

  return { ok: true, note };
}
