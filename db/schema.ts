/**
 * rolla — soru havuzu + moderasyon şeması (Drizzle / PostgreSQL 16)
 *
 * Tasarım ilkesi: soru satırı ASLA doğrudan değiştirilmez. Her değişiklik
 * question_revisions'a bir kayıt düşer ve o kaydı hangi şikâyetlerin
 * tetiklediği saklanır. "Şu üyenin yaptığı bütün doğrulamaları geri al"
 * ancak bu iz varsa mümkündür — sonradan eklenmesi çok pahalıdır.
 */

import { relations, sql } from "drizzle-orm";
import {
  boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey,
  real, serial, text, timestamp, uniqueIndex, varchar,
} from "drizzle-orm/pg-core";

import { ENGLISH_ALPHABET, TURKISH_ALPHABET } from "../lib/alphabet";
import { SITE_MODES } from "../lib/site-mode-values";

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

/**
 * Harf kapsamı CHECK'inin liste parçası: `'a','b','ç',…`. Harfler tek
 * karakterden oluştuğu için tırnak içine almak yeterli; liste lib/alphabet.ts
 * dizisinden gelir, yani alfabenin tek kaynağı orasıdır.
 */
function lettersOfScope(alphabet: readonly string[]) {
  return sql.raw(alphabet.map((letter) => `'${letter}'`).join(","));
}

// ---------------------------------------------------------------------------
// Enum'lar
// ---------------------------------------------------------------------------

export const userRole = pgEnum("user_role", ["user", "moderator", "admin"]);

export const questionStatus = pgEnum("question_status", [
  "draft",        // üretildi, yayına girmedi
  "active",       // oyunda
  "quarantined",  // şikâyet eşiğini aştı, oyundan çekildi, moderatör bekliyor
  "retired",      // kalıcı olarak çıkarıldı
]);

export const reportType = pgEnum("report_type", [
  "wrong_answer",     // kabul edilen cevap tanımla uyuşmuyor
  "bad_clue",         // tanım anlaşılmıyor / bozuk
  "alt_answer_valid", // benim yazdığım da geçerli bir cevap
  "inappropriate",    // uygunsuz içerik
]);

export const reportStatus = pgEnum("report_status", [
  "pending", "applied", "rejected", "reverted",
]);

export const revisionType = pgEnum("revision_type", [
  "answer_added", "answer_removed", "clue_edited",
  "difficulty_changed", "status_changed",
]);

/** Altın soru beklentisi: bilerek sağlam mı, bilerek bozuk mu tohumlandı. */
export const goldExpectation = pgEnum("gold_expectation", ["sound", "broken"]);

/**
 * Soru üslubu. "duz" = net sözlük tanımı (varsayılan gövde),
 * "zipir" = Ali İhsan Varol tarzı şakayla karışık soru (~%15 hedef).
 * Dengeyi sorguyla izleyebilmek ve ileride karışımı ayarlayabilmek için tutulur.
 */
export const questionStyle = pgEnum("question_style", ["duz", "zipir"]);

export const answerOrigin = pgEnum("answer_origin", [
  "seed",       // ilk üretim
  "moderator",  // moderatör elle yazdı
  "consensus",  // yeterli sayıda üye aynı cevabı işaret etti
]);

/**
 * Bir oyun oturumunda tek bir harfin vardığı son durum.
 * "unanswered" ve "passed" ayrı tutulur: "unanswered" hiç dokunulmamış
 * (süre bitti, oyuncu o harfe hiç uğramadı), "passed" en az bir kez pas
 * geçilmiş ama süre bitene kadar cevaplanmamış.
 */
/** Who may play: guests too, signed-in players only, or nobody but staff. */
export const siteMode = pgEnum("site_mode", SITE_MODES);

export const gameAnswerOutcome = pgEnum("game_answer_outcome", [
  "correct", "wrong", "passed", "unanswered",
]);

/**
 * Soru havuzunun ve oyun oturumunun dili. Varsayılan 'tr': mevcut davranış
 * ve mevcut veri Türkçedir; 'en' yalnız açıkça istendiğinde girer. Var olan
 * satırlar migrasyonla 'tr' olur.
 */
export const locale = pgEnum("locale", ["tr", "en"]);

/**
 * Üyenin oyun sonunda soruya verdiği hüküm (Katman 3 inceleme modu).
 * "unsure" cezasızdır: "bilemedim" ≠ "soru hatalı".
 */
export const reviewVerdict = pgEnum("review_verdict", ["sound", "broken", "unsure"]);


// ---------------------------------------------------------------------------
// Kullanıcı — Auth.js v5'in users tablosunu genişletir
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  // --- Auth.js v5 Drizzle adapter'ının beklediği alanlar (isimleri değişmemeli)
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),

  // --- rolla'ya özel alanlar
  role: userRole("role").notNull().default("user"),

  /**
   * Güven skoru 0-1. Sonuçlanmış şikâyetlerden ve altın sorulardan hesaplanır.
   * Pilotta kullanılmasa bile sinyaller İLK GÜNDEN toplanmalı; yoksa skoru
   * geriye dönük hesaplayacak veri olmaz.
   */
  trustScore: real("trust_score").notNull().default(0.5),
  reportsResolved: integer("reports_resolved").notNull().default(0),
  reportsAccurate: integer("reports_accurate").notNull().default(0),
  goldSeen: integer("gold_seen").notNull().default(0),
  goldCorrect: integer("gold_correct").notNull().default(0),

  /** Toplu geri alma sonrası işaretlenir; katkıları artık ağırlık taşımaz. */
  contributionsRevokedAt: timestamp("contributions_revoked_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Auth.js v5 Drizzle adapter tabloları. Sütun adları adapter tarafından
 * sabittir (snake_case OAuth alanları dâhil) — değiştirilirse giriş kırılır.
 * Discord + Google OAuth için accounts/sessions/verification_tokens yeter;
 * WebAuthn kullanılmadığı için authenticators tablosu yok.
 */
export const accounts = pgTable("accounts", {
  userId: text("user_id").notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  provider: text("provider").notNull(),
  providerAccountId: text("provider_account_id").notNull(),
  refresh_token: text("refresh_token"),
  access_token: text("access_token"),
  expires_at: integer("expires_at"),
  token_type: text("token_type"),
  scope: text("scope"),
  id_token: text("id_token"),
  session_state: text("session_state"),
}, (t) => ({
  pk: primaryKey({ columns: [t.provider, t.providerAccountId] }),
}));

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: text("user_id").notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable("verification_tokens", {
  identifier: text("identifier").notNull(),
  token: text("token").notNull(),
  expires: timestamp("expires", { mode: "date" }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.identifier, t.token] }),
}));

// ---------------------------------------------------------------------------
// Soru havuzu
// ---------------------------------------------------------------------------

export const questions = pgTable("questions", {
  id: serial("id").primaryKey(),

  /**
   * Havuzun dili. Harf kapsamı CHECK'i buna bağlıdır: tr 26 harf, en a–z'den
   * x hariç. İki havuzun id'leri (madde/entry) çakışabildiği için bir oyunu
   * yalnız kendi dilinin soruları kurar.
   */
  locale: locale("locale").notNull().default("tr"),

  /**
   * Halkadaki harf. Türkçe kapsam 26 harf: a b c ç d e f g h i k l m n o ö p r s ş
   * t u ü v y z. Dışarıda: ğ (kelime başı yok), ı ve j (havuz çok sığ),
   * x w q (Türkçe alfabesi dışı). İngilizce kapsam için bkz. ENGLISH_ALPHABET.
   */
  letter: varchar("letter", { length: 1 }).notNull(),
  clue: text("clue").notNull(),
  category: text("category"),

  difficulty: integer("difficulty").notNull().default(2), // 1 kolay … 3 zor
  /**
   * "estimate" = tdk_refine'ın vekil puanı, "frequency" = frekans listesi,
   * "play" = gerçek doğru bilme oranı. Oynanış verisi biriktikçe "play"e döner
   * ve bu, elimizdeki en iyi zorluk ölçüsüdür.
   */
  difficultySource: text("difficulty_source").notNull().default("estimate"),

  style: questionStyle("style").notNull().default("duz"),
  status: questionStatus("status").notNull().default("draft"),

  /** tdk_refine çıktısındaki madde_id — üretim kaynağına geri izlenebilirlik. */
  sourceMaddeId: integer("source_madde_id"),
  /** tdk_refine'ın cevap_siziyor işareti: ipucu kökü ele veriyor olabilir. */
  clueLeaksRoot: boolean("clue_leaks_root").notNull().default(false),

  /** Altın soru: doğruluğu bilinen, denetim akışına gizlice karıştırılan tohum. */
  isGold: boolean("is_gold").notNull().default(false),
  goldExpectation: goldExpectation("gold_expectation"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Oyun kurulumu tek bir dilin havuzunu tarar; index o yüzden dille başlar.
  letterStatusIdx: index("questions_letter_status_idx").on(t.locale, t.letter, t.status),

  // Kapsam dışı harf veya geçersiz zorluk DB'ye hiç giremesin — üretim
  // hattı otomatik olduğu için tek bir hatalı satır sessizce yayına çıkar.
  // Harf listeleri lib/alphabet.ts'ten gelir: iki taraf ayrı yazılırsa kayar.
  letterInScope: check("questions_letter_in_scope",
    sql`(${t.locale} = 'tr' AND ${t.letter} IN (${lettersOfScope(TURKISH_ALPHABET)}))
        OR (${t.locale} = 'en' AND ${t.letter} IN (${lettersOfScope(ENGLISH_ALPHABET)}))`),
  difficultyRange: check("questions_difficulty_range",
    sql`${t.difficulty} BETWEEN 1 AND 3`),
  goldConsistent: check("questions_gold_consistent",
    sql`(${t.isGold} = false AND ${t.goldExpectation} IS NULL)
        OR (${t.isGold} = true AND ${t.goldExpectation} IS NOT NULL)`),
}));

export const acceptedAnswers = pgTable("accepted_answers", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),

  answerText: text("answer_text").notNull(),
  /** ç→c, ğ→g, ı→i, ö→o, ş→s, ü→u + küçük harf. Eşleşme bunun üzerinden. */
  normalizedAnswer: text("normalized_answer").notNull(),
  isCanonical: boolean("is_canonical").notNull().default(false),

  origin: answerOrigin("origin").notNull().default("seed"),
  /** Sonradan eklendiyse hangi revizyonla eklendi — geri alma bunu kullanır. */
  revisionId: integer("revision_id"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Tek unique index hem benzersizliği hem cevap aramasını karşılar;
  // aynı sütunlara ikinci bir düz index eklemek saf yazma maliyetidir.
  uniqPerQuestion: uniqueIndex("accepted_answers_uniq").on(t.questionId, t.normalizedAnswer),
}));

// ---------------------------------------------------------------------------
// Oyun oturumları — bir turun kaydı
// ---------------------------------------------------------------------------

export const gameSessions = pgTable("game_sessions", {
  id: serial("id").primaryKey(),
  /** Anonim oyun mümkün — giriş yapmamış oyuncuda null kalır. */
  userId: text("user_id").references(() => users.id),

  /** Oturum hangi dilin havuzundan kuruldu; oyun hep o dilin sorularını içerir. */
  locale: locale("locale").notNull().default("tr"),

  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** Oturum bitince dolar; devam eden oyunda null. */
  endedAt: timestamp("ended_at", { withTimezone: true }),
  /** Fiilen ne kadar sürdü (endedAt - startedAt, saniye) — bitince yazılır. */
  durationSeconds: integer("duration_seconds"),

  correctCount: integer("correct_count").notNull().default(0),
  wrongCount: integer("wrong_count").notNull().default(0),
  passCount: integer("pass_count").notNull().default(0),

  /**
   * SHA-256 (hex) of the guest's browser key; set only on guest games
   * (user_id null). The raw key lives only in the guest's cookie.
   */
  guestKeyHash: text("guest_key_hash"),
}, (t) => ({
  guestIdx: index("game_sessions_guest_idx").on(t.guestKeyHash).where(sql`${t.guestKeyHash} IS NOT NULL`),
}));

/**
 * Site-wide settings. The app uses one row, key 'site'; the key column exists
 * so tests can work on rows of their own without touching the live one.
 */
export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  mode: siteMode("mode").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  /** null = changed automatically (the guest fuse). */
  changedBy: text("changed_by").references(() => users.id, { onDelete: "set null" }),
  reason: text("reason").notNull(),
});

/**
 * Oturum açılırken seçilen her soru için bir satır önceden yazılır
 * (outcome='unanswered'). Pas/cevap geldikçe bu satır UPDATE edilir,
 * yeni satır eklenmez — (session_id, letter) unique index'i bunu korur.
 */
export const gameAnswers = pgTable("game_answers", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull()
    .references(() => gameSessions.id, { onDelete: "cascade" }),
  questionId: integer("question_id").notNull()
    .references(() => questions.id),
  letter: varchar("letter", { length: 1 }).notNull(),

  /** Oyuncunun yazdığı ham metin — normalize edilmemiş. */
  submittedAnswer: text("submitted_answer"),
  outcome: gameAnswerOutcome("outcome").notNull().default("unanswered"),

  answeredAt: timestamp("answered_at", { withTimezone: true }),
  elapsedMs: integer("elapsed_ms"),
}, (t) => ({
  // Aynı oturumda bir harf bir kez yer alır.
  uniqPerSession: uniqueIndex("game_answers_session_letter_uniq").on(t.sessionId, t.letter),
}));

// ---------------------------------------------------------------------------
// Katman 2 — oynanış telemetrisi (bedava triyaj)
// ---------------------------------------------------------------------------

export const questionStats = pgTable("question_stats", {
  questionId: integer("question_id").primaryKey()
    .references(() => questions.id, { onDelete: "cascade" }),

  shown: integer("shown").notNull().default(0),
  correct: integer("correct").notNull().default(0),
  wrong: integer("wrong").notNull().default(0),
  passed: integer("passed").notNull().default(0),
  /** Anında pas = tanım anlaşılmıyor sinyali. */
  instantPass: integer("instant_pass").notNull().default(0),
  avgAnswerMs: integer("avg_answer_ms"),

  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Reddedilen cevaplar — kabul[] boşluklarını bulan asıl tablo.
 * 40 kişi aynı kelimeyi yazıp reddedildiyse ya o da geçerli bir cevaptır
 * ya da tanım yanlış kelimeyi tarif ediyordur. Her denemeyi değil,
 * cevap başına sayacı tutar; tablo sınırlı büyür.
 */
export const rejectedAnswers = pgTable("rejected_answers", {
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  normalizedAnswer: text("normalized_answer").notNull(),
  count: integer("count").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.questionId, t.normalizedAnswer] }),
  // Kısmi index: tablo her yanlış cevapla büyür ama denetim kuyruğu sadece
  // tekrar edenlerle ilgilenir. Index'i küçük tutar.
  hotIdx: index("rejected_answers_hot_idx").on(t.count).where(sql`${t.count} >= 5`),
}));

// ---------------------------------------------------------------------------
// Katman 3 — şikâyet ve denetim
// ---------------------------------------------------------------------------

export const questionReports = pgTable("question_reports", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),

  type: reportType("type").notNull(),

  /**
   * Serbest metin öneri. SADECE moderator/admin doldurabilir ve konsensüs
   * ne olursa olsun otomatik uygulanmaz — vandalizm ve içerik enjeksiyonu
   * yüzeyi. Normal üye sadece type işaretler.
   */
  suggestedAnswer: text("suggested_answer"),

  /** Şikâyet anında kullanıcının yazdığı cevap — serbest metinden değerli. */
  userTypedAnswer: text("user_typed_answer"),
  sessionId: integer("session_id").notNull()
    .references(() => gameSessions.id),

  /**
   * Şikâyetçinin kısa açıklaması. suggestedAnswer'dan farklı: o, uygulanacak
   * bir öneridir ve moderatöre kısıtlıdır; bu sadece okunacak bir nottur,
   * hiçbir otomatik işleme girmez.
   *
   * "Cevabım kabul edilmeliydi" için gerekmez — userTypedAnswer oyuncunun
   * yazdığını zaten tutuyor. Asıl işe yaradığı yer bad_clue: bir sorunun
   * neden bozuk olduğunu tür seçiminden anlamanın yolu yok.
   */
  note: text("note"),

  /** Üyenin şikâyet anındaki güven skoru; sonradan değişse de karar dondurulur. */
  weightAtReport: real("weight_at_report").notNull().default(0.5),

  status: reportStatus("status").notNull().default("pending"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedByUserId: text("resolved_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Bir üye aynı soruya aynı türden bir kez şikâyet edebilir
  uniqPerUser: uniqueIndex("question_reports_uniq").on(t.questionId, t.userId, t.type),
  noteLength: check("question_reports_note_length",
    sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
  queueIdx: index("question_reports_queue_idx").on(t.status, t.questionId),
  byUserIdx: index("question_reports_by_user_idx").on(t.userId, t.status),
}));

/**
 * Değişiklik defteri — yalnızca ekleme yapılır, satır güncellenmez.
 * Toplu geri almayı mümkün kılan tablo budur.
 */
export const questionRevisions = pgTable("question_revisions", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),

  type: revisionType("type").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"),

  /** Bu değişikliği tetikleyen şikâyetler. Geri alma bunun üzerinden yürür. */
  sourceReportIds: integer("source_report_ids").array().notNull().default(sql`'{}'`),

  /** null ise konsensüs otomatik uyguladı; doluysa moderatör elle yaptı. */
  appliedByUserId: text("applied_by_user_id").references(() => users.id),

  revertedAt: timestamp("reverted_at", { withTimezone: true }),
  revertedByUserId: text("reverted_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byQuestionIdx: index("question_revisions_by_question_idx").on(t.questionId),
  liveIdx: index("question_revisions_live_idx").on(t.revertedAt),
}));

// ---------------------------------------------------------------------------
// Katman 3 — oyun sonu inceleme ("sözlük kontrolü" modu)
// ---------------------------------------------------------------------------

/**
 * Üyenin oynadığı bir soruya verdiği hüküm: sağlam mı, bilerek bozuk mu,
 * emin mi değil mi. Şikâyetten farkı: her soru için istenir, serbest metin
 * yoktur, "unsure" cezasızdır. Uç noktası (route/endpoint) sonraya aittir —
 * burada yalnız tablo ve ilişkiler durur, ki sonraki görevlere şema değişikliği kalmasın.
 */
export const questionReviews = pgTable("question_reviews", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),

  verdict: reviewVerdict("verdict").notNull(),

  /** Üyenin tüm katkılarını geri almak incelemeyi de geçersiz kılar. */
  revertedAt: timestamp("reverted_at", { withTimezone: true }),
  revertedByUserId: text("reverted_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Bir üye bir soruyu bir kez yargılar; fikri değişirse satır güncellenir,
  // yeni satır girmez.
  uniqPerUser: uniqueIndex("question_reviews_uniq").on(t.questionId, t.userId),
  // "Bu üyenin bütün incelemeleri": geri alınanlar dâhil, en yeniden eskiye.
  byUserIdx: index("question_reviews_by_user_idx").on(t.userId, t.createdAt),
  // "Bu sorunun canlı incelemeleri": kısmi index — geri alınmış satırlar
  // index'te yer kaplamaz.
  liveByIdx: index("question_reviews_live_idx").on(t.questionId).where(sql`${t.revertedAt} IS NULL`),
}));

// ---------------------------------------------------------------------------
// İlişkiler
// ---------------------------------------------------------------------------

export const questionsRelations = relations(questions, ({ many, one }) => ({
  answers: many(acceptedAnswers),
  reports: many(questionReports),
  revisions: many(questionRevisions),
  reviews: many(questionReviews),
  stats: one(questionStats, {
    fields: [questions.id], references: [questionStats.questionId],
  }),
}));

export const acceptedAnswersRelations = relations(acceptedAnswers, ({ one }) => ({
  question: one(questions, {
    fields: [acceptedAnswers.questionId], references: [questions.id],
  }),
}));

export const questionReportsRelations = relations(questionReports, ({ one }) => ({
  question: one(questions, {
    fields: [questionReports.questionId], references: [questions.id],
  }),
  user: one(users, {
    fields: [questionReports.userId], references: [users.id],
  }),
  session: one(gameSessions, {
    fields: [questionReports.sessionId], references: [gameSessions.id],
  }),
}));

export const questionRevisionsRelations = relations(questionRevisions, ({ one }) => ({
  question: one(questions, {
    fields: [questionRevisions.questionId], references: [questions.id],
  }),
}));

export const questionReviewsRelations = relations(questionReviews, ({ one }) => ({
  question: one(questions, {
    fields: [questionReviews.questionId], references: [questions.id],
  }),
  user: one(users, {
    fields: [questionReviews.userId], references: [users.id],
  }),
}));
