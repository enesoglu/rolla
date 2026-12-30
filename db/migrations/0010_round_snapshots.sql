-- Databases upgraded through the pre-0005 reconciliation already have this table.
CREATE TABLE IF NOT EXISTS "legacy_question_reports" (
	"id" integer PRIMARY KEY NOT NULL,
	"report" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_answers" ADD COLUMN "question_snapshot" jsonb;
