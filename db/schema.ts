/**
 * rolla — question pool & moderation schema (Drizzle / PostgreSQL 16)
 *
 * Design principle: a question row is NEVER mutated without an audit trail.
 * Every edit writes a row to question_revisions linking the triggering reports,
 * enabling transactional bulk revocation of a member's contributions.
 */

import { relations, sql } from "drizzle-orm";
import {
  boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey,
  real, serial, text, timestamp, uniqueIndex, varchar,
} from "drizzle-orm/pg-core";

import { ENGLISH_ALPHABET, TURKISH_ALPHABET } from "../lib/alphabet";
import { SITE_MODES } from "../lib/site-mode-values";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * SQL literal list for the letter-scope CHECK constraint (`'a','b',...`).
 * Sourced from lib/alphabet.ts so the alphabet has a single source of truth.
 */
function lettersOfScope(alphabet: readonly string[]) {
  return sql.raw(alphabet.map((letter) => `'${letter}'`).join(","));
}

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRole = pgEnum("user_role", ["user", "moderator", "admin"]);

export const questionStatus = pgEnum("question_status", [
  "draft",        // generated, not yet live
  "active",       // playable in rounds
  "quarantined",  // pulled from play pending moderator review
  "retired",      // permanently removed
]);

export const reportType = pgEnum("report_type", [
  "wrong_answer",     // accepted answer does not match the clue
  "bad_clue",         // clue is unclear or broken
  "alt_answer_valid", // player's submitted answer should also be accepted
  "inappropriate",    // inappropriate content
]);

export const reportStatus = pgEnum("report_status", [
  "pending", "applied", "rejected", "reverted",
]);

export const revisionType = pgEnum("revision_type", [
  "answer_added", "answer_removed", "clue_edited",
  "difficulty_changed", "status_changed",
]);

/** Known-outcome seed expectation for gold audit questions. */
export const goldExpectation = pgEnum("gold_expectation", ["sound", "broken"]);

/**
 * Clue writing style. "plain" = straightforward dictionary definition,
 * "playful" = witty or conversational clue (~15% target mix).
 */
export const questionStyle = pgEnum("question_style", ["plain", "playful"]);

export const answerOrigin = pgEnum("answer_origin", [
  "seed",       // initial import
  "moderator",  // added manually by a moderator
  "consensus",  // promoted via member consensus
]);

/** Who may play: guests too, signed-in players only, or nobody but staff. */
export const siteMode = pgEnum("site_mode", SITE_MODES);

/**
 * Terminal or open outcome of a single letter in a game session.
 * "unanswered" (never reached) is tracked separately from "passed"
 * (explicitly skipped at least once before timeout).
 */
export const gameAnswerOutcome = pgEnum("game_answer_outcome", [
  "correct", "wrong", "passed", "unanswered",
]);

/** Language of a question pool and game session ('tr' default, 'en' opt-in). */
export const locale = pgEnum("locale", ["tr", "en"]);

/**
 * Reviewer verdict on a question after a round.
 * "unsure" carries no penalty.
 */
export const reviewVerdict = pgEnum("review_verdict", ["sound", "broken", "unsure"]);


// ---------------------------------------------------------------------------
// Users — extends Auth.js v5 users table
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  // --- Auth.js v5 Drizzle adapter required columns (names must not change)
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),

  // --- rolla-specific columns
  role: userRole("role").notNull().default("user"),

  /** Trust score in [0, 1] derived from resolved reports and gold questions. */
  trustScore: real("trust_score").notNull().default(0.5),
  reportsResolved: integer("reports_resolved").notNull().default(0),
  reportsAccurate: integer("reports_accurate").notNull().default(0),
  goldSeen: integer("gold_seen").notNull().default(0),
  goldCorrect: integer("gold_correct").notNull().default(0),

  /** Set after bulk contribution revocation; prevents further reports or reviews. */
  contributionsRevokedAt: timestamp("contributions_revoked_at", { withTimezone: true }),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Auth.js v5 Drizzle adapter tables. Column names (including snake_case OAuth
 * fields) are fixed by the adapter.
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
// Question pool
// ---------------------------------------------------------------------------

export const questions = pgTable("questions", {
  id: serial("id").primaryKey(),

  /**
   * Pool language. Letter-scope CHECK depends on this: 'tr' has 26 letters,
   * 'en' has 25 letters (no 'x'). Source entry IDs can overlap across
   * dictionaries, so each game draws strictly from one locale.
   */
  locale: locale("locale").notNull().default("tr"),

  /**
   * Ring letter. Turkish uses 26 letters (excludes ğ, ı, j, x, w, q);
   * English uses 25 letters (excludes x). See lib/alphabet.ts.
   */
  letter: varchar("letter", { length: 1 }).notNull(),
  clue: text("clue").notNull(),
  category: text("category"),

  difficulty: integer("difficulty").notNull().default(2), // 1 easy .. 3 hard
  /**
   * "estimate" = dictionary heuristic score, "frequency" = corpus frequency list,
   * "play" = observed accuracy rate from live gameplay.
   */
  difficultySource: text("difficulty_source").notNull().default("estimate"),

  style: questionStyle("style").notNull().default("plain"),
  status: questionStatus("status").notNull().default("draft"),

  /** Source dictionary entry ID for traceability during clue syncs. */
  sourceEntryId: integer("source_entry_id"),
  /** Flagged by dictionary refinement when the clue may leak the answer root. */
  clueLeaksRoot: boolean("clue_leaks_root").notNull().default(false),

  /** Gold question with a known expected verdict mixed into review queues. */
  isGold: boolean("is_gold").notNull().default(false),
  goldExpectation: goldExpectation("gold_expectation"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Game setup filters by locale, letter, and active status.
  letterStatusIdx: index("questions_letter_status_idx").on(t.locale, t.letter, t.status),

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
  /** ASCII-folded lowercase form used for answer matching (db/normalize.ts). */
  normalizedAnswer: text("normalized_answer").notNull(),
  isCanonical: boolean("is_canonical").notNull().default(false),

  origin: answerOrigin("origin").notNull().default("seed"),
  /** Revision that added this answer (used when reverting contributions). */
  revisionId: integer("revision_id"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uniqPerQuestion: uniqueIndex("accepted_answers_uniq").on(t.questionId, t.normalizedAnswer),
}));

// ---------------------------------------------------------------------------
// Game sessions
// ---------------------------------------------------------------------------

export const gameSessions = pgTable("game_sessions", {
  id: serial("id").primaryKey(),
  /** Signed-in player; null for guest sessions. */
  userId: text("user_id").references(() => users.id),

  locale: locale("locale").notNull().default("tr"),

  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set when the round ends; null while in progress. */
  endedAt: timestamp("ended_at", { withTimezone: true }),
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
 * One row per selected letter is pre-inserted when a session starts
 * (outcome='unanswered') and updated in place as answers or passes arrive.
 */
export const gameAnswers = pgTable("game_answers", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull()
    .references(() => gameSessions.id, { onDelete: "cascade" }),
  questionId: integer("question_id").notNull()
    .references(() => questions.id),
  letter: varchar("letter", { length: 1 }).notNull(),
  /** Null for rounds dealt before question snapshots were introduced. */
  questionSnapshot: jsonb("question_snapshot").$type<{
    clue: string;
    answers: Pick<typeof acceptedAnswers.$inferSelect, "answerText" | "normalizedAnswer" | "isCanonical">[];
  }>(),

  /** Raw text typed by the player before normalization. */
  submittedAnswer: text("submitted_answer"),
  outcome: gameAnswerOutcome("outcome").notNull().default("unanswered"),

  answeredAt: timestamp("answered_at", { withTimezone: true }),
  elapsedMs: integer("elapsed_ms"),
}, (t) => ({
  uniqPerSession: uniqueIndex("game_answers_session_letter_uniq").on(t.sessionId, t.letter),
}));

// ---------------------------------------------------------------------------
// Gameplay telemetry
// ---------------------------------------------------------------------------

export const questionStats = pgTable("question_stats", {
  questionId: integer("question_id").primaryKey()
    .references(() => questions.id, { onDelete: "cascade" }),

  shown: integer("shown").notNull().default(0),
  correct: integer("correct").notNull().default(0),
  wrong: integer("wrong").notNull().default(0),
  passed: integer("passed").notNull().default(0),
  /** Fast pass on first touch, indicating the clue may be confusing. */
  instantPass: integer("instant_pass").notNull().default(0),
  avgAnswerMs: integer("avg_answer_ms"),

  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Aggregated counts of rejected answers per question to surface missing
 * valid synonyms without storing unbounded per-attempt rows.
 */
export const rejectedAnswers = pgTable("rejected_answers", {
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  normalizedAnswer: text("normalized_answer").notNull(),
  count: integer("count").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.questionId, t.normalizedAnswer] }),
  // Partial index: triage only inspects recurring misses.
  hotIdx: index("rejected_answers_hot_idx").on(t.count).where(sql`${t.count} >= 5`),
}));

// ---------------------------------------------------------------------------
// Moderation & reporting
// ---------------------------------------------------------------------------

export const questionReports = pgTable("question_reports", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),

  type: reportType("type").notNull(),

  /** Moderator-only suggested answer; never populated or auto-applied from player input. */
  suggestedAnswer: text("suggested_answer"),

  /** Answer the player typed during the reported session. */
  userTypedAnswer: text("user_typed_answer"),
  sessionId: integer("session_id").notNull()
    .references(() => gameSessions.id),

  /** Optional short explanation from the reporter (bounded to 500 chars). */
  note: text("note"),

  /** Reporter's trust score snapshot at submission time. */
  weightAtReport: real("weight_at_report").notNull().default(0.5),

  status: reportStatus("status").notNull().default("pending"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedByUserId: text("resolved_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uniqPerUser: uniqueIndex("question_reports_uniq").on(t.questionId, t.userId, t.type),
  noteLength: check("question_reports_note_length",
    sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
  queueIdx: index("question_reports_queue_idx").on(t.status, t.questionId),
  byUserIdx: index("question_reports_by_user_idx").on(t.userId, t.status),
}));

/** Full original rows whose session link could not be verified before migration 0005. */
export const legacyQuestionReports = pgTable("legacy_question_reports", {
  id: integer("id").primaryKey(),
  report: jsonb("report").notNull(),
});

/**
 * Append-only revision ledger enabling transactional reversion of moderator
 * or member-driven edits.
 */
export const questionRevisions = pgTable("question_revisions", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),

  type: revisionType("type").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"),

  /** Report IDs that triggered this revision. */
  sourceReportIds: integer("source_report_ids").array().notNull().default(sql`'{}'`),

  /** Null when applied by consensus; otherwise the acting moderator's user ID. */
  appliedByUserId: text("applied_by_user_id").references(() => users.id),

  revertedAt: timestamp("reverted_at", { withTimezone: true }),
  revertedByUserId: text("reverted_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byQuestionIdx: index("question_revisions_by_question_idx").on(t.questionId),
  liveIdx: index("question_revisions_live_idx").on(t.revertedAt),
}));

// ---------------------------------------------------------------------------
// Clue review verdicts
// ---------------------------------------------------------------------------

/**
 * Reviewer verdict on a played question ("sound", "broken", or "unsure").
 */
export const questionReviews = pgTable("question_reviews", {
  id: serial("id").primaryKey(),
  questionId: integer("question_id").notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),

  verdict: reviewVerdict("verdict").notNull(),

  /** Marked when a member's contributions are revoked in bulk. */
  revertedAt: timestamp("reverted_at", { withTimezone: true }),
  revertedByUserId: text("reverted_by_user_id").references(() => users.id),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uniqPerUser: uniqueIndex("question_reviews_uniq").on(t.questionId, t.userId),
  byUserIdx: index("question_reviews_by_user_idx").on(t.userId, t.createdAt),
  liveByIdx: index("question_reviews_live_idx").on(t.questionId).where(sql`${t.revertedAt} IS NULL`),
}));

// ---------------------------------------------------------------------------
// Relations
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
