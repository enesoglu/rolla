CREATE TYPE "public"."locale" AS ENUM('tr', 'en');--> statement-breakpoint
CREATE TYPE "public"."review_verdict" AS ENUM('sound', 'broken', 'unsure');--> statement-breakpoint
CREATE TABLE "question_reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"verdict" "review_verdict" NOT NULL,
	"reverted_at" timestamp with time zone,
	"reverted_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "questions" DROP CONSTRAINT "questions_letter_in_scope";--> statement-breakpoint
DROP INDEX "questions_letter_status_idx";--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "locale" "locale" DEFAULT 'tr' NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "locale" "locale" DEFAULT 'tr' NOT NULL;--> statement-breakpoint
ALTER TABLE "question_reviews" ADD CONSTRAINT "question_reviews_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_reviews" ADD CONSTRAINT "question_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_reviews" ADD CONSTRAINT "question_reviews_reverted_by_user_id_users_id_fk" FOREIGN KEY ("reverted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_reviews_uniq" ON "question_reviews" USING btree ("question_id","user_id");--> statement-breakpoint
CREATE INDEX "question_reviews_by_user_idx" ON "question_reviews" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "question_reviews_live_idx" ON "question_reviews" USING btree ("question_id") WHERE "question_reviews"."reverted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "questions_letter_status_idx" ON "questions" USING btree ("locale","letter","status");--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_letter_in_scope" CHECK (("questions"."locale" = 'tr' AND "questions"."letter" IN ('a','b','c','ç','d','e','f','g','h','i','k','l','m','n','o','ö','p','r','s','ş','t','u','ü','v','y','z'))
        OR ("questions"."locale" = 'en' AND "questions"."letter" IN ('a','b','c','d','e','f','g','h','i','j','k','l','m','n','o','p','q','r','s','t','u','v','w','y','z')));