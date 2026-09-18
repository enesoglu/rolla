import { describe, expect, it, vi } from "vitest";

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
  const onResolve = vi.fn(async (_answer: string) => {});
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
    onResolve,
    form: findOne(tree, byTag("form")),
    input: findOne(tree, byTag("input")),
    gonder: findOne(tree, buttonLabelled("Gönder")),
    pas: findOne(tree, buttonLabelled("Pas")),
  };
}

const fakeEvent = (key?: string) => ({ key, preventDefault: vi.fn() });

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
