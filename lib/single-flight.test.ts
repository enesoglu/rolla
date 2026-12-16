import { describe, expect, it, vi } from "vitest";

import { createSingleFlight } from "./single-flight";

/** Deferred job handle for simulating an in-flight request. */
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createSingleFlight", () => {
  it("is busy while running and idle once finished", async () => {
    const flight = createSingleFlight();
    const job = deferred();

    expect(flight.busy).toBe(false);
    const running = flight.run(() => job.promise);
    expect(flight.busy).toBe(true);

    job.resolve();
    await running;
    expect(flight.busy).toBe(false);
  });

  it("ignores a second call while a job is in flight", async () => {
    const flight = createSingleFlight();
    const job = deferred();
    const first = vi.fn(() => job.promise);
    const second = vi.fn(async () => {});

    const running = flight.run(first);
    await flight.run(second);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    job.resolve();
    await running;
  });

  it("locks synchronously so calls in the same tick run only once", async () => {
    const flight = createSingleFlight();
    const job = deferred();
    const task = vi.fn(() => job.promise);

    const all = Array.from({ length: 10 }, () => flight.run(task));

    expect(task).toHaveBeenCalledTimes(1);
    job.resolve();
    await Promise.all(all);
  });

  it("allows a new job after the previous one completes", async () => {
    const flight = createSingleFlight();
    const task = vi.fn(async () => {});

    await flight.run(task);
    await flight.run(task);

    expect(task).toHaveBeenCalledTimes(2);
  });

  it("releases the lock and rethrows when a job rejects", async () => {
    const flight = createSingleFlight();
    const job = deferred();

    const running = flight.run(() => job.promise);
    const assertion = expect(running).rejects.toThrow("network dropped");
    job.reject(new Error("network dropped"));
    await assertion;

    expect(flight.busy).toBe(false);

    const next = vi.fn(async () => {});
    await flight.run(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("releases the lock when a job throws synchronously", async () => {
    const flight = createSingleFlight();

    await expect(
      flight.run(() => {
        throw new Error("threw synchronously");
      }),
    ).rejects.toThrow("threw synchronously");

    expect(flight.busy).toBe(false);
  });

  it("calls onBusyChange(true) then (false) and ignores suppressed calls", async () => {
    const changes: boolean[] = [];
    const flight = createSingleFlight((busy) => changes.push(busy));
    const job = deferred();

    const running = flight.run(() => job.promise);
    await flight.run(async () => {});
    expect(changes).toEqual([true]);

    job.resolve();
    await running;
    expect(changes).toEqual([true, false]);
  });

  it("calls onBusyChange(false) even on error", async () => {
    const changes: boolean[] = [];
    const flight = createSingleFlight((busy) => changes.push(busy));

    await expect(flight.run(() => Promise.reject(new Error("x")))).rejects.toThrow("x");

    expect(changes).toEqual([true, false]);
  });
});
