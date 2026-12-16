/**
 * Seed generated clues into PostgreSQL.
 *
 *   npm run db:seed                          # data/sample_clues.jsonl, active
 *   npm run db:seed '--' data/x.jsonl        # custom JSONL file
 *   npm run db:seed '--' data/x.jsonl draft  # insert as draft
 *   npm run db:seed '--' data/x.jsonl draft --locale en   # English pool
 *
 * Quote `--` in PowerShell so npm passes flags through instead of parsing them.
 * Run `python tools/validate_clues.py` BEFORE seeding; this script writes data
 * without running dictionary validation.
 *
 * Idempotent: rows with an existing (locale, source_entry_id, clue) tuple are
 * skipped. Checks include locale because source dictionary IDs can collide
 * across Turkish and English sources.
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { acceptedAnswers, questions } from "./schema";
import { normalizeAnswer } from "./normalize";

type ClueRow = {
  letter?: string;
  clue?: string;
  accepted?: string[];
  difficulty?: number;
  style?: "plain" | "playful";
  /** Source dictionary entry ID. */
  source_entry_id?: number;
  skip?: boolean;
  reason?: string;
};

type SeedLocale = "tr" | "en";

/**
 * CLI arguments: positional (file, status) + `--locale tr|en`.
 * Exits immediately on unknown flags or invalid locales without echoing raw values.
 */
function parseArgs(argv: string[]): { locale: SeedLocale; positional: string[] } {
  const positional: string[] = [];
  let locale: SeedLocale = "tr";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--locale" || arg.startsWith("--locale=")) {
      locale = (arg === "--locale" ? argv[++i] : arg.slice("--locale=".length)) as SeedLocale;
      if (!["tr", "en"].includes(locale) || !locale) {
        // Never echo invalid values: a connection string or secret could be pasted by mistake.
        console.error("Invalid locale (expected tr or en).");
        process.exit(1);
      }
    } else if (arg.startsWith("--")) {
      console.error("Unknown option; value hidden for safety.");
      process.exit(1);
    } else {
      positional.push(arg);
    }
  }

  return { locale, positional };
}

const { locale, positional } = parseArgs(process.argv.slice(2));
// Default file is the Turkish sample; --locale en must explicitly specify a file.
if (locale === "en" && !positional[0]) {
  console.error("File path is required for --locale en: npm run db:seed '--' data/x.jsonl --locale en");
  process.exit(1);
}

const filePath = positional[0] ?? "data/sample_clues.jsonl";
const status = (positional[1] ?? "active") as "active" | "draft";

if (!["active", "draft"].includes(status)) {
  console.error(`Invalid status: ${status} (expected active or draft)`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set — check your .env file.");
  process.exit(1);
}

const rows: ClueRow[] = readFileSync(filePath, "utf-8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l, i) => {
    try {
      return JSON.parse(l) as ClueRow;
    } catch {
      // Avoid JSON.parse error details that may quote sensitive file contents.
      console.error(`${filePath} line ${i + 1}: invalid JSON.`);
      process.exit(1);
    }
  });

const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
const db = drizzle(pool);

let inserted = 0;
let skippedExisting = 0;
let skippedByGenerator = 0;
let answerCount = 0;
const problems: string[] = [];

try {
  for (const [i, row] of rows.entries()) {
    const lineNo = i + 1;

    if (row.skip) {
      skippedByGenerator++;
      continue;
    }

    if (!row.letter || !row.clue || !row.accepted?.length) {
      problems.push(`line ${lineNo}: missing required field, skipped`);
      continue;
    }
    const sourceId = row.source_entry_id;
    if (!sourceId) {
      problems.push(`line ${lineNo}: missing source_entry_id, skipped`);
      continue;
    }

    const existing = await db
      .select({ id: questions.id })
      .from(questions)
      .where(
        and(
          eq(questions.locale, locale),
          eq(questions.sourceEntryId, sourceId),
          eq(questions.clue, row.clue),
        ),
      )
      .limit(1);

    if (existing.length) {
      skippedExisting++;
      continue;
    }

    await db.transaction(async (tx) => {
      const [q] = await tx
        .insert(questions)
        .values({
          locale,
          letter: row.letter!,
          clue: row.clue!,
          difficulty: row.difficulty ?? 2,
          difficultySource: locale === "en" ? "frequency" : "estimate",
          style: row.style ?? "plain",
          status,
          sourceEntryId: sourceId,
        })
        .returning({ id: questions.id });

      const seen = new Set<string>();
      const values = [];
      for (const [idx, raw] of row.accepted!.entries()) {
        const normalized = normalizeAnswer(raw);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        values.push({
          questionId: q.id,
          answerText: raw,
          normalizedAnswer: normalized,
          isCanonical: idx === 0,
          origin: "seed" as const,
        });
      }

      if (!values.length) {
        throw new Error(`line ${lineNo}: no valid answers produced`);
      }

      await tx.insert(acceptedAnswers).values(values);
      answerCount += values.length;
    });

    inserted++;
  }

  console.log("=".repeat(56));
  console.log(`SEED — ${filePath} (locale: ${locale})`);
  console.log("=".repeat(56));
  console.log(`  Lines in file         : ${rows.length}`);
  console.log(`  Inserted questions    : ${inserted}  (status: ${status})`);
  console.log(`  Inserted answers      : ${answerCount}`);
  console.log(`  Skipped in file       : ${skippedByGenerator}`);
  console.log(`  Already in database   : ${skippedExisting}`);
  if (problems.length) {
    console.log(`\n  [!] Problem rows (${problems.length}):`);
    for (const p of problems) console.log(`      ${p}`);
  }
} catch (err) {
  console.error("\nSeed stopped with error:", err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
