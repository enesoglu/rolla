import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeToggle } from "../app/theme-toggle";
import { handler } from "../tests/support/element-tree";
import {
  nextTheme,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
} from "./theme";

afterEach(() => {
  vi.unstubAllGlobals();
});

function createFakeMediaQuery(initialMatches: boolean) {
  const listeners: Array<() => void> = [];
  const mq = {
    matches: initialMatches,
    addEventListener: (_event: string, fn: () => void) => {
      listeners.push(fn);
    },
    trigger(nextMatches: boolean) {
      mq.matches = nextMatches;
      for (const fn of listeners) fn();
    },
  };
  return mq;
}

describe("theme helpers", () => {
  it("toggles between light and dark", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("light");
  });
});

describe("THEME_INIT_SCRIPT runtime behavior", () => {
  function runInitScript(options: {
    systemDark: boolean;
    stored?: string | null;
    storageThrows?: boolean;
  }) {
    const dataset: Record<string, string> = {};
    const mq = createFakeMediaQuery(options.systemDark);
    let storedValue = options.stored ?? null;

    const fakeStorage = {
      getItem: vi.fn((key: string) => {
        if (options.storageThrows) throw new DOMException("blocked", "SecurityError");
        return key === THEME_STORAGE_KEY ? storedValue : null;
      }),
    };

    const run = new Function("window", "document", "localStorage", THEME_INIT_SCRIPT);
    run(
      { matchMedia: () => mq },
      { documentElement: { dataset } },
      fakeStorage,
    );

    return {
      dataset,
      mq,
      setStored(next: string | null) {
        storedValue = next;
      },
    };
  }

  it("falls back to OS preference without throwing when localStorage is blocked", () => {
    const dark = runInitScript({ systemDark: true, storageThrows: true });
    expect(dark.dataset.theme).toBe("dark");

    const light = runInitScript({ systemDark: false, storageThrows: true });
    expect(light.dataset.theme).toBe("light");
  });

  it("honors stored dark and falls back to the OS for an unrecognized value", () => {
    expect(runInitScript({ systemDark: false, stored: "dark" }).dataset.theme).toBe("dark");
    expect(runInitScript({ systemDark: true, stored: "system" }).dataset.theme).toBe("dark");
  });

  it("follows live OS preference changes when no manual choice is stored, and keeps stored choice when set", () => {
    const env = runInitScript({ systemDark: false, stored: null });
    expect(env.dataset.theme).toBe("light");

    env.mq.trigger(true);
    expect(env.dataset.theme).toBe("dark");

    env.setStored("light");
    env.mq.trigger(true);
    expect(env.dataset.theme).toBe("light");
  });
});

describe("ThemeToggle runtime behavior", () => {
  it("switches theme directly without View Transitions under prefers-reduced-motion and tolerates blocked storage", () => {
    const dataset: Record<string, string> = { theme: "light" };
    const startViewTransition = vi.fn();
    const setItem = vi.fn(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    vi.stubGlobal("document", {
      documentElement: { dataset },
      startViewTransition,
    });
    vi.stubGlobal("window", {
      matchMedia: (query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
      }),
    });
    vi.stubGlobal("localStorage", { setItem });

    const button = ThemeToggle();
    handler(button, "onClick")({
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 44, height: 44 }) },
    });

    expect(dataset.theme).toBe("dark");
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, "dark");
  });
});
