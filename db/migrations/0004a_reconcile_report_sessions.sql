-- Runs only on databases that have yet to apply 0005. Keep the complete original
-- report (including its text session_id) when the link cannot be verified.
CREATE TABLE IF NOT EXISTS "legacy_question_reports" (
	"id" integer PRIMARY KEY NOT NULL,
	"report" jsonb NOT NULL
);
--> statement-breakpoint
LOCK TABLE "question_reports" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
WITH unlinked AS (
	DELETE FROM "question_reports" AS report
	WHERE NOT EXISTS (
		SELECT 1
		FROM "game_sessions" AS session
		JOIN "game_answers" AS answer ON answer."session_id" = session."id"
		WHERE session."id" = CASE
			WHEN pg_input_is_valid(report."session_id", 'integer') THEN report."session_id"::integer
		END
		AND session."user_id" = report."user_id"
		AND answer."question_id" = report."question_id"
	)
	RETURNING report.*
)
INSERT INTO "legacy_question_reports" ("id", "report")
SELECT "id", to_jsonb(unlinked) FROM unlinked;
