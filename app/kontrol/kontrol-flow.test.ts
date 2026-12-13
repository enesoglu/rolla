import { describe, expect, it, vi, type Mock } from "vitest";

import type { RequestFailure } from "../../lib/post-json";
import {
  REVOKED_MEMBER_MESSAGE,
  type ReviewQuestionPayload,
  type ReviewRequestResult,
} from "../../lib/submit-review";
import {
  createKontrolFlow,
  INITIAL_KONTROL_STATE,
  verdictFailureMessage,
  type KontrolActions,
  type KontrolState,
} from "./kontrol-flow";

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
  actions: KontrolActions & { isMounted: () => boolean };
  fetchQueue: Mock;
  submit: Mock;
  onUnauthorized: Mock;
  states: KontrolState[];
};

/** Akışı kurar; state güncellemelerini `states` dizisinde toplar. */
function harness(
  overrides: {
    fetchQueue?: KontrolActions["fetchQueue"];
    submit?: KontrolActions["submit"];
    isMounted?: () => boolean;
  } = {},
): Harness {
  const states: KontrolState[] = [];
  const fetchQueue = vi.fn(overrides.fetchQueue ?? (async () => queueWith(QUESTION)));
  const submit = vi.fn(overrides.submit ?? (async () => ({ ok: true as const })));
  const onUnauthorized = vi.fn();

  const actions: KontrolActions & { isMounted: () => boolean } = {
    fetchQueue: fetchQueue as unknown as KontrolActions["fetchQueue"],
    submit: submit as unknown as KontrolActions["submit"],
    isMounted: overrides.isMounted ?? (() => true),
    onUnauthorized,
    setState: (state) => states.push(state),
  };

  return { actions, fetchQueue, submit, onUnauthorized, states };
}

/** Akışın bıraktığı son state. */
function lastState({ states }: { states: KontrolState[] }): KontrolState {
  return states.at(-1) ?? INITIAL_KONTROL_STATE;
}

/** İstenen çözülene dek bekleyen bir promise; `resolve` dışarıya verilir. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("verdictFailureMessage", () => {
  it("429'da sunucunun süresini söyler", () => {
    expect(verdictFailureMessage({ ok: false, reason: "http", status: 429, retryAfterSeconds: 37 })).toBe(
      "Çok hızlı gittin. 37 saniye sonra tekrar dene.",
    );
  });

  it("başka her başarısızlıkta sade kısa metin", () => {
    expect(verdictFailureMessage({ ok: false, reason: "network" })).toBe(
      "Hüküm kaydedilemedi; yeniden dene.",
    );
  });
});

describe("load — kuyruğu getir", () => {
  it("soru gelince question olur", async () => {
    const h = harness();

    await createKontrolFlow(h.actions).load();

    expect(lastState(h)).toEqual({
      phase: "question",
      question: QUESTION,
      judgedToday: 0,
      saved: false,
      failure: null,
    });
  });

  it("kuyruk boşsa empty olur", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });

    await createKontrolFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "empty", question: null, judgedToday: 12 });
  });

  it("başarısız yükleme error olur; soru kalmaz", async () => {
    const h = harness({ fetchQueue: async () => queueFailure() });

    await createKontrolFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "error", question: null, saved: false });
  });

  it("GET 403'ü katkıların geri alındığı demektir: revoked aşaması", async () => {
    const h = harness({ fetchQueue: async () => queueFailure({ status: 403 }) });

    await createKontrolFlow(h.actions).load();

    expect(lastState(h)).toMatchObject({ phase: "revoked", question: null, saved: false });
  });

  it("401'de state'e dokunmaz, /giris'e yönlendirir", async () => {
    const h = harness({ fetchQueue: async () => queueFailure({ unauthorized: true, status: 401 }) });

    await createKontrolFlow(h.actions).load();

    expect(h.states).toEqual([]);
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("sayfa kalktıysa state'e dokunulmaz", async () => {
    const h = harness({ isMounted: () => false });

    await createKontrolFlow(h.actions).load();

    expect(h.states).toEqual([]);
  });
});

describe("judge — hüküm, görülen soruya bağlı", () => {
  it("hükmü gönderir, sıradaki soru kendiliğinden gelir", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "broken" });
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT, saved: false });
  });

  it("görülen soru akışın elindekiyle uyuşmuyorsa istek hiç atılmaz", async () => {
    const h = harness();
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(NEXT.questionId, "broken");

    expect(h.submit).not.toHaveBeenCalled();
    expect(h.fetchQueue).toHaveBeenCalledTimes(1);
    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION });
  });

  it("hüküm sonrası kuyruk boşalırsa empty olur", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueWith(null)),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "unsure");

    expect(lastState(h)).toMatchObject({ phase: "empty", question: null });
  });

  it("soru yokken hüküm hiç gönderilmez", async () => {
    const h = harness({ fetchQueue: async () => queueWith(null) });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).not.toHaveBeenCalled();
  });
});

describe("judge — başarısız hüküm", () => {
  it("ağ hatası soruyu ekranda bırakır ve kısa metin gösterir", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "network" } as RequestFailure),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toMatchObject({
      phase: "question",
      question: QUESTION,
      saved: false,
      failure: "Hüküm kaydedilemedi; yeniden dene.",
    });
    // Kuyruk yeniden istenmez: üye aynı soruya yeniden hükmedebilir.
    expect(h.fetchQueue).toHaveBeenCalledTimes(1);
  });

  it("429 ile reddedilen hüküm sunucunun süresini söyler", async () => {
    const h = harness({
      submit: async () =>
        ({ ok: false, reason: "http", status: 429, retryAfterSeconds: 20 }) as RequestFailure,
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toMatchObject({
      failure: "Çok hızlı gittin. 20 saniye sonra tekrar dene.",
      question: QUESTION,
    });
  });

  it("hüküm 401 alırsa /giris'e yönlendirir, state'e dokunmaz", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "http", status: 401 }) as RequestFailure,
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();
    const statesBefore = h.states.length;

    await flow.judge(QUESTION.questionId, "sound");

    expect(h.states).toHaveLength(statesBefore);
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404])(
    "POST %i bayat soru demektir: kuyruk yenilenir, hata metni yok",
    async (status) => {
      const h = harness({
        submit: async () => ({ ok: false, reason: "http", status }) as RequestFailure,
        fetchQueue: vi.fn()
          .mockResolvedValueOnce(queueWith(QUESTION))
          .mockResolvedValueOnce(queueWith(NEXT)),
      });
      const flow = createKontrolFlow(h.actions);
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

  it("POST 403'ün gerekçesi katkıların geri alınmasıysa: GET atılmadan revoked aşaması", async () => {
    // Hız limit kovası GET ve POST arasında paylaşımlı: POST pencerenin
    // son isteğiyse izleyen GET 429 alır. Gerekçe POST'UN gövdesinden geldi
    // (lib/submit-review.ts); GET'e hiç gerek kalmadan üye gerçeği okur.
    const h = harness({
      submit: async () =>
        ({
          ok: false,
          reason: "http",
          status: 403,
          serverReason: REVOKED_MEMBER_MESSAGE,
        }) as const,
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(lastState(h)).toEqual({
      phase: "revoked",
      question: null,
      judgedToday: 0,
      saved: false,
      failure: null,
    });
    expect(h.fetchQueue).toHaveBeenCalledTimes(1); // yalnız ilk yükleme
  });

  it("POST 403 gerekçesiz gelirse kuyruk yenilenir; GET 403 verince revoked gelir", async () => {
    const h = harness({
      submit: async () => ({ ok: false, reason: "http", status: 403 }) as RequestFailure,
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure({ status: 403 })),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");

    expect(h.fetchQueue).toHaveBeenCalledTimes(2);
    expect(lastState(h)).toMatchObject({ phase: "revoked", question: null, saved: false });
  });
});

describe("judge — hüküm kaydedildi, sıradaki soru gelmedi", () => {
  it("soru ekranda kalır, kaydedildi işareti taşır; GET yenilenir", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure())
        .mockResolvedValueOnce(queueWith(NEXT)),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");
    expect(lastState(h)).toEqual({
      phase: "question",
      question: QUESTION,
      judgedToday: 0,
      saved: true,
      failure: null,
    });

    // "Sıradaki soru" yalnız GET yapar: kuyruk gelince soru değişir.
    await flow.load();
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT, saved: false });
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  it("'Sıradaki soru' GET'i yine başarısızsa soru kaydedildi işaretiyle kalır", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure())
        .mockResolvedValueOnce(queueFailure()),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    await flow.judge(QUESTION.questionId, "sound");
    await flow.load();

    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION, saved: true });
  });

  it("kaydedildi durumunda hüküm düğmesi yok: judge hiç istek atamaz", async () => {
    const h = harness({
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockResolvedValueOnce(queueFailure()),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();
    await flow.judge(QUESTION.questionId, "sound");

    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.fetchQueue).toHaveBeenCalledTimes(2);
    expect(lastState(h)).toMatchObject({ phase: "question", question: QUESTION, saved: true });
  });
});

describe("tek uçuş kilidi", () => {
  it("hüküm uçarken ikinci dokunuş hiç istek başlatmaz", async () => {
    const submitGate = deferred<{ ok: true }>();
    const h = harness({
      submit: () => submitGate.promise,
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    const first = flow.judge(QUESTION.questionId, "sound");
    const second = flow.judge(QUESTION.questionId, "broken");
    submitGate.resolve({ ok: true });
    await Promise.all([first, second]);

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.submit).toHaveBeenCalledWith({ questionId: QUESTION.questionId, verdict: "sound" });
  });

  it("hükmü izleyen kuyruk GET'i beklerken bile kilit açılmaz", async () => {
    const submitGate = deferred<{ ok: true }>();
    const queueGate = deferred<ReviewRequestResult>();
    const h = harness({
      submit: () => submitGate.promise,
      fetchQueue: vi.fn()
        .mockResolvedValueOnce(queueWith(QUESTION))
        .mockImplementationOnce(() => queueGate.promise),
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();

    const first = flow.judge(QUESTION.questionId, "sound");
    submitGate.resolve({ ok: true }); // hüküm tamam
    // İzleyen GET İŞLEMİŞKEN ikinci dokunuş: POST ile GET arasındaki boşlukta
    // gönderilirse kilit ilk işteymiş gibi reddedilirdi, sınamak GET'i ıskalardı.
    await vi.waitFor(() => expect(h.fetchQueue).toHaveBeenCalledTimes(2));
    await flow.judge(QUESTION.questionId, "broken");

    expect(h.submit).toHaveBeenCalledTimes(1);
    queueGate.resolve(queueWith(NEXT));
    await first;
    expect(lastState(h)).toMatchObject({ phase: "question", question: NEXT });
  });
});

describe("sayfa kalkarsa", () => {
  it("hüküm uçarken çözülünce ne state ne kuyruk değişir", async () => {
    let mounted = true;
    const submitGate = deferred<{ ok: true }>();
    const h = harness({
      isMounted: () => mounted,
      submit: () => submitGate.promise,
    });
    const flow = createKontrolFlow(h.actions);
    await flow.load();
    const statesBefore = h.states.length;

    const pending = flow.judge(QUESTION.questionId, "sound");
    mounted = false; // sayfa kalktı
    submitGate.resolve({ ok: true }); // istek ancak şimdi döndü
    await pending;

    expect(h.states).toHaveLength(statesBefore);
    expect(h.fetchQueue).toHaveBeenCalledTimes(1); // yalnız ilk yükleme
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  it("kuyruk GET'i uçarken kalkarsa state'e dokunulmaz", async () => {
    let mounted = true;
    const queueGate = deferred<ReviewRequestResult>();
    const h = harness({
      isMounted: () => mounted,
      fetchQueue: () => queueGate.promise,
    });
    const flow = createKontrolFlow(h.actions);

    const pending = flow.load();
    mounted = false;
    queueGate.resolve(queueWith(QUESTION));
    await pending;

    expect(h.states).toEqual([]);
  });
});
