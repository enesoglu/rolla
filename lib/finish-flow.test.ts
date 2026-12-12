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
      clue: "İpucu",
      outcome: "correct",
      submittedAnswer: "elma",
      correctAnswer: "elma",
    },
  ],
};

const SUCCESS: SubmitFinishResult = { ok: true, result: RESULT };

/** OK olmayan her tür sonuç: oyun kilitlenmemeli, tekrar denenebilmeli. */
const FAILURES: [string, SubmitFinishResult][] = [
  ["HTTP 500", { ok: false, reason: "http", status: 500 }],
  ["HTTP 401", { ok: false, reason: "http", status: 401 }],
  ["HTTP 404", { ok: false, reason: "http", status: 404 }],
  ["ağ hatası", { ok: false, reason: "network" }],
  ["zaman aşımı", { ok: false, reason: "timeout" }],
  ["bozuk yanıt", { ok: false, reason: "invalid" }],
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

describe("finish flow — başarılı bitiş", () => {
  it("sonucu bir kez bildirir ve kilitlenmez", async () => {
    const { flow, onFinished, submit, run } = setup(SUCCESS);

    await run();

    expect(submit).toHaveBeenCalledWith(7);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("bir kez başarıyla bitince bir daha istek atılmaz (auto da manual de)", async () => {
    const { onFinished, submit, run } = setup(SUCCESS);

    await run("manual");
    await run("manual");
    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("oturum yoksa hiçbir şey yapmaz", async () => {
    const { flow, submit, run } = setup(SUCCESS);

    await run("manual", null);

    expect(submit).not.toHaveBeenCalled();
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });
});

describe("finish flow — başarısız istek oyunu kilitlemez, tekrar denenebilir", () => {
  it.each(FAILURES)("%s: bildirilmez, kilit açılır, failed olur", async (_label, failure) => {
    const { flow, onFinished, run } = setup(failure);

    await run();

    expect(onFinished).not.toHaveBeenCalled();
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
  });

  it.each(FAILURES)("%s: ardından elle tekrar denemek gerçekten istek atar ve başarır", async (_l, failure) => {
    const { flow, onFinished, submit, run } = setup(failure, SUCCESS);

    await run();
    await run("manual");

    expect(submit).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("art arda birçok başarısızlıktan sonra da tekrar denenebilir", async () => {
    const failure: SubmitFinishResult = { ok: false, reason: "http", status: 500 };
    const { flow, onFinished, submit, run } = setup(failure, failure, failure, SUCCESS);

    for (let i = 0; i < 4; i += 1) await run("manual");

    expect(submit).toHaveBeenCalledTimes(4);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(flow.state.failed).toBe(false);
  });

  it("429: beklenecek saniye state'e taşınır; başka hata taşımaz, başarılı tekrar temizler", async () => {
    const { flow, run } = setup({
      ok: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 42,
    });

    await run("manual");

    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: 42 });

    // Başarılı tekrar süreyi siler.
    await run("manual");
    expect(flow.state).toEqual({ busy: false, failed: false, retryAfterSeconds: null });
  });

  it("submit beklenmedik şekilde fırlatsa bile oyun kilitlenmez, failed olur, tekrar denenir", async () => {
    const flow = createFinishFlow();
    const onFinished = vi.fn();
    let calls = 0;
    const actions: FinishActions = {
      submit: async () => {
        calls += 1;
        if (calls === 1) throw new Error("beklenmedik");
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

describe("finish flow — tek uçan istek", () => {
  it("istek uçarken gelen ikinci çağrı (auto ya da manual) yok sayılır", async () => {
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

describe("finish flow — süre dolunca otomatik tetiklenen finish aynı yolu izler", () => {
  it("ilk otomatik deneme çalışır", async () => {
    const { submit, run } = setup(SUCCESS);

    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("başarısız otomatik denemeden sonra sayaç her saniye tetiklese de istek yağdırmaz", async () => {
    const { flow, submit, run } = setup({ ok: false, reason: "http", status: 500 });

    await run("auto");
    for (let tick = 0; tick < 30; tick += 1) await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
  });

  it("otomatik deneme başarısız olduktan sonra oyuncu elle tekrar dener ve bitirir", async () => {
    const { flow, onFinished, submit, run } = setup({ ok: false, reason: "timeout" }, SUCCESS);

    await run("auto");
    await run("auto"); // sayaç: susar
    await run("manual"); // oyuncu "Tekrar dene"ye dokundu

    expect(submit).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledWith(RESULT);
    expect(flow.state.failed).toBe(false);
  });

  it("elle başlatılan bitirme başarısız olduktan sonra da sayaç susar", async () => {
    const { submit, run } = setup({ ok: false, reason: "network" });

    await run("manual");
    await run("auto");

    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe("finish flow — arayüz durumu bildirimleri", () => {
  it("başarı: önce busy, sonra idle; failed hiç olmaz", async () => {
    const { states, run } = setup(SUCCESS);

    await run();

    expect(states).toEqual([
      { busy: true, failed: false, retryAfterSeconds: null },
      { busy: false, failed: false, retryAfterSeconds: null },
    ]);
  });

  it("başarısızlık: busy sonrası failed", async () => {
    const { states, run } = setup({ ok: false, reason: "http", status: 500 });

    await run();

    expect(states).toEqual([
      { busy: true, failed: false, retryAfterSeconds: null },
      { busy: false, failed: true, retryAfterSeconds: null },
    ]);
  });

  it("tekrar deneme sürerken failed true kalır (mesaj ve düğme yerinde, düğme meşgul)", async () => {
    const { states, run } = setup({ ok: false, reason: "http", status: 500 }, SUCCESS);

    await run();
    states.length = 0;
    await run("manual");

    expect(states).toEqual([
      { busy: true, failed: true, retryAfterSeconds: null },
      { busy: false, failed: false, retryAfterSeconds: null },
    ]);
  });

  it("yok sayılan çağrı bildirim üretmez", async () => {
    const { states, run } = setup(SUCCESS);

    await run("manual", null);

    expect(states).toEqual([]);
  });
});

describe("finish flow — gerçek istek katmanıyla: 500 ve zaman aşımı", () => {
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

  it("500 dönen finish oyunu kilitlemez: failed olur, tekrar denenince biter", async () => {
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

  it("zaman aşımına uğrayan finish aynı şekilde davranır; süre dolunca kilit açılır", async () => {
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

    const pending = run("auto"); // süre doldu, sayaç tetikledi
    expect(flow.state.busy).toBe(true); // takılan istek kilidi tutuyor

    await run("manual"); // uçarken ikinci istek atılmaz
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await pending;

    expect(flow.state).toEqual({ busy: false, failed: true, retryAfterSeconds: null });
    expect(onFinished).not.toHaveBeenCalled();

    // Sayaç her saniye tetiklese de yağmur yok...
    for (let i = 0; i < 20; i += 1) await run("auto");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // ...ama oyuncu elle tekrar denerse biter.
    await run("manual");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("ağ kopması da kilidi bırakır ve tekrar denenebilir", async () => {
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

  it("bozuk 2xx gövde (proxy HTML sayfası) sonuç ekranını çökertmez, tekrar denenir", async () => {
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
