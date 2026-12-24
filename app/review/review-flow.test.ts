import { describe, expect, it, vi, type Mock } from "vitest";

import type { RequestFailure } from "../../lib/post-json";
import {
  REVOKED_MEMBER_MESSAGE,
  type ReviewQuestionPayload,
  type ReviewRequestResult,
} from "../../lib/submit-review";
import {
  createReviewFlow,
  INITIAL_REVIEW_STATE,
  verdictFailureMessage,
  type ReviewActions,
  type ReviewState,
} from "./review-flow";

const QUESTION: ReviewQuestionPayload = {
  questionId: 7,
  locale: "tr",
  letter: "z",
  clue: "test ipucu",
  answer: "zeytin",
};

const NEXT: ReviewQuestionPayload = {
  questionId: 8,
  locale: "tr",
  letter: "y",
  clue: "sıradaki",
  answer: "yaba",
};

const queueWith = (value: ReviewQuestionPayload | null): ReviewRequestResult => ({
  ok: true,
  value: { question: value, judgedToday: value ? 0 : 12 },
});

const queueFailure = (
  over: { unauthorized?: boolean; status?: number; retryAfterSeconds?: number } = {},
): ReviewRequestResult => ({
  ok: false,
  unauthorized: over.unauthorized ?? false,
  reason: "http",
  status: over.status ?? 500,
  ...(over.retryAfterSeconds !== undefined ? { retryAfterSeconds: over.retryAfterSeconds } : {}),
});

type Harness = {
  actions: ReviewActions & { isMounted: () => boolean };
  fetchQueue: Mock;
  submit: Mock;
  onUnauthorized: Mock;
  states: ReviewState[];
};

/** Sets up the flow and collects state updates into `states`. */
function harness(
  overrides: {
    fetchQueue?: ReviewActions["fetchQueue"];
    submit?: ReviewActions["submit"];
    isMounted?: () => boolean;
  } = {},
): Harness {
  const states: ReviewState[] = [];
  const fetchQueue = vi.fn(overrides.fetchQueue ?? (async () => queueWith(QUESTION)));
  const submit = vi.fn(overrides.submit ?? (async () => ({ ok: true as const })));
  const onUnauthorized = vi.fn();

  const actions: ReviewActions & { isMounted: () => boolean } = {
    fetchQueue: fetchQueue as unknown as ReviewActions["fetchQueue"],
    submit: submit as unknown as ReviewActions["submit"],
    isMounted: overrides.isMounted ?? (() => true),
    onUnauthorized,
    setState: (state) => states.push(state),
  };

  return { actions, fetchQueue, submit, onUnauthorized, states };
}

/** The last state committed by the flow. */
function lastState({ states }: { states: ReviewState[] }): ReviewState {
  return states.at(-1) ?? INITIAL_REVIEW_STATE;
}

/** A promise that stays pending until its returned `resolve` is called. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("verdictFailureMessage", () => {
  it("reports the server wait seconds on 429", () => {
    expect(verdictFailureMessage({ ok: false, reason: "http", status: 429, retryAfterSeconds: 37 })).toBe(
      "Çok hızlı gittin. 37 saniye sonra tekrar dene.",
    );
  });

  it("falls back to plain short copy on any other failure", () => {
    expect(verdictFailureMessage({ ok: false, reason: "network" })).toBe(
      "Hüküm kaydedilemedi; yeniden dene.",
    );
  });
});

describe("load — fetch the queue", () => {
  it("transitions to question when a question arrives", async () => {
    const h = harness();

    await createReviewFlow(h.actions).load();

    expect(lastState(h)).toEqual({
      phase: "question",
      question: QUESTION,
      judgedToday: 0,
      saved: false,
      failure: null,
    });
  });

  it("transitions to empty when the queue is empty", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });

    await createReviewFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "empty", question: null, judgedToday: 12 });
  });

  it("transitions to error on load failure; no question left", async () => {
    const h = harness({ fetchQueue: async () => queueFailure() });

    await createReviewFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "error", question: null, saved: false });
  });

  it("GET 403 means contributions were revoked: transitions to revoked phase", async () => {
    const h = harness({ fetchQueue: async () => queueFailure({ status: 403 }) });

    await createReviewFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "revoked", question: null, saved: false });
  });

  it("leaves state untouched and redirects to /login on 401", async () => {
    const h = harness({ fetchQueue: async () => queueFailure({ unauthorized: true, status: 401 }) });

    await createReviewFlow(h.actions).load();

    expect(h.states).toEqual([]);
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("leaves state untouched if the page unmounted", async () => {
    const h = harness({ isMounted: () => false });

    await createReviewFlow(h.actions).load();

    expect(h.states).toEqual([]);
  });
});

describe("judge — verdict bound to the shown question", () => {
  it("submits the verdict and automatically loads the next question", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "broken" });
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT, saved: false });
  });

  it("does not send a request when the shown question does not match the flow's current question", async () => {
    const h = harness();
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(NEXT.questionId, "broken");

    expect(h.submit).not.toHaveBeenCalled();
    expect(h.fetchQueue).toHaveBeenCalledTimes(1);
    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION });
  });

  it("transitions to empty if the queue is empty after a verdict", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(null)),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "unsure");

    expect(lastState(h)).toMatchObject({ phase: "empty", question: null });
  });

  it("never submits a verdict when there is no question", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).not.toHaveBeenCalled();
  });
});

describe("judge — failed verdict", () => {
  it("keeps the question on screen with short copy on network failure", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "network" } as RequestFailure),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toMatchObject({
      phase: "question",
      question: QUESTION,
      saved: false,
      failure: "Hüküm kaydedilemedi; yeniden dene.",
    });
    // Queue is not refetched: the member can judge the same question again.
    expect(h.fetchQueue).toHaveBeenCalledTimes(1);
  });

  it("reports the server wait time when rejected with 429", async () => {
    const h = harness({
      submit: async () =>
        ({ ok: false, reason: "http", status: 429, retryAfterSeconds: 20 }) as RequestFailure,
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toMatchObject({
      failure: "Çok hızlı gittin. 20 saniye sonra tekrar dene.",
      question: QUESTION,
    });
  });

  it("redirects to /login without touching state when verdict returns 401", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "http", status: 401 }) as RequestFailure,
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();
    const statesBefore = h.states.length;

    await flow.judge(QUESTION.questionId, "sound");

    expect(h.states).toHaveLength(statesBefore);
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404])(
    "POST %i means stale question: refreshes queue with no error text",
    async (status) => {
      const h = harness({
        submit: async () => ({ ok: false, reason: "http", status }) as RequestFailure,
        fetchQueue: vi.fn()
          .mockResolvedValueOnce(queueWith(QUESTION))
          .mockResolvedValueOnce(queueWith(NEXT)),
      });
      const flow = createReviewFlow(h.actions);
      await flow.load();

      await flow.judge(QUESTION.questionId, "sound");

      expect(h.fetchQueue).toHaveBeenCalledTimes(2);
      expect(lastState(h)).toEqual({
        phase: "question",
        question: NEXT,
        judgedToday: 0,
        saved: false,
        failure: null,
      });
    },
  );

  it("switches to revoked phase without calling GET when POST 403 carries the revocation reason", async () => {
    // Rate-limit bucket is shared between GET and POST: if POST was the last
    // request in the window, a follow-up GET would get 429. The reason came
    // from POST's body (lib/submit-review.ts) so the member sees the truth
    // without needing GET.
    const h = harness({
      submit: async () =>
        ({
          ok: false,
          reason: "http",
          status: 403,
          serverReason: REVOKED_MEMBER_MESSAGE,
        }) as const,
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toEqual({
      phase: "revoked",
      question: null,
      judgedToday: 0,
      saved: false,
      failure: null,
    });
    expect(h.fetchQueue).toHaveBeenCalledTimes(1); // initial load only
  });

  it("refreshes queue when POST 403 carries no reason; transitions to revoked when GET returns 403", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "http", status: 403 }) as RequestFailure,
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure({ status: 403 })),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(h.fetchQueue).toHaveBeenCalledTimes(2);
    expect(lastState(h)).toMatchObject({ phase: "revoked", question: null, saved: false });
  });
});

describe("judge — verdict saved, next question failed to load", () => {
  it("keeps the question on screen marked saved; GET refreshes it", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure())
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");
    expect(lastState(h)).toEqual({
      phase: "question",
      question: QUESTION,
      judgedToday: 0,
      saved: true,
      failure: null,
    });

    // "Sıradaki soru" only calls GET: the question updates once the queue arrives.
    await flow.load();
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT, saved: false });
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  it("keeps the question marked saved if the 'Sıradaki soru' GET fails again", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure())
        .mockResolvedValueOnce(queueFailure()),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");
    await flow.load();

    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION, saved: true });
  });

  it("never sends a verdict in saved state (verdict buttons are gone)", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure()),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();
    await flow.judge(QUESTION.questionId, "sound");

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.fetchQueue).toHaveBeenCalledTimes(2);
    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION, saved: true });
  });
});

describe("single-flight lock", () => {
  it("ignores a second tap while a verdict is in flight", async () => {
    const submitGate = deferred<{ ok: true }>();
    const h = harness({
      submit: () => submitGate.promise,
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    const first = flow.judge(QUESTION.questionId, "sound");
    const second = flow.judge(QUESTION.questionId, "broken");
    submitGate.resolve({ ok: true });
    await Promise.all([first, second]);

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "sound" });
  });

  it("keeps the lock held while the follow-up queue GET is waiting", async () => {
    const submitGate = deferred<{ ok: true }>();
    const queueGate = deferred<ReviewRequestResult>();
    const h = harness({
      submit: () => submitGate.promise,
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockImplementationOnce(() => queueGate.promise),
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();

    const first = flow.judge(QUESTION.questionId, "sound");
    submitGate.resolve({ ok: true }); // verdict finished
    // Second tap AFTER the follow-up GET is running: sending during the gap
    // between POST and GET would only test the first step's lock, missing GET.
    await vi.waitFor(() => expect(h.fetchQueue).toHaveBeenCalledTimes(2));
    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledTimes(1);
    queueGate.resolve(queueWith(NEXT));
    await first;
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT });
  });
});

describe("when the page unmounts", () => {
  it("neither state nor queue changes if a verdict resolves after unmount", async () => {
    let mounted = true;
    const submitGate = deferred<{ ok: true }>();
    const h = harness({
      isMounted: () => mounted,
      submit: () => submitGate.promise,
    });
    const flow = createReviewFlow(h.actions);
    await flow.load();
    const statesBefore = h.states.length;

    const pending = flow.judge(QUESTION.questionId, "sound");
    mounted = false; // unmounted
    submitGate.resolve({ ok: true }); // response arrives only now
    await pending;

    expect(h.states).toHaveLength(statesBefore);
    expect(h.fetchQueue).toHaveBeenCalledTimes(1); // initial load only
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  it("leaves state untouched if the queue GET resolves after unmount", async () => {
    let mounted = true;
    const queueGate = deferred<ReviewRequestResult>();
    const h = harness({
      isMounted: () => mounted,
      fetchQueue: () => queueGate.promise,
    });
    const flow = createReviewFlow(h.actions);

    const pending = flow.load();
    mounted = false;
    queueGate.resolve(queueWith(QUESTION));
    await pending;

    expect(h.states).toEqual([]);
  });
});
