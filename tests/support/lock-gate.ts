/**
 * A lock held from outside: the gate of a race test. A transaction takes the
 * locks `lockRows` asks for and keeps them; the test starts the calls under
 * test, and the gate waits until `expectedWaiters` sessions are provably stuck
 * behind it (counted in `pg_stat_activity`, so the overlap is PROVEN, not left
 * to timing). `whileHeld` then changes the world from the gate's own
 * connection, and the gate commits, releasing everybody at once.
 *
 * The count is two-shot on purpose: a second session waiting for the same row
 * waits for the first waiter's tuple lock, which `pg_blocking_pids` does not
 * resolve indirectly. "Waiting for the gate, or for a session that waits for
 * the gate" sees the whole queue.
 */
import { sql } from "drizzle-orm";

import { db } from "../../lib/db";

export type GateTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type HeldGate = {
  /** The gate's locks are held: start the calls under test now. */
  held: Promise<void>;
  /** The gate committed and released its locks; rejects when the gate failed. */
  release: Promise<void>;
  /** Resolves when at least `n` sessions are queued behind the gate (call after `held`). */
  waiters: (n: number) => Promise<void>;
};

/** Polls until `n` sessions wait for the gate session, or for a session that does. */
export async function waitForWaiters(gatePid: number, n: number): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const waiting = await db.execute(sql`
      select count(*)::int as waiting
      from pg_stat_activity a
      where exists (
        select 1
        from pg_stat_activity b
        where b.pid = any(pg_blocking_pids(a.pid))
          and (b.pid = ${gatePid} or ${gatePid} = any(pg_blocking_pids(b.pid)))
      )
    `);
    if (Number((waiting.rows[0] as { waiting: number }).waiting) >= n) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${n} waiting session(s) never queued behind the gate`);
}

export function holdRowGate(
  lockRows: (tx: GateTx) => Promise<unknown>,
  expectedWaiters: number,
  whileHeld: (tx: GateTx) => Promise<void> = async () => {},
): HeldGate {
  let signalHeld!: () => void;
  const held = new Promise<void>((resolve) => {
    signalHeld = resolve;
  });

  let resolvePid!: (pid: number) => void;
  const pid = new Promise<number>((resolve) => {
    resolvePid = resolve;
  });

  const release = db
    .transaction(async (tx) => {
      await lockRows(tx);
      const pidResult = await tx.execute(sql`select pg_backend_pid() as pid`);
      const gatePid = (pidResult.rows[0] as { pid: number }).pid;
      signalHeld();
      resolvePid(gatePid);

      await waitForWaiters(gatePid, expectedWaiters);

      await whileHeld(tx);
    })
    .then(() => {});

  // A gate that fails before `held` resolves must not leave the test hanging.
  release.catch(() => signalHeld());

  return { held, release, waiters: async (n) => waitForWaiters(await pid, n) };
}
