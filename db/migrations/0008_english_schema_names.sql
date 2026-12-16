ALTER TYPE "public"."question_style" RENAME VALUE 'duz' TO 'plain';--> statement-breakpoint
ALTER TYPE "public"."question_style" RENAME VALUE 'zipir' TO 'playful';--> statement-breakpoint
ALTER TABLE "questions" ALTER COLUMN "style" SET DEFAULT 'plain';--> statement-breakpoint
ALTER TABLE "questions" RENAME COLUMN "source_madde_id" TO "source_entry_id";
