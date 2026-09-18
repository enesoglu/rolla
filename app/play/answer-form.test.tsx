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

function setup(answerText = "kedi") {
  // Sıra önemli olan çağrıların ortak kaydı: prime, preventDefault, resolve.
  const calls: string[] = [];
  vi.mocked(primeAudioContext).mockReset();
  vi.mocked(primeAudioContext).mockImplementation(() => {
    calls.push("prime");
  });

  const onResolve = vi.fn(async (answer: string) => {
    calls.push(`resolve:${answer}`);
  });
  const inputRef = { current: { focus: vi.fn() } as unknown as HTMLInputElement };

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
