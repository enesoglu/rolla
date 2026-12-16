/** Round duration — 5 minutes. */
export const GAME_DURATION_MS = 5 * 60 * 1000;

export function remainingSeconds(startedAt: number, durationMs: number, now: number): number {
  const remainingMs = startedAt + durationMs - now;
  return Math.max(0, Math.ceil(remainingMs / 1000));
}

export function isExpired(startedAt: number, durationMs: number, now: number): boolean {
  return now >= startedAt + durationMs;
}
