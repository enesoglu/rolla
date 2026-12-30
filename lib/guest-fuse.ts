/**
 * Counts guest game starts across the whole site, per minute. When a start
 * pushes the count past the limit the fuse has blown: the caller flips the
 * site to `login` (lib/site-mode.ts tripFuse). In memory, like the rate
 * limiter: the app runs as one process.
 */
export const GUEST_GAMES_PER_MINUTE_FUSE = 60;

const WINDOW_MS = 60_000;

export type GuestFuseReservation =
  | { ok: true; release: () => void }
  | { ok: false };

export function createGuestFuse(now: () => number = () => Date.now()) {
  let windowStart = -1;
  let count = 0;

  function reserve(): GuestFuseReservation {
    const window = Math.floor(now() / WINDOW_MS) * WINDOW_MS;
    if (window !== windowStart) {
      windowStart = window;
      count = 0;
    }
    if (count >= GUEST_GAMES_PER_MINUTE_FUSE) {
      return { ok: false };
    }
    count += 1;
    let released = false;
    return {
      ok: true,
      release() {
        if (released) return;
        released = true;
        if (windowStart === window && count > 0) {
          count -= 1;
        }
      },
    };
  }

  return {
    /**
     * Reserves one guest start slot for the current minute; `{ ok: false }`
     * when the limit is already full. Call `release()` if game creation fails.
     */
    reserve,
    /** Records one guest start; true when it is over the limit. */
    record(): boolean {
      return !reserve().ok;
    },
  };
}

export const guestFuse = createGuestFuse();
