CREATE TYPE "public"."answer_origin" AS ENUM('seed', 'moderator', 'consensus');--> statement-breakpoint
CREATE TYPE "public"."gold_expectation" AS ENUM('sound', 'broken');--> statement-breakpoint
CREATE TYPE "public"."question_status" AS ENUM('draft', 'active', 'quarantined', 'retired');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('pending', 'applied', 'rejected', 'reverted');--> statement-breakpoint
CREATE TYPE "public"."report_type" AS ENUM('wrong_answer', 'bad_clue', 'alt_answer_valid', 'inappropriate');--> statement-breakpoint
CREATE TYPE "public"."revision_type" AS ENUM('answer_added', 'answer_removed', 'clue_edited', 'difficulty_changed', 'status_changed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'moderator', 'admin');--> statement-breakpoint
CREATE TABLE "accepted_answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" integer NOT NULL,
	"answer_text" text NOT NULL,
	"normalized_answer" text NOT NULL,
	"is_canonical" boolean DEFAULT false NOT NULL,
	"origin" "answer_origin" DEFAULT 'seed' NOT NULL,
	"revision_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"type" "report_type" NOT NULL,
	"suggested_answer" text,
	"user_typed_answer" text,
	"session_id" text,
	"weight_at_report" real DEFAULT 0.5 NOT NULL,
	"status" "report_status" DEFAULT 'pending' NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_revisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" integer NOT NULL,
	"type" "revision_type" NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"source_report_ids" integer[] DEFAULT '{}' NOT NULL,
	"applied_by_user_id" text,
	"reverted_at" timestamp with time zone,
	"reverted_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_stats" (
	"question_id" integer PRIMARY KEY NOT NULL,
	"shown" integer DEFAULT 0 NOT NULL,
	"correct" integer DEFAULT 0 NOT NULL,
	"wrong" integer DEFAULT 0 NOT NULL,
	"passed" integer DEFAULT 0 NOT NULL,
	"instant_pass" integer DEFAULT 0 NOT NULL,
	"avg_answer_ms" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"letter" varchar(1) NOT NULL,
	"clue" text NOT NULL,
	"category" text,
	"difficulty" integer DEFAULT 2 NOT NULL,
	"difficulty_source" text DEFAULT 'estimate' NOT NULL,
	"status" "question_status" DEFAULT 'draft' NOT NULL,
	"source_madde_id" integer,
	"clue_leaks_root" boolean DEFAULT false NOT NULL,
	"is_gold" boolean DEFAULT false NOT NULL,
	"gold_expectation" "gold_expectation",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rejected_answers" (
	"question_id" integer NOT NULL,
	"normalized_answer" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rejected_answers_question_id_normalized_answer_pk" PRIMARY KEY("question_id","normalized_answer")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text,
	"image" text,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"trust_score" real DEFAULT 0.5 NOT NULL,
	"reports_resolved" integer DEFAULT 0 NOT NULL,
	"reports_accurate" integer DEFAULT 0 NOT NULL,
	"gold_seen" integer DEFAULT 0 NOT NULL,
	"gold_correct" integer DEFAULT 0 NOT NULL,
	"contributions_revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accepted_answers" ADD CONSTRAINT "accepted_answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_reports" ADD CONSTRAINT "question_reports_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_reports" ADD CONSTRAINT "question_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_reports" ADD CONSTRAINT "question_reports_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_applied_by_user_id_users_id_fk" FOREIGN KEY ("applied_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_revisions" ADD CONSTRAINT "question_revisions_reverted_by_user_id_users_id_fk" FOREIGN KEY ("reverted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_stats" ADD CONSTRAINT "question_stats_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rejected_answers" ADD CONSTRAINT "rejected_answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accepted_answers_lookup_idx" ON "accepted_answers" USING btree ("question_id","normalized_answer");--> statement-breakpoint
CREATE UNIQUE INDEX "accepted_answers_uniq" ON "accepted_answers" USING btree ("question_id","normalized_answer");--> statement-breakpoint
CREATE UNIQUE INDEX "question_reports_uniq" ON "question_reports" USING btree ("question_id","user_id","type");--> statement-breakpoint
CREATE INDEX "question_reports_queue_idx" ON "question_reports" USING btree ("status","question_id");--> statement-breakpoint
CREATE INDEX "question_reports_by_user_idx" ON "question_reports" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "question_revisions_by_question_idx" ON "question_revisions" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "question_revisions_live_idx" ON "question_revisions" USING btree ("reverted_at");--> statement-breakpoint
CREATE INDEX "questions_letter_status_idx" ON "questions" USING btree ("letter","status");--> statement-breakpoint
CREATE INDEX "rejected_answers_hot_idx" ON "rejected_answers" USING btree ("count");