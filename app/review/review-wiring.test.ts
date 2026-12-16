import { describe, expect, it, vi, type Mock } from "vitest";

import type { ReviewQuestionPayload, ReviewRequestResult } from "../../lib/submit-review";
import type { KontrolActions, KontrolState } from "./kontrol-flow";
import { createKontrolWiring } from "./kontrol-wiring";

const QUESTION: ReviewQuestionPayload = {
  questionId: 7,
  letter: "z",
  clue: "test ipucu",
  answer: "zeytin",
};

const NEXT: ReviewQuestionPayload = {
  questionId: 8,
  letter: "y",
  clue: "sıradaki",
  answer: "yaba",
};

const queueWith = (value: ReviewQuestionPayload | null): ReviewRequestResult => ({
  ok: true,
  value: { question: value, judgedToday: value ? 0 : 1 },
});

const state = (over: Partial<KontrolState>): KontrolState => ({
  phase: "question",
  question: QUESTION,
  judgedToday: 0,
  saved: false,
  failure: null,
  ...over,
});

const LOADING: KontrolState = {
  phase: "loading",
  question: null,
  judgedToday: 0,
  saved: false,
  failure: null,
};

type WiringHarness = {
  wiring: ReturnType<typeof createKontrolWiring>;
  fetchQueue: Mock;
  submit: Mock;
  focusHeading: Mock;
  focusNextQuestion: Mock;
  states: KontrolState[];
};

/** Üretim istemcisiyle AYNI bağımlılıklarla örneklenir; yalnız uçlar sahte. */
function harness(
  overrides: {
    fetchQueue?: () => Promise<ReviewRequestResult>;
    submit?: (request: unknown) => Promise<unknown>;
  } = {},
): WiringHarness {
  const states: KontrolState[] = [];
  const fetchQueue = vi.fn(overrides.fetchQueue ?? (async () => queueWith(QUESTION)));
  const submit = vi.fn(overrides.submit ?? (async () => ({ ok: true as const })));
  const focusHeading = vi.fn();
  const focusNextQuestion = vi.fn();

  const wiring = createKontrolWiring({
    fetchQueue: fetchQueue as unknown as () => Promise<ReviewRequestResult>,
    submit: submit as unknown as KontrolActions["submit"],
    isMounted: () => true,
    onUnauthorized: () => {},
    setState: (next) => states.push(next),
  });

  return { wiring, fetchQueue, submit, focusHeading, focusNextQuestion, states };
}

/** İstemcinin render etkisi: wiring'e aynı hedeflerle odağı uygula. */
function syncFocus(h: WiringHarness, next: KontrolState): void {
  h.wiring.syncFocus(next, {
    heading: h.focusHeading,
    nextQuestionButton: h.focusNextQuestion,
  });
}

describe("createKontrolWiring — kuyruk ve bağlantı", () => {
  it("kuyruk geldiğinde state'i taşır ve başlığı odaklar", async () => {
    const h = harness();

    await h.wiring.load();
    syncFocus(h, h.wiring.state);

    expect(h.states.at(-1)).toMatchObject({ phase: "question", question: QUESTION });
    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });

  it("görülen sorunun işleyicisi o soruya hüküm gönderir", async () => {
    const h = harness();
    await h.wiring.load();

    h.wiring.verdictHandler(QUESTION.questionId)("broken");

    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "broken" });
  });

  it("soru yokken işleyici hiçbir şey yapmaz", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });
    await h.wiring.load();

    h.wiring.verdictHandler(null)("broken");

    expect(h.submit).not.toHaveBeenCalled();
  });
});

describe("createKontrolWiring — eski çizim, yeni soru", () => {
  it("eski bir çizimin işleyicisi yeni soruya hükmedemez", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    await h.wiring.load();
    await h.wiring.verdictHandler(QUESTION.questionId)("broken");

    // İlk hüküm tamamlanınca sıradaki soru GERÇEKTEN ekrana gelmiş olmalı:
    // kilit hâlâ ilk işteyken gönderilen ikinci olay, soru bağlantısını değil
    // yalnızca kilidi sınardı.
    await vi.waitFor(() => expect(h.wiring.state.question?.questionId).toBe(NEXT.questionId));

    const staleHandler = h.wiring.verdictHandler(QUESTION.questionId); // eski çizim
    staleHandler("sound");

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.submit).toHaveBeenLastCalledWith({
      questionId: QUESTION.questionId,
      verdict: "broken",
    });
  });
});

describe("createKontrolWiring — odak", () => {
  it("yeni soru ve yeni aşamayla başlığa odak; yüklemede hiçbir yere", () => {
    const h = harness();

    syncFocus(h, LOADING); // yükleme aşamasında odak kıpırdamaz
    expect(h.focusHeading).not.toHaveBeenCalled();

    syncFocus(h, state({})); // ilk soru: başlığa
    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();

    syncFocus(h, state({ question: NEXT })); // sıradaki soru: başlığa
    expect(h.focusHeading).toHaveBeenCalledTimes(2);

    syncFocus(h, state({ phase: "empty", question: null })); // boş kuyruk: başlığa
    expect(h.focusHeading).toHaveBeenCalledTimes(3);
  });

  it("aynı soruda hata metni odak kıpırdatmaz", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    syncFocus(h, state({ failure: "Hüküm kaydedilemedi" }));

    expect(h.focusHeading).not.toHaveBeenCalled();
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });

  it("kaydedildi işareti hüküm düğmesini götürünce odak 'Sıradaki soru'ya geçer", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    // Hüküm kaydedildi ama sıradaki soru gelmedi: aynı soru, saved işareti.
    syncFocus(h, state({ saved: true }));

    expect(h.focusNextQuestion).toHaveBeenCalledTimes(1);
    expect(h.focusHeading).not.toHaveBeenCalled();

    // GET yeniden başarısız olsa da odak artık düğmededir; tekrar geçmez.
    syncFocus(h, state({ saved: true }));
    expect(h.focusNextQuestion).toHaveBeenCalledTimes(1);
  });

  it("kaydedildi işareti başka bir soruyla gelirse başlık odaklanır (new question wins)", () => {
    const h = harness();
    syncFocus(h, state({}));
    h.focusHeading.mockClear();

    syncFocus(h, state({ question: NEXT, saved: true }));

    expect(h.focusHeading).toHaveBeenCalledTimes(1);
    expect(h.focusNextQuestion).not.toHaveBeenCalled();
  });
});
