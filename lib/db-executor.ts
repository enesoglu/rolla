import type { db } from "./db";

/**
 * Something that runs queries: the shared pool, or the handle a
 * `db.transaction` callback receives. Functions that must work inside a
 * transaction take this instead of importing `db` themselves.
 */
export type DbExecutor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;
