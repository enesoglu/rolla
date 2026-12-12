import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { gameAnswers, gameSessions, questionReports, users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { parseReportNote } from "../../../lib/report-note";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";

/** Oyuncunun seçebileceği şikâyet türleri. */
const PLAYER_REPORT_TYPES = [
  "alt_answer_valid", // yazdığım da geçerli bir cevaptı
  "bad_clue", // soru bozuk / anlaşılmıyor
  "wrong_answer", // kabul edilen cevap tanımla uyuşmuyor
  "inappropriate", // uygunsuz içerik
] as const;

type PlayerReportType = (typeof PLAYER_REPORT_TYPES)[number];

function isPlayerReportType(value: unknown): value is PlayerReportType {
  return typeof value === "string" && PLAYER_REPORT_TYPES.includes(value as PlayerReportType);
}

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  // Sıra: giriş (401) → limit (429) → gövde (400/413). Şikâyet kuyruğunu
  // tek başına doldurmak, kotasını yakmadan mümkün olmamalı.
  const limit = rateLimiter.check("report", authSession.user.id);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const sessionId = parseBodyId(body.sessionId);
  const questionId = parseBodyId(body.questionId);
  if (sessionId === null || questionId === null || !isPlayerReportType(body.type)) {
    return NextResponse.json(
      { error: "sessionId, questionId ve geçerli bir type zorunlu" },
      { status: 400 },
    );
  }

  // The note is optional for every report type. Over the limit it is rejected, not cut down.
  const parsedNote = parseReportNote(body.note);
  if (!parsedNote.ok) {
    return NextResponse.json({ error: parsedNote.error }, { status: 400 });
  }

  /**
   * Soru, şikâyetçinin OYNADIĞI bir oturumdan gelmeli. Bu tek kontrol iki işi
   * birden yapıyor: oturum sahipliğini doğruluyor, ve oynamadan soru havuzunu
   * tarayıp toplu şikâyet yağdırmayı engelliyor.
   */
  const [played] = await db
    .select({
      submittedAnswer: gameAnswers.submittedAnswer,
      outcome: gameAnswers.outcome,
    })
    .from(gameAnswers)
    .innerJoin(gameSessions, eq(gameAnswers.sessionId, gameSessions.id))
    .where(
      and(
        eq(gameAnswers.sessionId, sessionId),
        eq(gameAnswers.questionId, questionId),
        eq(gameSessions.userId, authSession.user.id),
      ),
    )
    .limit(1);

  if (!played) {
    return NextResponse.json(
      { error: "Bu soruyu bu oturumda oynamadınız" },
      { status: 403 },
    );
  }

  /**
   * Şikâyet anındaki güven skoru dondurulur: üyenin skoru sonradan değişse
   * bile bu şikâyetin konsensüsteki ağırlığı sabit kalsın.
   */
  const [reporter] = await db
    .select({ trustScore: users.trustScore })
    .from(users)
    .where(eq(users.id, authSession.user.id))
    .limit(1);

  const inserted = await db
    .insert(questionReports)
    .values({
      questionId,
      userId: authSession.user.id,
      type: body.type,
      userTypedAnswer: played.submittedAnswer,
      sessionId,
      note: parsedNote.note,
      weightAtReport: reporter?.trustScore ?? 0.5,
    })
    // Aynı üye aynı soruya aynı türden bir kez şikâyet edebilir (unique index).
    // İkinci gönderim hata değil, sessizce yok sayılır — kullanıcı açısından
    // "zaten bildirdin" ile "bildirildi" aynı sonuç.
    .onConflictDoNothing({
      target: [questionReports.questionId, questionReports.userId, questionReports.type],
    })
    .returning({ id: questionReports.id });

  return NextResponse.json({
    ok: true,
    alreadyReported: inserted.length === 0,
  });
}
