import { describe, expect, it, vi } from "vitest";

import { ANSWER_MAX_LENGTH } from "../../lib/answer-length";
import { createSingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
} from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

type SetupOptions = {
  /** Cevap işlemenin davranışı: gecikmeli ya da hatalı sunucu simülasyonu. */
  resolveImpl?: (answer: string) => Promise<void>;
  /** Odak isteklerini de `calls` kaydına yazar (varsayılan: yazmaz). */
  logFocus?: boolean;
  /** Formun gösterdiği hata mesajı (varsayılan: yok). */
  error?: string | null;
};

function setup(
  answerText = "kedi",
  { resolveImpl, logFocus = false, error = null }: SetupOptions = {},
) {
  // Sıra önemli olan çağrıların ortak kaydı: prime, preventDefault, resolve.
  const calls: string[] = [];
  vi.mocked(primeAudioContext).mockReset();
  vi.mocked(primeAudioContext).mockImplementation(() => {
    calls.push("prime");
  });

  // Üretim sözleşmesi: onResolve "cevabın ait olduğu oyun hâlâ sürüyor"
  // der; oyun sürerken true döner (bkz. play-wiring.ts resolveCurrent).
  const onResolve = vi.fn(async (answer: string) => {
    calls.push(`resolve:${answer}`);
    await resolveImpl?.(answer);
    return true;
  });
  const focus = vi.fn(() => {
    if (logFocus) calls.push("focus");
  });
  const inputRef = { current: { focus } as unknown as HTMLInputElement };

  // Üst bileşenin yaptığı gibi tek bir kilit; `pending` her render'da onun
  // anlık durumundan gelir (PlayClient'ta setPending ile aynı sonuç).
  const flight = createSingleFlight();
  const render = () =>
    AnswerForm({
      clue: "Miyavlayan evcil hayvan",
      answerText,
      onAnswerChange: vi.fn(),
      onResolve,
      inputRef,
      flight,
      pending: flight.busy,
      error,
    });
  const query = (tree: ReturnType<typeof render>) => ({
    tree,
    form: findOne(tree, byTag("form")),
    input: findOne(tree, byTag("input")),
    gonder: findOne(tree, buttonLabelled("Gönder")),
    pas: findOne(tree, buttonLabelled("Pas")),
  });

  return {
    ...query(render()),
    calls,
    onResolve,
    focus,
    flight,
    /** Aynı prop'larla yeniden çizer: uçan istek sırasındaki arayüzü görmek için. */
    rerender: () => query(render()),
  };
}

function fakeEvent(key?: string, calls?: string[]) {
  return {
    key,
    preventDefault: vi.fn(() => {
      calls?.push("preventDefault");
    }),
  };
}

describe("AnswerForm — Gönder ve Pas butonları", () => {
  it("iki buton da formun içinde ve cevap kutusundan sonra Pas -> Gönder sırasıyla geliyor", () => {
    const { tree } = setup();

    const order = findAll(tree, (el) => ["input", "button"].includes(String(el.type))).map(
      (el) => (el.type === "input" ? "input" : (el.props.type ?? "button")),
    );

    expect(order).toEqual(["input", "button", "submit"]);
  });

  it("Gönder submit butonu, Pas ise formu göndermeyen normal buton", () => {
    const { gonder, pas } = setup();

    expect(gonder.props.type).toBe("submit");
    expect(pas.props.type).toBe("button");
  });

  it("Gönder ile Enter aynı yolu izler: ikisi de formun onSubmit'ine düşer", () => {
    const { form, input, onResolve } = setup("kedi");

    // Enter: keydown'ı engellenmez, tarayıcı formu kendisi gönderir.
    const enter = fakeEvent("Enter");
    handler(input, "onKeyDown")(enter);
    expect(enter.preventDefault).not.toHaveBeenCalled();
    expect(onResolve).not.toHaveBeenCalled();

    // Hem Enter'ın hem Gönder'in tetiklediği form gönderimi cevabı işler.
    const submit = fakeEvent();
    handler(form, "onSubmit")(submit);

    expect(submit.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("kedi");
  });

  it("Pas butonu boş cevapla çözer (sunucu boş cevabı pas sayar)", () => {
    const { pas, onResolve } = setup("yarım kalmış yazı");

    handler(pas, "onClick")();

    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("");
  });

  it("Tab kısayolu kaldırılmadı: varsayılanı engelleyip pas geçer", () => {
    const { input, onResolve } = setup();

    const tab = fakeEvent("Tab");
    handler(input, "onKeyDown")(tab);

    expect(tab.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("");
  });
});

describe("AnswerForm — Pas butonu ile Tab aynı kod yolunu kullanır", () => {
  function passViaButton(answerText: string) {
    const { pas, calls, onResolve } = setup(answerText);
    handler(pas, "onClick")(fakeEvent());
    return { calls, onResolve };
  }

  function passViaTab(answerText: string) {
    const { input, calls, onResolve } = setup(answerText);
    handler(input, "onKeyDown")(fakeEvent("Tab"));
    return { calls, onResolve };
  }

  it("aynı çağrı dizisini üretir: önce prime, sonra boş cevapla resolve", () => {
    const button = passViaButton("kedi");
    const tab = passViaTab("kedi");

    expect(button.calls).toEqual(["prime", "resolve:"]);
    expect(tab.calls).toEqual(button.calls);
  });

  it("kutuda yazılı metin olsa da ikisi de onu görmezden gelip boş cevap gönderir", () => {
    for (const { onResolve } of [passViaButton("yarım kalmış"), passViaTab("yarım kalmış")]) {
      expect(onResolve).toHaveBeenCalledTimes(1);
      expect(onResolve).toHaveBeenCalledWith("");
    }
  });

  it("Tab dışındaki tuşlar pas geçmez", () => {
    const { input, onResolve } = setup();

    handler(input, "onKeyDown")(fakeEvent("a"));
    handler(input, "onKeyDown")(fakeEvent("Enter"));

    expect(onResolve).not.toHaveBeenCalled();
  });
});

describe("AnswerForm — butonlar primeAudioContext'i her şeyden önce çağırır", () => {
  it("Pas: prime senkron ve resolve'dan önce", () => {
    const { pas, calls } = setup();

    handler(pas, "onClick")(fakeEvent("", calls));

    // await yok: prime, jestin senkron çağrı yığınında çalışmış olmalı.
    expect(calls).toEqual(["prime", "resolve:"]);
  });

  it("Gönder (form submit): prime, preventDefault ve resolve'dan bile önce", () => {
    const { form, calls } = setup("kedi");

    handler(form, "onSubmit")(fakeEvent(undefined, calls));

    expect(calls).toEqual(["prime", "preventDefault", "resolve:kedi"]);
  });

  it("cevap kutusundaki tuş vuruşu da prime ediyor (mevcut davranış korunuyor)", () => {
    const { input, calls } = setup();

    handler(input, "onKeyDown")(fakeEvent("a", calls));

    expect(calls).toEqual(["prime"]);
  });
});

describe("AnswerForm — butona dokunmak cevap kutusunun odağını kaybettirmez", () => {
  it("Gönder ve Pas: mousedown varsayılanı engellenir, odak input'tan çalınmaz", () => {
    const { gonder, pas } = setup();

    for (const button of [gonder, pas]) {
      const down = fakeEvent();
      handler(button, "onMouseDown")(down);
      expect(down.preventDefault).toHaveBeenCalledTimes(1);
    }
  });

  it("cevap kutusunun kendisi mousedown'ı engellemez (yazabilmek için)", () => {
    const { input } = setup();

    expect(input.props.onMouseDown).toBeUndefined();
  });

  it("Pas: odak önce senkron, işlem bitince bir kez daha input'a verilir", async () => {
    let finish!: () => void;
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });

    const done = handler(pas, "onClick")() as Promise<void>;

    // Sunucu yanıtı gelmeden: jestin içinde odak verilmiş, henüz "sonra" yok.
    expect(calls).toEqual(["prime", "focus", "resolve:"]);

    finish();
    await done;
    expect(calls).toEqual(["prime", "focus", "resolve:", "focus"]);
  });

  it("Gönder: odak önce senkron, işlem bitince bir kez daha input'a verilir", async () => {
    let finish!: () => void;
    const { form, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });

    const done = handler(form, "onSubmit")(fakeEvent(undefined, calls)) as Promise<void>;
    expect(calls).toEqual(["prime", "preventDefault", "focus", "resolve:kedi"]);

    finish();
    await done;
    expect(calls).toEqual(["prime", "preventDefault", "focus", "resolve:kedi", "focus"]);
  });

  it("Tab kısayolu da aynı odak korumasından geçer", async () => {
    const { input, focus } = setup("kedi");

    await handler(input, "onKeyDown")(fakeEvent("Tab"));

    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("işlem hata fırlatsa da (ağ kopması) odak input'a geri verilir", async () => {
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () => Promise.reject(new Error("ağ hatası")),
    });

    await expect(handler(pas, "onClick")() as Promise<void>).rejects.toThrow("ağ hatası");

    expect(calls.at(-1)).toBe("focus");
  });

  it("onResolve false dönerse (oyun bitti/yeniden başladı) odak GERİ VERİLMEZ", async () => {
    // Üretim akışı: uçarken kalan eski cevap, "Yeniden oyna" ile açılan yeni
    // oyunun kutusunu odaktan çıkarmasın (bkz. play-wiring.ts resolveCurrent).
    const { pas, calls, onResolve } = setup("kedi", { logFocus: true });
    let finish!: () => void;
    onResolve.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = () => resolve(false);
        }),
    );

    const done = handler(pas, "onClick")() as Promise<void>;

    // Senkron odak verildi; "işlemden sonra" olan henüz yok.
    expect(calls).toEqual(["prime", "focus"]);

    finish();
    await done;

    // Oyun bitti: ikinci odak yok.
    expect(calls).toEqual(["prime", "focus"]);
  });
});

describe("AnswerForm — dokunma hedefleri en az 44×44", () => {
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);

  it("Gönder, Pas ve cevap kutusu min-h-11 / min-w-11 (2.75rem = 44px) taşıyor", () => {
    const { gonder, pas, input } = setup();

    for (const [name, el] of [
      ["Gönder", gonder],
      ["Pas", pas],
      ["cevap kutusu", input],
    ] as const) {
      expect(classesOf(el), name).toEqual(expect.arrayContaining(["min-h-11", "min-w-11"]));
    }
  });
});

describe("AnswerForm — dar ekran (~400px) düzeni", () => {
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);

  it("form dikey yığılıyor ve tam genişlikte: kutu üstte, butonlar altta", () => {
    const { form, tree } = setup();

    expect(classesOf(form)).toEqual(expect.arrayContaining(["flex", "flex-col", "w-full"]));

    // DOM sırası kutu → butonlar; flex-col ile görsel sıra da aynı.
    const order = findAll(tree, (el) => ["input", "button"].includes(String(el.type))).map(
      (el) => String(el.type),
    );
    expect(order).toEqual(["input", "button", "button"]);
  });

  it("butonlar tam genişlikte bir satırda: sarı Pas solda, kobalt Gönder sağda ve daha geniş", () => {
    const { tree, gonder, pas } = setup();
    const row = findOne(tree, (el) => el.type === "div");

    expect(classesOf(row)).toEqual(expect.arrayContaining(["flex", "w-full"]));
    expect(classesOf(pas)).toEqual(expect.arrayContaining(["flex-1", "bg-yellow", "text-ink"]));
    expect(classesOf(gonder)).toEqual(
      expect.arrayContaining(["flex-[2]", "bg-cobalt", "text-enamel"]),
    );
  });

  it("sabit piksel genişliği yok: taşma yaratacak w-/min-w-/max-w- sayısal ya da keyfi sınıf kullanılmıyor", () => {
    const { tree } = setup();

    // 44px dokunma tabanı (min-w-11) tek meşru sabit; başka her sayısal/keyfi
    // genişlik 400px'de taşabilir. Adlı token'lar (max-w-field) serbest.
    const fixedWidths = findAll(tree, () => true)
      .flatMap(classesOf)
      .filter((c) => /^(?:min-|max-)?w-(?:\d+|\[[^\]]+\])$/.test(c))
      .filter((c) => c !== "min-w-11");

    expect(fixedWidths).toEqual([]);
  });
});

describe("AnswerForm — istek uçarken ikinci gönderim tetiklenmez", () => {
  /** Elle bitirilebilen sunucu yanıtı: "uçan istek". */
  function inFlight(answerText = "kedi") {
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const ctx = setup(answerText, {
      resolveImpl: () =>
        new Promise<void>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    });
    return { ...ctx, finish: () => finish(), fail: (e: Error) => fail(e) };
  }

  it("Pas'a art arda iki kez dokunmak tek istek gönderir (aynı tick'te bile)", async () => {
    const { pas, onResolve, finish } = inFlight();

    const first = handler(pas, "onClick")() as Promise<void>;
    const second = handler(pas, "onClick")() as Promise<void>;

    expect(onResolve).toHaveBeenCalledTimes(1);

    finish();
    await Promise.all([first, second]);
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it("Gönder'e art arda iki kez basmak tek istek gönderir; yok sayılan gönderim yine de preventDefault eder", async () => {
    const { form, onResolve, finish } = inFlight("kedi");

    const firstEvent = fakeEvent();
    const secondEvent = fakeEvent();
    const first = handler(form, "onSubmit")(firstEvent) as Promise<void>;
    const second = handler(form, "onSubmit")(secondEvent) as Promise<void>;

    expect(onResolve).toHaveBeenCalledTimes(1);
    // Yok sayılsa da varsayılan engellenmeli, yoksa tarayıcı sayfayı yeniden yükler.
    expect(secondEvent.preventDefault).toHaveBeenCalledTimes(1);

    finish();
    await Promise.all([first, second]);
  });

  it("Enter'ın tuş tekrarı: uçan istek varken gelen form gönderimi yok sayılır", async () => {
    const { form, input, onResolve, finish } = inFlight("kedi");

    const first = handler(form, "onSubmit")(fakeEvent()) as Promise<void>;

    // Enter basılı tutulunca keydown tekrar eder; engellenmez, tarayıcı formu
    // yine gönderir — kilit bunu yakalar.
    const repeat = fakeEvent("Enter");
    handler(input, "onKeyDown")(repeat);
    expect(repeat.preventDefault).not.toHaveBeenCalled();
    await handler(form, "onSubmit")(fakeEvent());

    expect(onResolve).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });

  it("Tab: uçan istek varken odak kaymasın diye engellenir ama ikinci pas gönderilmez", async () => {
    const { input, form, onResolve, finish } = inFlight("kedi");

    const first = handler(form, "onSubmit")(fakeEvent()) as Promise<void>;

    const tab = fakeEvent("Tab");
    await handler(input, "onKeyDown")(tab);

    expect(tab.preventDefault).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith("kedi");

    finish();
    await first;
  });

  it("yollar arası tek kilit: uçan Pas varken Gönder de, uçan Gönder varken Pas da yok sayılır", async () => {
    const passFirst = inFlight("kedi");
    const p = handler(passFirst.pas, "onClick")() as Promise<void>;
    await handler(passFirst.form, "onSubmit")(fakeEvent());
    expect(passFirst.onResolve).toHaveBeenCalledTimes(1);
    expect(passFirst.onResolve).toHaveBeenCalledWith("");
    passFirst.finish();
    await p;

    const submitFirst = inFlight("kedi");
    const s = handler(submitFirst.form, "onSubmit")(fakeEvent()) as Promise<void>;
    await handler(submitFirst.pas, "onClick")();
    expect(submitFirst.onResolve).toHaveBeenCalledTimes(1);
    expect(submitFirst.onResolve).toHaveBeenCalledWith("kedi");
    submitFirst.finish();
    await s;
  });

  it("istek bitince yeni gönderim çalışır", async () => {
    const { pas, onResolve, finish } = inFlight();

    const first = handler(pas, "onClick")() as Promise<void>;
    finish();
    await first;

    void handler(pas, "onClick")();
    expect(onResolve).toHaveBeenCalledTimes(2);
  });
});

describe("AnswerForm — uçan istek sırasında arayüz", () => {
  const ariaDisabled = (el: { props: Record<string, unknown> }) => el.props["aria-disabled"];

  it("Gönder ve Pas aria-disabled olur; cevap kutusu AÇIK kalır (klavye kapanmasın)", async () => {
    const { pas, rerender, flight } = setup("kedi", { resolveImpl: () => new Promise(() => {}) });

    expect(ariaDisabled(rerender().gonder)).toBe(false);
    expect(ariaDisabled(rerender().pas)).toBe(false);

    void handler(pas, "onClick")();
    expect(flight.busy).toBe(true);

    const during = rerender();
    expect(ariaDisabled(during.gonder)).toBe(true);
    expect(ariaDisabled(during.pas)).toBe(true);
    // Input devre dışı olursa telefonda klavye kapanır.
    expect(during.input.props.disabled).toBeUndefined();
    expect(during.input.props.readOnly).toBeUndefined();
  });

  it("butonlar gerçek `disabled` değil: fare olayları (odak koruması) yutulmasın", () => {
    const { gonder, pas, rerender } = setup("kedi", { resolveImpl: () => new Promise(() => {}) });
    void handler(pas, "onClick")();

    for (const button of [rerender().gonder, rerender().pas]) {
      expect(button.props.disabled).toBeUndefined();
      const down = fakeEvent();
      handler(button, "onMouseDown")(down);
      expect(down.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(gonder.props.type).toBe("submit");
  });

  it("devre dışı görünüm sınıfı tanımlı (aria-disabled:opacity-40)", () => {
    const { gonder, pas } = setup();

    for (const button of [gonder, pas]) {
      expect(button.props.className).toContain("aria-disabled:opacity-40");
    }
  });

  it("istek bitince butonlar yeniden etkinleşir", async () => {
    const { pas, rerender, finish } = (() => {
      let done!: () => void;
      const ctx = setup("kedi", {
        resolveImpl: () =>
          new Promise<void>((resolve) => {
            done = resolve;
          }),
      });
      return { ...ctx, finish: () => done() };
    })();

    const running = handler(pas, "onClick")() as Promise<void>;
    expect(ariaDisabled(rerender().pas)).toBe(true);

    finish();
    await running;

    expect(ariaDisabled(rerender().pas)).toBe(false);
    expect(ariaDisabled(rerender().gonder)).toBe(false);
  });
});

describe("AnswerForm — istek hata ile bitince kontroller yeniden açılır", () => {
  it("başarısız tek istek oyunu kilitlemez: butonlar etkinleşir ve sonraki gönderim çalışır", async () => {
    let attempt = 0;
    const { pas, form, rerender, onResolve, flight } = setup("kedi", {
      resolveImpl: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error("ağ koptu");
      },
    });

    // Yol içinde arayüz kilitli, hata sonrası açık.
    const failing = handler(pas, "onClick")() as Promise<void>;
    expect(rerender().pas.props["aria-disabled"]).toBe(true);
    await expect(failing).rejects.toThrow("ağ koptu");

    expect(flight.busy).toBe(false);
    expect(rerender().pas.props["aria-disabled"]).toBe(false);
    expect(rerender().gonder.props["aria-disabled"]).toBe(false);

    // Yeniden denemek mümkün: hem Gönder hem Pas yolu çalışır.
    await handler(form, "onSubmit")(fakeEvent());
    expect(onResolve).toHaveBeenCalledTimes(2);
    expect(onResolve).toHaveBeenLastCalledWith("kedi");
  });

  it("hata sonrası odak input'a geri verilir (klavye açık kalır)", async () => {
    const { pas, calls } = setup("kedi", {
      logFocus: true,
      resolveImpl: () => Promise.reject(new Error("ağ koptu")),
    });

    await expect(handler(pas, "onClick")() as Promise<void>).rejects.toThrow("ağ koptu");

    expect(calls.at(-1)).toBe("focus");
  });
});

describe("AnswerForm — cevap kutusu sunucunun uzunluk sınırıyla aynı", () => {
  it("maxLength ANSWER_MAX_LENGTH: kutu, sunucunun reddedeceği cevabı yazdırmaz", () => {
    const { input } = setup();

    expect(input.props.maxLength).toBe(ANSWER_MAX_LENGTH);
  });
});

describe("AnswerForm — başarısız istek mesajı", () => {
  const MESSAGE = "Cevap gönderilemedi. Tekrar dene.";
  const classesOf = (el: { props: { className?: string } }) =>
    (el.props.className ?? "").split(/\s+/);
  const alerts = (tree: Parameters<typeof findAll>[0]) =>
    findAll(tree, (el) => el.props.role === "alert");

  it("hata yokken hiçbir uyarı çizilmez", () => {
    const { tree } = setup("kedi", { error: null });

    expect(alerts(tree)).toHaveLength(0);
  });

  it("hata varken tek bir role=alert öğesi mesajı gösterir", () => {
    const { tree } = setup("kedi", { error: MESSAGE });

    const [alert, ...rest] = alerts(tree);
    expect(rest).toHaveLength(0);
    expect(alert.type).toBe("p");
    expect(textOf(alert.props.children)).toBe(MESSAGE);
    expect(classesOf(alert)).toContain("text-danger");
  });

  it("mesaj butonların altında, formun içinde", () => {
    const { tree } = setup("kedi", { error: MESSAGE });

    const order = findAll(
      tree,
      (el) => ["input", "button"].includes(String(el.type)) || el.props.role === "alert",
    ).map((el) => (el.props.role === "alert" ? "alert" : String(el.type)));

    expect(order).toEqual(["input", "button", "button", "alert"]);
  });

  it("mesaj kontrolleri kilitlemez: oyuncu aynı soruyu tekrar deneyebilir", async () => {
    const { pas, gonder, form, onResolve } = setup("kedi", { error: MESSAGE });

    expect(pas.props["aria-disabled"]).toBe(false);
    expect(gonder.props["aria-disabled"]).toBe(false);

    await handler(form, "onSubmit")(fakeEvent());
    expect(onResolve).toHaveBeenCalledWith("kedi");
  });
});
