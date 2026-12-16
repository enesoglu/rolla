import { afterEach, describe, expect, it, vi } from "vitest";

import { createFinishFlow, type FinishActions, type FinishState } from "./finish-flow";
import { REQUEST_TIMEOUT_MS } from "./post-json";
import { submitFinish, type FinishResult, type SubmitFinishResult } from "./submit-finish";

afterEach(() => {
  vi.useRealTimers();
});

const RESULT: FinishResult = {
  correctCount: 3,
  wrongCount: 1,
  passCount: 2,
  answerKey: [
    {
      letter: "a",
      questionId: 11,
      clue: "Clue",
      outcome: "correct",
      submittedAnswer: "elma",
      correctAnswer: "elma",
    },
  ],
};

const SUCCESS: SubmitFinishResult = { ok: true, result: RESULT };

/** Non-OK outcomes: must release the lock and allow manual retries. */
const FAILURES: [string, SubmitFinishResult][] = [
  ["HTTP 500", { ok: false, reason: "http", status: 500 }],
  ["HTTP 401", { ok: false, reason: "http", status: 401 }],
  ["HTTP 404", { ok: false, reason: "http", status: 404 }],
  ["network error", { ok: false, reason: "network" }],
  ["timeout", { ok: false, reason: "timeout" }],
  ["invalid response", { ok: false, reason: "invalid" }],
];

function setup(...responses: SubmitFinishResult[]) {
  const queue = [...responses];
  const states: FinishState[] = [];
  const flow = createFinishFlow((state) => states.push(state));
  const onFinished = vi.fn();
  const submit = vi.fn(async (_sessionId: number) => queue.shift() ?? SUCCESS);
  const actions: FinishActions = { submit, onFinished };
  const run = (trigger: "auto" | "manual" = "manual", sessionId: number | null = 7) =>
    flow.run(trigger, sessionId, actions);
  return { flow, states, onFinished, submit, run };
}

describe("finish flow — successful finish", () => {
  it("reports the result once and releases the lock", async () => {
    const { flow, onFinished, submit, run } = setup(SUCCESS);

    await run();

    expect(submit).toHaveBeenCalledWith(7);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("ignores subsequent calls (auto or manual) once finished", async () => {
    const { onFinished, submit, run } = setup(SUCCESS);

    await run("manual");
    await run("manual");
    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("does nothing when sessionId is null", async () => {
    const { flow, submit, run } = setup(SUCCESS);

    await run("manual", null);

    expect(submit).not.toHaveBeenCalled();
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });
});

describe("finish flow — failed request releases lock and stays retryable", () => {
  it.each(FAILURES)("%s: does not finish, releases lock, sets failed", async (_label, failure) => {
    const { flow, onFinished, run } = setup(failure);

    await run();

    expect(onFinished).not.toHaveBeenCalled();
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
  });

  it.each(FAILURES)("%s: manual retry sends a new request and succeeds", async (_l, failure) => {
    const { flow, onFinished, submit, run } = setup(failure, SUCCESS);

    await run();
    await run("manual");

    expect(submit).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("supports multiple retries after repeated failures", async () => {
    const failure: SubmitFinishResult = { ok: false, reason: "http", status: 500 };
    const { flow, onFinished, submit, run } = setup(failure, failure, failure, SUCCESS);

    for (let i = 0; i < 4; i += 1) await run("manual");

    expect(submit).toHaveBeenCalledTimes(4);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(flow.state.failed).toBe(false);
  });

  it("429: exposes retryAfterSeconds in state and clears it on success", async () => {
    const { flow, run } = setup({
      ok: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 42,
    });

    await run("manual");

    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: 42 });

    await run("manual");
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("catches unexpected submit throws, sets failed, and remains retryable", async () => {
    const flow = createFinishFlow();
    const onFinished = vi.fn();
    let calls = 0;
    const actions: FinishActions = {
      submit: async () => {
        calls += 1;
        if (calls === 1) throw new Error("unexpected");
        return SUCCESS;
      },
      onFinished,
    };

    await flow.run("manual", 7, actions);
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });

    await flow.run("manual", 7, actions);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });
});

describe("finish flow — single-flight", () => {
  it("ignores concurrent calls (auto or manual) while a request is in flight", async () => {
    let release!: (r: SubmitFinishResult) => void;
    const flow = createFinishFlow();
    const submit = vi.fn(
      () =>
        new Promise<SubmitFinishResult>((resolve) => {
          release = resolve;
        }),
    );
    const actions: FinishActions = { submit, onFinished: vi.fn() };

    const first = flow.run("manual", 7, actions);
    expect(flow.state.busy).toBe(true);
    await flow.run("manual", 7, actions);
    await flow.run("auto", 7, actions);

    expect(submit).toHaveBeenCalledTimes(1);

    release(SUCCESS);
    await first;
    expect(flow.state.busy).toBe(false);
  });
});

describe("finish flow — auto trigger on expiration", () => {
  it("runs the first auto attempt", async () => {
    const { submit, run } = setup(SUCCESS);

    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("suppresses further auto ticks after an auto failure", async () => {
    const { flow, submit, run } = setup({ ok: false, reason: "http", status: 500 });

    await run("auto");
    for (let tick = 0; tick < 30; tick += 1) await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
  });

  it("allows manual retry after an auto failure", async () => {
    const { flow, onFinished, submit, run } = setup({ ok: false, reason: "timeout" }, SUCCESS);

    await run("auto");
    await run("auto");
    await run("manual");

    expect(submit).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state.failed).toBe(false);
  });

  it("suppresses auto ticks after a manual failure", async () => {
    const { submit, run } = setup({ ok: false, reason: "network" });

    await run("manual");
    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe("finish flow — state notifications", () => {
  it("success: transitions busy then idle with failed=false", async () => {
    const { states, run } = setup(SUCCESS);

    await run();

    expect(states).toEqual([
      { busy: true, failed: false, retryAfterSeconds: null },
      { busy: false, failed: false, retryAfterSeconds: null },
    ]);
  });

  it("failure: transitions busy then failed=true", async () => {
    const { states, run } = setup({ ok: false, reason: "http", status: 500 });

    await run();

    expect(states).toEqual([
      { busy: true, failed: false, retryAfterSeconds: null },
      { busy: false, failed: true, retryAfterSeconds: null },
    ]);
  });

  it("keeps failed=true while a retry is in flight", async () => {
    const { states, run } = setup({ ok: false, reason: "http", status: 500 }, SUCCESS);

    await run();
    states.length = 0;
    await run("manual");

    expect(states).toEqual([
      { busy: true, failed: true, retryAfterSeconds: null },
      { busy: false, failed: false, retryAfterSeconds: null },
    ]);
  });

  it("emits no state notifications for ignored calls", async () => {
    const { states, run } = setup(SUCCESS);

    await run("manual", null);

    expect(states).toEqual([]);
  });
});

describe("finish flow — with real submitFinish: 500 and timeout", () => {
  const asFetch = (fn: unknown) => fn as typeof fetch;
  const ok = () =>
    new Response(JSON.stringify({ ...RESULT, sessionId: 7, durationSeconds: 300 }), { status: 200 });

  function realSetup(fetchImpl: unknown) {
    const onFinished = vi.fn();
    const flow = createFinishFlow();
    const actions: FinishActions = {
      submit: (sessionId) => submitFinish(sessionId, { fetchImpl: asFetch(fetchImpl) }),
      onFinished,
    };
    return { flow, onFinished, run: (t: "auto" | "manual") => flow.run(t, 7, actions) };
  }

  it("does not lock up on 500 and finishes on retry", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return calls === 1 ? new Response("{}", { status: 500 }) : ok();
    });
    const { flow, onFinished, run } = realSetup(fetchImpl);

    await run("manual");
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
    expect(onFinished).not.toHaveBeenCalled();

    await run("manual");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("releases lock on timeout, suppresses auto ticks, and finishes on manual retry", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      calls += 1;
      if (calls > 1) return Promise.resolve(ok());
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    });
    const { flow, onFinished, run } = realSetup(fetchImpl);

    const pending = run("auto");
    expect(flow.state.busy).toBe(true);

    await run("manual");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await pending;

    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
    expect(onFinished).not.toHaveBeenCalled();

    for (let i = 0; i < 20; i += 1) await run("auto");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await run("manual");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("releases lock on network error and allows retry", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return ok();
    });
    const { flow, onFinished, run } = realSetup(fetchImpl);

    await run("manual");
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });

    await run("manual");
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("recovers from malformed 2xx body (e.g. proxy HTML) on retry", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return calls === 1 ? new Response("<html>bad gateway</html>", { status: 200 }) : ok();
    });
    const { flow, onFinished, run } = realSetup(fetchImpl);

    await run("manual");
    expect(onFinished).not.toHaveBeenCalled();
    expect(flow.state.failed).toBe(true);

    await run("manual");
    expect(onFinished).toHaveBeenCalledTimes(1);
  });
});
