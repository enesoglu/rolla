/**
 * Counts guest game starts across the whole site, per minute. When a start
 * pushes the count past the limit the fuse has blown: the caller flips the
 * site to `login` (lib/site-mode.ts tripFuse). In memory, like the rate
 * limiter: the app runs as one process.
 */
export const GUEST_GAMES_PER_MINUTE_FUSE = 60;

const WINDOW_MS = 60_000;

export function createGuestFuse(now: () => number = () => Date.now()) {
  let windowStart = -1;
  let count = 0;
  return {
    /** Records one guest start; true when it is over the limit. */
    record(): boolean {
      const window = Math.floor(now() / WINDOW_MS) * WINDOW_MS;
      if (window !== windowStart) {
        windowStart = window;
        count = 0;
      }
      count += 1;
      return count > GUEST_GAMES_PER_MINUTE_FUSE;
    },
  };
}

export const guestFuse = createGuestFuse();
