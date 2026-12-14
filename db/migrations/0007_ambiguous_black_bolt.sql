CREATE TYPE "public"."site_mode" AS ENUM('open', 'login', 'closed');--> statement-breakpoint
CREATE TABLE "site_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"mode" "site_mode" NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "guest_key_hash" text;--> statement-breakpoint
ALTER TABLE "site_settings" ADD CONSTRAINT "site_settings_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_sessions_guest_idx" ON "game_sessions" USING btree ("guest_key_hash") WHERE "game_sessions"."guest_key_hash" IS NOT NULL;