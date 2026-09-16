CREATE TYPE "public"."question_style" AS ENUM('duz', 'zipir');--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "style" "question_style" DEFAULT 'duz' NOT NULL;