import { describe, expect, it, vi } from "vitest";

import { createSingleFlight } from "./single-flight";

/** Elle bitirilebilen bir iş: "uçan istek" simülasyonu. */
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
  it("iş sürerken busy, bitince değil", async () => {
    const flight = createSingleFlight();
    const job = deferred();

    expect(flight.busy).toBe(false);
    const running = flight.run(() => job.promise);
    expect(flight.busy).toBe(true);

    job.resolve();
    await running;
    expect(flight.busy).toBe(false);
  });

  it("iş sürerken gelen ikinci çağrı işi HİÇ çalıştırmaz", async () => {
    const flight = createSingleFlight();
    const job = deferred();
    const first = vi.fn(() => job.promise);
    const second = vi.fn(async () => {});

    const running = flight.run(first);
    await flight.run(second); // hemen döner, beklemez

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    job.resolve();
    await running;
  });

  it("kilit senkron: aynı tick'te (await arası olmadan) gelen çağrılar da tek iş çalıştırır", async () => {
    const flight = createSingleFlight();
    const job = deferred();
    const task = vi.fn(() => job.promise);

    const all = Array.from({ length: 10 }, () => flight.run(task));

    expect(task).toHaveBeenCalledTimes(1);
    job.resolve();
    await Promise.all(all);
  });

  it("iş bitince yeni iş çalışabilir", async () => {
    const flight = createSingleFlight();
    const task = vi.fn(async () => {});

    await flight.run(task);
    await flight.run(task);

    expect(task).toHaveBeenCalledTimes(2);
  });

  it("iş hata ile bitince kilit açılır ve hata yutulmaz", async () => {
    const flight = createSingleFlight();
    const job = deferred();

    const running = flight.run(() => job.promise);
    const assertion = expect(running).rejects.toThrow("ağ koptu");
    job.reject(new Error("ağ koptu"));
    await assertion;

    expect(flight.busy).toBe(false);

    // Başarısız tek istek oyunu kilitlememeli: sonraki iş çalışır.
    const next = vi.fn(async () => {});
    await flight.run(next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("iş senkron fırlatsa da kilit açılır", async () => {
    const flight = createSingleFlight();

    await expect(
      flight.run(() => {
        throw new Error("hemen patladı");
      }),
    ).rejects.toThrow("hemen patladı");

    expect(flight.busy).toBe(false);
  });

  it("onBusyChange: başlangıçta true, bitişte false; yok sayılan çağrı bildirim üretmez", async () => {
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

  it("hata durumunda da onBusyChange(false) çağrılır", async () => {
    const changes: boolean[] = [];
    const flight = createSingleFlight((busy) => changes.push(busy));

    await expect(flight.run(() => Promise.reject(new Error("x")))).rejects.toThrow("x");

    expect(changes).toEqual([true, false]);
  });
});
