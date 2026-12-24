import { describe, expect, it, vi, type Mock } from "vitest";

import type { ReviewQuestionPayload, ReviewRequestResult } from "../../lib/submit-review";
import type { ReviewActions, ReviewState } from "./review-flow";
import { createReviewWiring, reviewShortcutVerdict } from "./review-wiring";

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
  value: { question: value, judgedToday: value ? 0 : 1 },
});

const state = (over: Partial<ReviewState>): ReviewState => ({
  phase: "question",
  question: QUESTION,
  judgedToday: 0,
  saved: false,
  failure: null,
  ...over,
});

const LOADING: ReviewState = {
  phase: "loading",
  question: null,
  judgedToday: 0,
  saved: false,
  failure: null,
};

type WiringHarness = {
  wiring: ReturnType<typeof createReviewWiring>;
  fetchQueue: Mock;
  submit: Mock;
  focusHeading: Mock;
  focusNextQuestion: Mock;
  states: ReviewState[];
};

/** Instantiated with the SAME dependencies as the production client; only endpoints are mocked. */
function harness(
  overrides: {
    fetchQueue?: () => Promise<ReviewRequestResult>;
    submit?: (request: unknown) => Promise<unknown>;
  } = {},
): WiringHarness {
  const states: ReviewState[] = [];
  const fetchQueue = vi.fn(overrides.fetchQueue ?? (async () => queueWith(QUESTION)));
  const submit = vi.fn(overrides.submit ?? (async () => ({ ok: true as const })));
  const focusHeading = vi.fn();
  const focusNextQuestion = vi.fn();

  const wiring = createReviewWiring({
    fetchQueue: fetchQueue as unknown as () => Promise<ReviewRequestResult>,
    submit: submit as unknown as ReviewActions["submit"],
    isMounted: () => true,
    onUnauthorized: () => {},
    setState: (next) => states.push(next),
  });

  return { wiring, fetchQueue, submit, focusHeading, focusNextQuestion, states };
}

/** Client's render effect: apply focus to the same targets via wiring. */
function syncFocus(h: WiringHarness, next: ReviewState): void {
  h.wiring.syncFocus(next, {
    heading: h.focusHeading,
    nextQuestionButton: h.focusNextQuestion,
  });
}

describe("createReviewWiring — queue and wiring", () => {
  it("commits state and focuses the heading when the queue arrives", async () => {
    const h = harness();

    await h.wiring.load();
    syncFocus(h, h.wiring.state);

    expect(h.states.at(-1)).toMatchObject({ phase: "question", question: QUESTION });
    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });

  it("handler for the shown question submits a verdict for that question", async () => {
    const h = harness();
    await h.wiring.load();

    h.wiring.verdictHandler(QUESTION.questionId)("broken");

    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "broken" });
  });

  it("handler does nothing when there is no question", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });
    await h.wiring.load();

    h.wiring.verdictHandler(null)("broken");

    expect(h.submit).not.toHaveBeenCalled();
  });
});

describe("createReviewWiring — stale render, new question", () => {
  it("an older render's handler cannot judge a new question", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    await h.wiring.load();
    await h.wiring.verdictHandler(QUESTION.questionId)("broken");

    // After the first verdict finishes, the next question must actually be on
    // screen: a second tap while still locked would only test the lock, not the
    // question binding.
    await vi.waitFor(() => expect(h.wiring.state.question?.questionId).toBe(NEXT.questionId));

    const staleHandler = h.wiring.verdictHandler(QUESTION.questionId); // older render
    staleHandler("sound");

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.submit).toHaveBeenLastCalledWith({
      questionId: QUESTION.questionId,
      verdict: "broken",
    });
  });
});

describe("createReviewWiring — focus", () => {
  it("focuses the heading on a new question or phase; moves nowhere on loading", () => {
    const h = harness();

    syncFocus(h, LOADING); // focus does not move while loading
    expect(h.focusHeading).not.toHaveBeenCalled();

    syncFocus(h, state({})); // first question: heading
    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();

    syncFocus(h, state({ question: NEXT })); // next question: heading
    expect(h.focusHeading).toHaveBeenCalledTimes(2);

    syncFocus(h, state({ phase: "empty", question: null })); // empty queue: heading
    expect(h.focusHeading).toHaveBeenCalledTimes(3);
  });

  it("does not move focus when an error message appears on the same question", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    syncFocus(h, state({ failure: "Hüküm kaydedilemedi" }));

    expect(h.focusHeading).not.toHaveBeenCalled();
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });

  it("moves focus to 'Sıradaki soru' when saved removes the verdict buttons", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    // Verdict saved, next question failed to arrive: same question, saved flag.
    syncFocus(h, state({ saved: true }));

    expect(h.focusNextQuestion).toHaveBeenCalledTimes(1);
    expect(h.focusHeading).not.toHaveBeenCalled();

    // Even if GET fails again, focus is already on the button; do not refocus.
    syncFocus(h, state({ saved: true }));
    expect(h.focusNextQuestion).toHaveBeenCalledTimes(1);
  });

  it("focuses the heading when saved arrives alongside a different question (new question wins)", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    syncFocus(h, state({ question: NEXT, saved: true }));

    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });
});

describe("reviewShortcutVerdict", () => {
  const press = (key: string, extra: object = {}) =>
    reviewShortcutVerdict({
      key,
      repeat: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      target: null,
      ...extra,
    });

  it.each([
    ["d", "sound"],
    ["D", "sound"],
    ["h", "broken"],
    ["H", "broken"],
    ["e", "unsure"],
    ["E", "unsure"],
    ["Enter", null],
    ["a", null],
  ])("maps %s to %s", (key, verdict) => {
    expect(press(key)).toBe(verdict);
  });

  it.each(["repeat", "ctrlKey", "metaKey", "altKey", "shiftKey"])("ignores D with %s", (flag) => {
    expect(press("D", { [flag]: true })).toBeNull();
  });

  it.each([
    { tagName: "INPUT" },
    { tagName: "TEXTAREA" },
    { tagName: "SELECT" },
    { tagName: "DIV", isContentEditable: true },
  ])("ignores D while typing in $tagName", (target) => {
    expect(press("d", { target })).toBeNull();
  });

  it("works while a button has the focus", () => {
    expect(press("d", { target: { tagName: "BUTTON" } })).toBe("sound");
  });
});
