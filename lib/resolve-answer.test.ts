import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANSWER_REQUEST_FAILED_MESSAGE,
  rateLimitedMessage,
  resolveAnswer,
  type ResolveActions,
} from "./resolve-answer";
import { createRing, selectLetter, tallyRing, type RingState } from "./ring";
import { createSingleFlight } from "./single-flight";
import {
  SUBMIT_TIMEOUT_MS,
  submitAnswer,
  type AnswerOutcome,
  type SubmitAnswerRequest,
  type SubmitResult,
} from "./submit-answer";
import type { Locale } from "./texts";

afterEach(() => {
  vi.useRealTimers();
});

const ALPHABET = ["a", "b", "c", "ç", "d"];
const QUESTION_IDS: Record<string, number> = { a: 11, b: 12, c: 13 };

/**
 * Small harness mimicking PlayClient's state: uses the same `actions`
 * contract while keeping state readable in a plain object.
 */
function harness(
  submit: (request: SubmitAnswerRequest) => Promise<SubmitResult>,
  locale?: Locale,
) {
  const state = {
    ring: selectLetter(createRing(["a", "b", "c"]), "a") as RingState,
    selectedLetter: "a" as string | null,
    answerText: "kedi",
    error: null as string | null,
    sounds: [] as AnswerOutcome[],
    finished: 0,
    submitted: [] as SubmitAnswerRequest[],
  };

  const actions: ResolveActions = {
    submit: (request) => {
      state.submitted.push(request);
      return submit(request);
    },
    playOutcome: (outcome) => state.sounds.push(outcome),
    setRing: (ring) => {
      state.ring = ring;
    },
    setSelectedLetter: (letter) => {
      state.selectedLetter = letter;
    },
    setAnswerText: (text) => {
      state.answerText = text;
    },
    setError: (message) => {
      state.error = message;
    },
    finishGame: () => {
      state.finished += 1;
    },
  };

  const run = (answer: string) =>
    resolveAnswer(
      {
        sessionId: 1,
        selectedLetter: state.selectedLetter,
        ring: state.ring,
        alphabet: ALPHABET,
        ...(locale ? { locale } : {}),
        questionIdForLetter: (letter) => QUESTION_IDS[letter],
      },
      actions,
      answer,
    );

  return { state, run, actions };
}

const ok = (outcome: AnswerOutcome) => async (): Promise<SubmitResult> => ({ ok: true, outcome });

/** Non-OK results: letter must not advance. */
const FAILURES: [string, SubmitResult][] = [
  ["HTTP 500", { ok: false, reason: "http", status: 500 }],
  ["HTTP 401", { ok: false, reason: "http", status: 401 }],
  ["HTTP 404", { ok: false, reason: "http", status: 404 }],
  ["HTTP 429 (without Retry-After)", { ok: false, reason: "http", status: 429 }],
  ["network error", { ok: false, reason: "network" }],
  ["timeout", { ok: false, reason: "timeout" }],
  ["invalid response", { ok: false, reason: "invalid" }],
];

describe("resolveAnswer — successful request", () => {
  it.each(["correct", "wrong", "passed"] as const)(
    "'%s': plays sound, marks letter, clears input, advances to next letter",
    async (outcome) => {
      const { state, run } = harness(ok(outcome));

      await run("kedi");

      expect(state.sounds).toEqual([outcome]);
      expect(state.ring.a).toBe(outcome);
      expect(state.ring.b).toBe("active");
      expect(state.selectedLetter).toBe("b");
      expect(state.answerText).toBe("");
      expect(state.error).toBeNull();
      expect(state.finished).toBe(0);
    },
  );

  it("sends sessionId, questionId, and answer in the request", async () => {
    const { state, run } = harness(ok("correct"));

    await run("kedi");

    expect(state.submitted).toEqual([{ sessionId: 1, questionId: 11, answer: "kedi" }]);
  });

  it("sends pass as empty answer", async () => {
    const { state, run } = harness(ok("passed"));

    await run("");

    expect(state.submitted).toEqual([{ sessionId: 1, questionId: 11, answer: "" }]);
  });

  it("finishes the game and clears selectedLetter when the last letter is resolved", async () => {
    const { state, run } = harness(ok("correct"));

    await run("x"); // a
    await run("x"); // b
    await run("x"); // c

    expect(state.selectedLetter).toBeNull();
    expect(state.finished).toBe(1);
    expect(tallyRing(state.ring).correctCount).toBe(3);
  });

  it("'bitir' ends a Turkish game without submitting; 'finish' submits normally", async () => {
    const tr = harness(ok("correct"), "tr");
    await tr.run("finish");
    expect(tr.state.submitted).toHaveLength(1);
    expect(tr.state.finished).toBe(0);

    await tr.run("Bitir");
    expect(tr.state.submitted).toHaveLength(1);
    expect(tr.state.finished).toBe(1);
  });

  it("'finish' ends an English game without submitting; 'bitir' submits normally", async () => {
    const en = harness(ok("correct"), "en");
    await en.run("bitir");
    expect(en.state.submitted).toHaveLength(1);
    expect(en.state.finished).toBe(0);

    await en.run("Finish");
    expect(en.state.submitted).toHaveLength(1);
    expect(en.state.sounds).toEqual(["correct"]);
    expect(en.state.finished).toBe(1);
  });

  it("does nothing if selectedLetter, sessionId, or questionId is missing", async () => {
    const { state, actions } = harness(ok("correct"));
    const baseCtx = {
      sessionId: 1,
      selectedLetter: "a",
      ring: state.ring,
      alphabet: ALPHABET,
      questionIdForLetter: (l: string) => QUESTION_IDS[l],
    };

    await resolveAnswer({ ...baseCtx, selectedLetter: null }, actions, "x");
    await resolveAnswer({ ...baseCtx, sessionId: null }, actions, "x");
    await resolveAnswer({ ...baseCtx, questionIdForLetter: () => undefined }, actions, "x");

    expect(state.submitted).toEqual([]);
    expect(state.sounds).toEqual([]);
  });
});

describe("resolveAnswer — failed request does not advance the player", () => {
  it.each(FAILURES)("%s: letter stays put, counters unchanged, no sound", async (_label, failure) => {
    const { state, run } = harness(async () => failure);
    const ringBefore = state.ring;
    const tallyBefore = tallyRing(state.ring);

    await run("kedi");

    expect(state.selectedLetter).toBe("a");
    expect(state.ring).toBe(ringBefore);
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(state.finished).toBe(0);
  });

  it.each(FAILURES)("%s: typed answer remains in input and error message is shown", async (_l, failure) => {
    const { state, run } = harness(async () => failure);

    await run("kedi");

    expect(state.answerText).toBe("kedi");
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);
  });

  it("keeps the default error message concise and Turkish", () => {
    expect(ANSWER_REQUEST_FAILED_MESSAGE).toBe("Cevap gönderilemedi. Tekrar dene.");
  });

  it("retried question advances and clears error once it succeeds", async () => {
    let attempt = 0;
    const { state, run } = harness(async () => {
      attempt += 1;
      return attempt === 1 ? { ok: false, reason: "http", status: 500 } : { ok: true, outcome: "correct" };
    });

    await run("kedi");
    expect(state.selectedLetter).toBe("a");
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);

    await run("kedi");
    expect(state.selectedLetter).toBe("b");
    expect(state.ring.a).toBe("correct");
    expect(state.error).toBeNull();
    expect(state.sounds).toEqual(["correct"]);
    expect(state.submitted.map((r) => r.questionId)).toEqual([11, 11]);
  });

  it("clears previous error immediately before a retry completes", async () => {
    let attempt = 0;
    let release!: () => void;
    const { state, run } = harness(() => {
      attempt += 1;
      if (attempt === 1) return Promise.resolve({ ok: false, reason: "network" } as SubmitResult);
      return new Promise<SubmitResult>((resolve) => {
        release = () => resolve({ ok: true, outcome: "correct" });
      });
    });

    await run("kedi");
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);

    const retry = run("kedi");
    expect(state.error).toBeNull();

    release();
    await retry;
  });

  it("does not mark letter as passed if pass request fails", async () => {
    const { state, run } = harness(async () => ({ ok: false, reason: "http", status: 500 }));

    await run("");

    expect(state.ring.a).toBe("active");
    expect(tallyRing(state.ring).passCount).toBe(0);
    expect(state.sounds).toEqual([]);
  });
});

describe("resolveAnswer — rate-limit (429) message", () => {
  const TOO_FAST: SubmitResult = { ok: false, reason: "http", status: 429, retryAfterSeconds: 45 };

  it("shows retry wait time, keeps letter and answer unchanged", async () => {
    const { state, run } = harness(async () => TOO_FAST);
    const ringBefore = state.ring;

    await run("kedi");

    expect(state.error).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");
    expect(state.ring).toBe(ringBefore);
    expect(state.selectedLetter).toBe("a");
    expect(state.answerText).toBe("kedi");
    expect(state.sounds).toEqual([]);
  });

  it("builds the rate-limit message from a single shared helper", () => {
    expect(rateLimitedMessage(45)).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");
  });

  it("clears rate-limit error and advances once a retry succeeds", async () => {
    let attempt = 0;
    const { state, run } = harness(async () => {
      attempt += 1;
      return attempt === 1
        ? TOO_FAST
        : ({ ok: true, outcome: "correct" } as SubmitResult);
    });

    await run("kedi");
    expect(state.error).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");

    await run("kedi");
    expect(state.error).toBeNull();
    expect(state.ring.a).toBe("correct");
    expect(state.selectedLetter).toBe("b");
  });
});

describe("resolveAnswer — with real submitAnswer: 500 and timeout release the lock", () => {
  const asFetch = (fn: unknown) => fn as typeof fetch;

  /** Real submitAnswer backed by a stubbed fetch. */
  function realHarness(fetchImpl: unknown) {
    const h = harness((request) => submitAnswer(request, { fetchImpl: asFetch(fetchImpl) }));
    const flight = createSingleFlight();
    return { ...h, flight, attempt: (answer: string) => flight.run(() => h.run(answer)) };
  }

  it("500 response: letter stays put, counters unchanged, no sound, lock releases", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 500 }));
    const { state, flight, attempt } = realHarness(fetchImpl);
    const tallyBefore = tallyRing(state.ring);

    await attempt("kedi");

    expect(state.selectedLetter).toBe("a");
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);
    expect(flight.busy).toBe(false);

    await attempt("kedi");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("timeout: behaves identically and releases the lock once elapsed", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const { state, flight, attempt } = realHarness(fetchImpl);
    const tallyBefore = tallyRing(state.ring);

    const pending = attempt("kedi");
    expect(flight.busy).toBe(true);

    // Second attempt while locked does not call fetch.
    await attempt("kedi");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
    await pending;

    expect(state.selectedLetter).toBe("a");
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);
    expect(flight.busy).toBe(false);
  });

  it("network error releases the lock and allows retry", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ outcome: "wrong" }), { status: 200 });
    });
    const { state, flight, attempt } = realHarness(fetchImpl);

    await attempt("kedi");
    expect(flight.busy).toBe(false);
    expect(state.selectedLetter).toBe("a");

    await attempt("kedi");
    expect(state.ring.a).toBe("wrong");
    expect(state.sounds).toEqual(["wrong"]);
  });

  it("429 + Retry-After: shows wait time, letter stays put, lock releases", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("{}", { status: 429, headers: { "Retry-After": "45" } }),
    );
    const { state, flight, attempt } = realHarness(fetchImpl);
    const tallyBefore = tallyRing(state.ring);

    await attempt("kedi");

    expect(state.error).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");
    expect(state.selectedLetter).toBe("a");
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(flight.busy).toBe(false);
  });

  it("successful real request advances normally", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ outcome: "correct" }), { status: 200 }),
    );
    const { state, flight, attempt } = realHarness(fetchImpl);

    await attempt("kedi");

    expect(state.ring.a).toBe("correct");
    expect(state.selectedLetter).toBe("b");
    expect(state.error).toBeNull();
    expect(flight.busy).toBe(false);
  });
});
