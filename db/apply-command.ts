/**
 * Shared execution engine for `--apply --confirm` CLI commands (db:reset-pilot,
 * db:sync-clues): argument parsing, single-client connection, BEGIN, post-BEGIN
 * database name check, dry-run rollback, and sanitized error reporting.
 *
 * Output safety: prints only the connected host:port and database name, never
 * credentials or raw flag values.
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import type { DbExecutor } from "../lib/db-executor";

/**
 * Real transaction handle required by transactional commands; `rollback()` does
 * not exist on the shared pool so passing `sharedDb` fails type-checking.
 */
export type CommandTx = DbExecutor & { rollback(): never };

/** Thrown when `--confirm` does not match `current_database()`. */
export class RefusedConfirm extends Error {
  constructor(readonly expected: string) {
    super("refused");
  }
}

/** Marker thrown after dry-run work to roll back the transaction cleanly. */
export class DryRunRollback extends Error {}

const CONNECT_TIMEOUT_MS = 10_000;

export type ParsedApplyArgs = {
  apply: boolean;
  confirm: string | undefined;
  positional: string[];
  flagValues: Record<string, string>;
};

export function parseApplyArgs(
  argv: readonly string[],
  options: { help: string; valueFlags?: readonly string[]; allowPositional?: boolean },
): ParsedApplyArgs {
  const valueFlags = options.valueFlags ?? [];
  const parsed: ParsedApplyArgs = { apply: false, confirm: undefined, positional: [], flagValues: {} };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help") {
      console.log(options.help);
      process.exit(0);
    } else if (arg === "--apply") {
      parsed.apply = true;
    } else if (arg === "--confirm") {
      parsed.confirm = argv[++i];
      if (parsed.confirm === undefined) {
        console.error("--confirm requires a value: --confirm <database name>");
        process.exit(1);
      }
    } else if (arg.startsWith("--confirm=")) {
      parsed.confirm = arg.slice("--confirm=".length);
    } else {
      const valueFlag = valueFlags.find((flag) => arg === `--${flag}` || arg.startsWith(`--${flag}=`));
      if (valueFlag) {
        const value = arg.includes("=") ? arg.slice(`--${valueFlag}=`.length) : argv[++i];
        if (value === undefined) {
          console.error(`--${valueFlag} requires a value: --${valueFlag} <value>`);
          process.exit(1);
        }
        parsed.flagValues[valueFlag] = value;
      } else if (arg.startsWith("--")) {
        console.error("Unknown option; value hidden for safety.");
        process.exit(1);
      } else if (options.allowPositional) {
        parsed.positional.push(arg);
      } else {
        console.error("Unknown option; value hidden for safety.");
        process.exit(1);
      }
    }
  }

  return parsed;
}

function errorCode(error: unknown): string | undefined {
  let current = error as { code?: string; cause?: unknown } | undefined;
  while (current) {
    if (typeof current.code === "string") return current.code;
    current = current.cause as { code?: string; cause?: unknown } | undefined;
  }
  return undefined;
}

/**
 * Five-character SQLSTATE from PostgreSQL indicating COMMIT was rejected and
 * rolled back (excluding connection/unknown-outcome codes 08*, 57P*, 40003).
 */
export function commitWasRejected(code: string | undefined): boolean {
  return code !== undefined && /^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code);
}

const ERROR_SENTENCES: Record<string, string> = {
  ECONNREFUSED: "Could not connect to server; check host and port.",
  ECONNRESET: "Connection reset.",
  ETIMEDOUT: "Connection timed out.",
  ENOTFOUND: "Server hostname could not be resolved.",
  "28P01": "Authentication failed.",
  "3D000": "Database not found.",
  "53300": "Server connection limit reached.",
  "55P03": "Could not acquire table locks: the app may still be running. Stop the app and try again.",
  "40P01": "Deadlock: the app may still be running. Stop the app and try again.",
  "57P01": "Connection terminated by server.",
};

function describeError(error: unknown): string {
  const code = errorCode(error);
  const sentence = (code && ERROR_SENTENCES[code]) || "Database error.";
  return code ? `${sentence} (code ${code})` : sentence;
}

export type TransactionalCommand<Summary> = {
  label: string;
  work: (tx: CommandTx) => Promise<Summary>;
  print: (summary: Summary, target: string, applied: boolean) => void;
};

export async function runTransactionalCommand<Summary>(
  command: TransactionalCommand<Summary>,
  flags: { apply: boolean; confirm: string | undefined },
): Promise<void> {
  if (flags.confirm !== undefined && !flags.apply) {
    console.error("--confirm is only meaningful with --apply; dry runs change nothing.");
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set — check your .env file.");
    process.exit(1);
  }

  let target = "";
  let client: Client | undefined;
  let summary: Summary | undefined;
  let workFinished = false;

  try {
    client = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    });
    client.on("error", () => {});
    const db = drizzle(client);
    await client.connect();
    target = client.port ? `${client.host}:${client.port}` : client.host;

    await db.transaction(async (tx) => {
      // Verify database name inside the transaction after BEGIN on the exact writing connection.
      const nameResult = await tx.execute(sql`select current_database() as database`);
      const database = (nameResult.rows[0] as { database: string }).database;
      if (flags.apply && flags.confirm !== database) throw new RefusedConfirm(database);

      summary = await command.work(tx);
      workFinished = flags.apply;
      if (!flags.apply) throw new DryRunRollback();
    });

    command.print(summary!, target, true);
  } catch (error) {
    if (error instanceof DryRunRollback) {
      command.print(summary!, target, false);
    } else if (error instanceof RefusedConfirm) {
      console.error("--confirm name does not match the connected database; nothing changed.");
      console.error(`Expected: --confirm ${error.expected}`);
      process.exitCode = 1;
    } else if (workFinished && !commitWasRejected(errorCode(error))) {
      console.error("Connection lost while committing changes: outcome unknown.");
      console.error("Run a dry run (without flags) to inspect the database state.");
      process.exitCode = 1;
    } else {
      console.error(`${command.label} stopped: ${describeError(error)}`);
      process.exitCode = 1;
    }
  } finally {
    await client?.end().catch(() => {});
  }
}
