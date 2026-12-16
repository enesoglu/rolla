/**
 * Single-flight lock: prevents double clicks, Enter key-repeat, or Submit+Pass
 * races from starting a second request.
 *
 * Synchronous lock: `busy` flips immediately on `run()` without waiting for
 * React state; `onBusyChange` feeds UI disabled state.
 */
export type SingleFlight = {
  readonly busy: boolean;
  /**
   * Returns immediately without calling `task` if another run is active.
   * Otherwise executes `task` and always releases the lock in `finally`.
   */
  run(task: () => Promise<void>): Promise<void>;
};

export function createSingleFlight(onBusyChange?: (busy: boolean) => void): SingleFlight {
  let busy = false;

  return {
    get busy() {
      return busy;
    },
    async run(task) {
      // Runs synchronously until the first await so no event can slip between
      // the check and setting `busy = true`.
      if (busy) return;
      busy = true;
      onBusyChange?.(true);
      try {
        await task();
      } finally {
        busy = false;
        onBusyChange?.(false);
      }
    },
  };
}
