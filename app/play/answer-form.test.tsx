import { describe, expect, it, vi } from "vitest";

import { primeAudioContext } from "../../lib/sound";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
} from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

type SetupOptions = {
  /** Cevap işlemenin davranışı: gecikmeli ya da hatalı sunucu simülasyonu. */
  resolveImpl?: (answer: string) => Promise<void>;
  /** Odak isteklerini de `calls` kaydına yazar (varsayılan: yazmaz). */
  logFocus?: boolean;
};

function setup(answerText = "kedi", { resolveImpl, logFocus = false }: SetupOptions = {}) {
  // Sıra önemli olan çağrıların ortak kaydı: prime, preventDefault, resolve.
  const calls: string[] = [];
  vi.mocked(primeAudioContext).mockReset();
  vi.mocked(primeAudioContext).mockImplementation(() => {
    calls.push("prime");
  });

  const onResolve = vi.fn(async (answer: string) => {
    calls.push(`resolve:${answer}`);
    await resolveImpl?.(answer);
  });
  const focus = vi.fn(() => {
    if (logFocus) calls.push("focus");
  });
  const inputRef = { current: { focus } as unknown as HTMLInputElement };

  const tree = AnswerForm({
    clue: "Miyavlayan evcil hayvan",
    answerText,
    onAnswerChange: vi.fn(),
    onResolve,
    inputRef,
  });

  return {
    tree,
    calls,
    onResolve,
    focus,
    form: findOne(tree, byTag("form")),
    input: findOne(tree, byTag("input")),
    gonder: findOne(tree, buttonLabelled("Gönder")),
    pas: findOne(tree, buttonLabelled("Pas")),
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
  it("iki buton da formun içinde ve cevap kutusundan sonra geliyor", () => {
    const { tree } = setup();

    const order = findAll(tree, (el) => ["input", "button"].includes(String(el.type))).map(
      (el) => (el.type === "input" ? "input" : (el.props.type ?? "button")),
    );

    expect(order).toEqual(["input", "submit", "button"]);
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

  it("butonlar tam genişlikte bir satırda, genişliği eşit paylaşıyor", () => {
    const { tree, gonder, pas } = setup();
    const row = findOne(tree, (el) => el.type === "div");

    expect(classesOf(row)).toEqual(expect.arrayContaining(["flex", "w-full"]));
    expect(classesOf(gonder)).toContain("flex-1");
    expect(classesOf(pas)).toContain("flex-1");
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
