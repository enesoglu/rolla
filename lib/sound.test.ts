import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Stubs AudioContext/localStorage on `globalThis` and re-imports `sound.ts`
 * per test so module-level `sharedContext` never leaks across cases.
 */
afterEach(() => {
  delete (globalThis as { AudioContext?: unknown }).AudioContext;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.resetModules();
});

function createFakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  };
}

class FakeOscillator {
  type: OscillatorType = "sine";
  frequency = { setValueAtTime: vi.fn() };
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class FakeGain {
  gain = {
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
  connect = vi.fn();
}

function installFakeAudioContext() {
  const oscillators: FakeOscillator[] = [];
  class FakeAudioContext {
    state: AudioContextState = "running";
    currentTime = 0;
    destination = {};
    createOscillator = vi.fn(() => {
      const osc = new FakeOscillator();
      oscillators.push(osc);
      return osc as unknown as OscillatorNode;
    });
    createGain = vi.fn(() => new FakeGain() as unknown as GainNode);
    resume = vi.fn(async () => {
      this.state = "running";
    });
  }
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  return oscillators;
}

describe("lib/sound", () => {
  it("does not throw from playCorrect() when AudioContext is unavailable", async () => {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
    const { playCorrect } = await import("./sound");

    expect(() => playCorrect()).not.toThrow();
  });

  it("does not create oscillators after setMuted(true)", async () => {
    const oscillators = installFakeAudioContext();
    (globalThis as { localStorage?: unknown }).localStorage = createFakeStorage();

    const { playCorrect, setMuted } = await import("./sound");

    playCorrect();
    expect(oscillators.length).toBeGreaterThan(0);

    const countBeforeMute = oscillators.length;
    setMuted(true);
    playCorrect();

    expect(oscillators.length).toBe(countBeforeMute);
  });

  it("persists and reads mute preference via localStorage", async () => {
    const storage = createFakeStorage();
    (globalThis as { localStorage?: unknown }).localStorage = storage;

    const { isMuted, setMuted } = await import("./sound");

    expect(isMuted()).toBe(false);

    setMuted(true);
    expect(storage.getItem("rolla-sound-muted")).toBe("1");
    expect(isMuted()).toBe(true);

    setMuted(false);
    expect(storage.getItem("rolla-sound-muted")).toBe("0");
    expect(isMuted()).toBe(false);
  });
});
