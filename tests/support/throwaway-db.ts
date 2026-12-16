/**
 * Throwaway databases for pilot-reset tests.
 *
 * Tests no longer LOCK the shared database: other test files write there,
 * and broad deletes or external locks caused contention. Instead, each test
 * file creates its own database (randomly named: it only drops what IT
 * created), applies drizzle-kit's migrations from db/migrations, runs its
 * checks, and drops the database at the end — even on failure. Counts become
 * exact rather than "at least", and a real `--apply --confirm <name>` run
 * can be exercised safely without touching another file's rows.
 *
 * Connection strings are NEVER printed: they contain credentials. This helper
 * prints nothing; it returns only the database NAME and the host:port label
 * pg actually connected to — both expected in command output.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** drizzle-kit migration SQL files (the `out` directory in drizzle.config.ts). */
const MIGRATIONS_DIR = "db/migrations";

export type ThrowawayDb = {
  /** Database name: `--confirm` expects this, and it appears in output. */
  name: string;
  /** Drizzle instance connected to this database. */
  db: NodePgDatabase;
  /** Actual host(:port) pg connected to — for output verification. */
  hostLabel: string;
  /** Connection string — NEVER printed, only passed as subprocess DATABASE_URL. */
  url: string;
  /** Drops the database and closes its own connection. */
  drop: () => Promise<void>;
};

/** New database name: lowercase letters, digits, underscores only. */
function databaseName(label: string): string {
  const name = `rolla_pilot_${label}_${process.pid}_${randomBytes(4).toString("hex")}`.toLowerCase();
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Invalid throwaway database label: ${label}`);
  }
  return name;
}

/**
 * Creates a throwaway database. Throws if creation fails (e.g. missing test
 * user privileges); attempts to drop partially created databases on failure.
 */
export async function createThrowawayDatabase(label: string): Promise<ThrowawayDb> {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL is not set — check your .env file.");

  const name = databaseName(label);
  const url = new URL(base);
  url.pathname = `/${name}`;

  const admin = new Client({ connectionString: base });
  await admin.connect();
  try {
    // Check where pg actually connected, not the URL: PGHOST etc. can route
    // to a different host than the URL says.
    if (!LOCAL_HOSTS.has(admin.host) && !admin.host.startsWith("/")) {
      throw new Error("Throwaway databases may only be created on a local server.");
    }
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }

  const client = new Client({ connectionString: url.toString() });
  try {
    await client.connect();
    const { rows } = await client.query("select current_database() as database");
    if (rows[0].database !== name) throw new Error("Did not connect to the expected database.");
    // Migrations run in filename order (drizzle-kit generates them sequentially).
    // pg runs multi-statement strings in one query; `--> statement-breakpoint`
    // lines are SQL comments and do not interfere.
    const migrations = readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith(".sql"))
      .sort();
    if (!migrations.length) throw new Error(`No migrations found in ${MIGRATIONS_DIR}.`);
    for (const file of migrations) {
      await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf-8"));
    }
  } catch (error) {
    await client.end().catch(() => {});
    const dropper = new Client({ connectionString: base });
    await dropper.connect();
    try {
      await dropper.query(`drop database if exists ${name} with (force)`);
    } finally {
      await dropper.end();
    }
    throw error;
  }

  const hostLabel = client.port ? `${client.host}:${client.port}` : client.host;

  return {
    name,
    db: drizzle(client),
    hostLabel,
    url: url.toString(),
    drop: async () => {
      await client.end().catch(() => {});
      const dropper = new Client({ connectionString: base });
      await dropper.connect();
      try {
        await dropper.query(`drop database if exists ${name} with (force)`);
      } finally {
        await dropper.end();
      }
    },
  };
}
