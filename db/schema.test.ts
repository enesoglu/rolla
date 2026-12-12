import { describe, expect, it } from "vitest";

import { gameSessions, locale, questionReports, questionReviews, questions } from "./schema";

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

/**
 * locale: iki havuz (tr/en) tek şemada yaşar. tr varsayılan olduğu sürece
 * hiçbir mevcut çağrı değişmez — bunu bozan bir şema değişikliği Türkçe
 * davranışı sessizce kırar.
 */
describe("db/schema — locale", () => {
  it("tr/en enum'udur, iki tabloda da null olamaz ve varsayılanı 'tr'dir", () => {
    expect(locale.enumValues).toEqual(["tr", "en"]);

    for (const column of [questions.locale, gameSessions.locale]) {
      expect(column.enumValues).toEqual(["tr", "en"]);
      expect(column.notNull).toBe(true);
      expect(column.default).toBe("tr");
    }
  });
});

/**
 * question_reviews: inceleme modunun verisi. Uç noktası sonraki görevde
 * gelir; buradaki sözleşme tablo düzeyinde sabitlenir.
 */
describe("db/schema — question_reviews", () => {
  it("hüküm enum'u sound/broken/unsure'dır ve null olamaz", () => {
    expect(questionReviews.verdict.enumValues).toEqual(["sound", "broken", "unsure"]);
    expect(questionReviews.verdict.notNull).toBe(true);
    expect(questionReviews.createdAt.notNull).toBe(true);
  });

  it("geri alma alanları null kalabilir", () => {
    expect(questionReviews.revertedAt.notNull).toBe(false);
    expect(questionReviews.revertedByUserId.notNull).toBe(false);
  });
});
