import { describe, expect, it } from "vitest";

import { gameSessions, locale, questionReports, questionReviews, questions, questionStyle } from "./schema";

/**
 * Guardrail against regressions in question_reports.sessionId:
 * must remain a non-null integer FK referencing game_sessions.id.
 */
describe("db/schema — question_reports.sessionId", () => {
  it("is an integer column, not text", () => {
    expect(questionReports.sessionId.dataType).toBe("number");
    expect(questionReports.sessionId.columnType).toBe("PgInteger");
  });

  it("is not nullable", () => {
    expect(questionReports.sessionId.notNull).toBe(true);
  });
});

/**
 * Both pools (tr/en) share one schema; 'tr' remains the default.
 */
describe("db/schema — locale", () => {
  it("is a tr/en enum, non-null in both tables, defaulting to 'tr'", () => {
    expect(locale.enumValues).toEqual(["tr", "en"]);

    for (const column of [questions.locale, gameSessions.locale]) {
      expect(column.enumValues).toEqual(["tr", "en"]);
      expect(column.notNull).toBe(true);
      expect(column.default).toBe("tr");
    }
  });
});

describe("db/schema — questions.style and sourceEntryId", () => {
  it("uses plain/playful style enum defaulting to 'plain'", () => {
    expect(questionStyle.enumValues).toEqual(["plain", "playful"]);
    expect(questions.style.notNull).toBe(true);
    expect(questions.style.default).toBe("plain");
  });

  it("maps sourceEntryId to source_entry_id", () => {
    expect(questions.sourceEntryId.name).toBe("source_entry_id");
  });
});

describe("db/schema — question_reviews", () => {
  it("has non-null sound/broken/unsure verdict enum and createdAt", () => {
    expect(questionReviews.verdict.enumValues).toEqual(["sound", "broken", "unsure"]);
    expect(questionReviews.verdict.notNull).toBe(true);
    expect(questionReviews.createdAt.notNull).toBe(true);
  });

  it("allows nullable revocation columns", () => {
    expect(questionReviews.revertedAt.notNull).toBe(false);
    expect(questionReviews.revertedByUserId.notNull).toBe(false);
  });
});
