import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "../../../auth";
import { users } from "../../../db/schema";
import { db } from "../../../lib/db";
import { parseBodyId, readJsonBody } from "../../../lib/read-json-body";
import { rateLimiter, rateLimitResponse } from "../../../lib/rate-limit";
import {
  canReviewQuestion,
  countJudgedToday,
  pickReviewQuestion,
  recordReview,
  type Verdict,
} from "../../../lib/review-queue";
import { REVOKED_MEMBER_MESSAGE } from "../../../lib/submit-review";

/** Üyenin verebileceği üç hüküm. */
const VERDICTS = ["sound", "broken", "unsure"] as const;

function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && VERDICTS.includes(value as Verdict);
}

/**
 * Katkısı geri alınmış üye artık incelemeye katılamaz (bir yönetici "şu üyenin tüm
 * katkılarını geri al" dediğinde incelemeleri de geçersiz olur). Kapı hem GET'te hem
 * POST'ta kapalı: kuyruk dağıtmayız, hüküm de almayız.
 */
async function isContributionsRevoked(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ revokedAt: users.contributionsRevokedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return (row?.revokedAt ?? null) !== null;
}

export async function GET() {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  // Sıra: giriş (401) → limit (429) → yetki (403). GET'te gövde yoktur.
  const limit = rateLimiter.check("review", authSession.user.id);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  if (await isContributionsRevoked(authSession.user.id)) {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  const [question, judgedToday] = await Promise.all([
    pickReviewQuestion(authSession.user.id),
    countJudgedToday(authSession.user.id),
  ]);

  return NextResponse.json({
    // Sunucu seçer; kuyruğun kendisi lib/review-queue.ts'te. null = bitti.
    question: question && {
      questionId: question.questionId,
      letter: question.letter,
      clue: question.clue,
      answer: question.answer,
    },
    judgedToday,
  });
}

export async function POST(request: Request) {
  const authSession = await auth();
  if (!authSession?.user?.id) {
    return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  }

  // Sıra: giriş (401) → limit (429) → gövde (400/413) → kapılar (403).
  // Kuyruğu hükümle sel basmak, kotasını yakmadan mümkün olmamalı.
  const limit = rateLimiter.check("review", authSession.user.id);
  if (!limit.ok) return rateLimitResponse(limit.retryAfterSeconds);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const questionId = parseBodyId(body.questionId);
  if (questionId === null || !isVerdict(body.verdict)) {
    return NextResponse.json(
      { error: "questionId ve geçerli bir verdict (sound, broken, unsure) zorunlu" },
      { status: 400 },
    );
  }

  if (await isContributionsRevoked(authSession.user.id)) {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  /**
   * GET'in seçtiği soru POST'ta aynı kapıdan geçer (madde: sunucu soruyu
   * seçer, istemci değil): soru yayında VE üyenin kendi bitmiş oyununda
   * olmalı. Bu tek kontrol havuzda gezinip toplu hüküm yağdırmayı engeller;
   * test bu satırı (ve lib/review-queue.ts'teki karşılığını) yok sayarsa
   * kırmızıya döner. Bu ön-okuma hızlı red içindir; ASIL karar kilit
   * altındadır (aşağıda, recordReview'de): bekleyiş sırasında soru
   * çekilmiş ya da üyenin katkıları geri alınmışsa hiçbir şey yazılmaz.
   */
  if (!(await canReviewQuestion(authSession.user.id, questionId))) {
    return NextResponse.json(
      { error: "Bu soru senin bitmiş bir oyununda yer almadı" },
      { status: 403 },
    );
  }

  const result = await recordReview({
    userId: authSession.user.id,
    questionId,
    verdict: body.verdict,
  });

  // Kilit altındaki kapılar: bekleyiş sırasında değişen dünya.
  if (result.status === "question_not_active") {
    return NextResponse.json(
      { error: "Bu soru şu an incelemede değil" },
      { status: 403 },
    );
  }
  if (result.status === "member_revoked") {
    return NextResponse.json({ error: REVOKED_MEMBER_MESSAGE }, { status: 403 });
  }

  // Kapı geçti ama satır gelmeden soru silindi: nadir, dürüst cevap 404.
  if (result.status === "question_gone") {
    return NextResponse.json({ error: "Soru bulunamadı" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
