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

afterEach(() => {
  vi.useRealTimers();
});

const ALPHABET = ["a", "b", "c", "ç", "d"];
const QUESTION_IDS: Record<string, number> = { a: 11, b: 12, c: 13 };

/**
 * PlayClient'ın state'ini taklit eden küçük bir düzenek: aynı `actions`
 * sözleşmesi, ama state düz bir nesnede tutulup okunabiliyor.
 */
function harness(submit: (request: SubmitAnswerRequest) => Promise<SubmitResult>) {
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
        questionIdForLetter: (letter) => QUESTION_IDS[letter],
      },
      actions,
      answer,
    );

  return { state, run, actions };
}

const ok = (outcome: AnswerOutcome) => async (): Promise<SubmitResult> => ({ ok: true, outcome });

/** OK olmayan her tür sonuç: harf ilerlememeli. */
const FAILURES: [string, SubmitResult][] = [
  ["HTTP 500", { ok: false, reason: "http", status: 500 }],
  ["HTTP 401", { ok: false, reason: "http", status: 401 }],
  ["HTTP 404", { ok: false, reason: "http", status: 404 }],
  // Beklenecek süre bilinmeden gelen 429 da sıradan başarısızlıktır.
  ["HTTP 429 (Retry-After'suz)", { ok: false, reason: "http", status: 429 }],
  ["ağ hatası", { ok: false, reason: "network" }],
  ["zaman aşımı", { ok: false, reason: "timeout" }],
  ["bozuk yanıt", { ok: false, reason: "invalid" }],
];

describe("resolveAnswer — başarılı istek (mevcut akış korunuyor)", () => {
  it.each(["correct", "wrong", "passed"] as const)(
    "'%s': ses çalar, harf işaretlenir, kutu temizlenir, sonraki harfe geçilir",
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

  it("isteğe doğru oturum, soru ve cevap gider", async () => {
    const { state, run } = harness(ok("correct"));

    await run("kedi");

    expect(state.submitted).toEqual([{ sessionId: 1, questionId: 11, answer: "kedi" }]);
  });

  it("pas, boş cevapla gider", async () => {
    const { state, run } = harness(ok("passed"));

    await run("");

    expect(state.submitted).toEqual([{ sessionId: 1, questionId: 11, answer: "" }]);
  });

  it("son harf de çözülünce oyun biter ve seçili harf kalmaz", async () => {
    const { state, run } = harness(ok("correct"));

    await run("x"); // a
    await run("x"); // b
    await run("x"); // c

    expect(state.selectedLetter).toBeNull();
    expect(state.finished).toBe(1);
    expect(tallyRing(state.ring).correctCount).toBe(3);
  });

  it("'bitir' cevap sayılmaz: istek atılmaz, oyun biter", async () => {
    const { state, run } = harness(ok("correct"));

    await run("Bitir");

    expect(state.submitted).toEqual([]);
    expect(state.sounds).toEqual([]);
    expect(state.finished).toBe(1);
  });

  it("seçili harf, oturum ya da soru yoksa hiçbir şey yapmaz", async () => {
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

describe("resolveAnswer — başarısız istek oyuncuyu ilerletmez", () => {
  it.each(FAILURES)("%s: harf ilerlemez, sayaçlar artmaz, ses çalmaz", async (_label, failure) => {
    const { state, run } = harness(async () => failure);
    const ringBefore = state.ring;
    const tallyBefore = tallyRing(state.ring);

    await run("kedi");

    expect(state.selectedLetter).toBe("a");
    expect(state.ring).toBe(ringBefore); // aynı nesne: hiç setRing çağrılmadı
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(state.finished).toBe(0);
  });

  it.each(FAILURES)("%s: yazılan cevap kutuda kalır, hata mesajı gösterilir", async (_l, failure) => {
    const { state, run } = harness(async () => failure);

    await run("kedi");

    expect(state.answerText).toBe("kedi");
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);
  });

  it("hata mesajı kısa ve Türkçe", () => {
    expect(ANSWER_REQUEST_FAILED_MESSAGE).toBe("Cevap gönderilemedi. Tekrar dene.");
  });

  it("oyuncu aynı soruyu tekrar dener: başarılı olunca ilerler ve hata silinir", async () => {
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
    // İkisi de AYNI soruya gitti.
    expect(state.submitted.map((r) => r.questionId)).toEqual([11, 11]);
  });

  it("yeni deneme, sonuç gelmeden eski hata mesajını siler", async () => {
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
    expect(state.error).toBeNull(); // istek uçarken

    release();
    await retry;
  });

  it("pas isteği başarısız olursa harf pas görünmez", async () => {
    const { state, run } = harness(async () => ({ ok: false, reason: "http", status: 500 }));

    await run("");

    expect(state.ring.a).toBe("active");
    expect(tallyRing(state.ring).passCount).toBe(0);
    expect(state.sounds).toEqual([]);
  });
});

describe("resolveAnswer — hız limiti (429) mesajı", () => {
  const TOO_FAST: SubmitResult = { ok: false, reason: "http", status: 429, retryAfterSeconds: 45 };

  it("mesaj ne zaman tekrar deneneceğini söyler; harf ilerlemez, cevap kutuda kalır", async () => {
    const { state, run } = harness(async () => TOO_FAST);
    const ringBefore = state.ring;

    await run("kedi");

    expect(state.error).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");
    expect(state.ring).toBe(ringBefore); // aynı nesne: hiç setRing çağrılmadı
    expect(state.selectedLetter).toBe("a");
    expect(state.answerText).toBe("kedi");
    expect(state.sounds).toEqual([]);
  });

  it("cümleyi tek küçük işlev kurar: başka ekranlar aynı kaynaktan alır", () => {
    expect(rateLimitedMessage(45)).toBe("Çok hızlı gittin. 45 saniye sonra tekrar dene.");
  });

  it("süre gelmeden yeni deneme eski mesajı siler; sınır kalkınca ilerler", async () => {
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

describe("resolveAnswer — gerçek istek katmanıyla: 500 ve zaman aşımı kilidi bırakır", () => {
  const asFetch = (fn: unknown) => fn as typeof fetch;

  /** Gerçek submitAnswer, sahte fetch. */
  function realHarness(fetchImpl: unknown) {
    const h = harness((request) => submitAnswer(request, { fetchImpl: asFetch(fetchImpl) }));
    const flight = createSingleFlight();
    return { ...h, flight, attempt: (answer: string) => flight.run(() => h.run(answer)) };
  }

  it("500 dönen istek: harf ilerlemez, sayaçlar artmaz, ses çalmaz, KİLİT açılır", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 500 }));
    const { state, flight, attempt } = realHarness(fetchImpl);
    const tallyBefore = tallyRing(state.ring);

    await attempt("kedi");

    expect(state.selectedLetter).toBe("a");
    expect(tallyRing(state.ring)).toEqual(tallyBefore);
    expect(state.sounds).toEqual([]);
    expect(state.error).toBe(ANSWER_REQUEST_FAILED_MESSAGE);
    expect(flight.busy).toBe(false);

    // Kilit açık: sonraki deneme gerçekten istek atar.
    await attempt("kedi");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("zaman aşımına uğrayan istek aynı şekilde davranır; kilit süre dolunca açılır", async () => {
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
    expect(flight.busy).toBe(true); // takılan istek kilidi tutuyor

    // Kilitliyken ikinci deneme istek atmaz.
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

  it("ağ kopması da kilidi bırakır ve tekrar denenebilir", async () => {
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

  it("429 + Retry-After: mesaj saniyeyi söyler, harf ilerlemez, KİLİT açılır", async () => {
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

  it("başarılı gerçek istek akışı bozmaz", async () => {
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
