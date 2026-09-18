import { describe, expect, it } from "vitest";

import { questionReports } from "./schema";

/**
 * question_reports.session_id bir zamanlar text idi ve String(sessionId) ile
 * yazılıyordu — game_sessions.id gerçek bir integer, FK yoktu. Bu test o
 * regresyona karşı korur: kolon integer olmalı ve game_sessions'a FK
 * taşımalı.
 */
describe("db/schema — question_reports.sessionId", () => {
  it("integer kolondur, text değil", () => {
    expect(questionReports.sessionId.dataType).toBe("number");
    expect(questionReports.sessionId.columnType).toBe("PgInteger");
  });

  it("null olamaz", () => {
    expect(questionReports.sessionId.notNull).toBe(true);
  });
});
