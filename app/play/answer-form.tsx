import type { FormEvent, KeyboardEvent, RefObject } from "react";

import { primeAudioContext } from "../../lib/sound";

type AnswerFormProps = {
  clue: string;
  answerText: string;
  onAnswerChange: (value: string) => void;
  /** Cevabı işler. Boş string pas demek — sunucu da boş cevabı pas sayıyor. */
  onResolve: (answer: string) => Promise<void>;
  inputRef: RefObject<HTMLInputElement | null>;
};

/**
 * Cevap kutusu ve onun tüm giriş yolları (Enter, Tab, Gönder, Pas). Kasıtlı
 * olarak hook içermiyor: düz bir fonksiyon gibi çağrılıp dönen element ağacı
 * gezilebiliyor, böylece testte jsdom kurmadan handler'lar doğrudan tetiklenir.
 */
export function AnswerForm({
  clue,
  answerText,
  onAnswerChange,
  onResolve,
  inputRef,
}: AnswerFormProps) {
  function handleSubmit(e: FormEvent) {
    // Gönder ve Enter'ın ortak yolu. Butonlar yeni jest giriş noktaları:
    // kullanıcı hiç tuşa basmadan doğrudan dokunmuş olabilir, ses bağlamı bu
    // noktaya kadar hiç ısınmamış olabilir — bu yüzden her şeyden önce.
    primeAudioContext();
    e.preventDefault();
    void onResolve(answerText);
  }

  /**
   * Pas'ın TEK yolu: Pas butonu da Tab kısayolu da buradan geçer, ayrı bir
   * pas mantığı yok. Yazılı metin görmezden gelinir, boş cevap gönderilir.
   */
  function pass() {
    primeAudioContext();
    return onResolve("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      // Tarayıcının varsayılan Tab davranışı odağı bir sonraki elemana taşır;
      // burada Tab'ı pas geçme kısayolu olarak kullanıyoruz, odak kutuda kalır.
      e.preventDefault();
      void pass();
      return;
    }

    // Safari/iOS, AudioContext.resume()'un gerçek jest handler'ının senkron
    // çağrı yığınında olmasını istiyor — burada, herhangi bir await'ten önce.
    primeAudioContext();
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full max-w-field flex-col items-center gap-sm">
      <p className="text-center">{clue}</p>
      <input
        ref={inputRef}
        value={answerText}
        onChange={(e) => onAnswerChange(e.target.value)}
        onKeyDown={handleKeyDown}
        className="w-full rounded-md border border-border p-sm"
        autoComplete="off"
      />
      <div className="flex gap-sm">
        {/* Gönder bir submit butonu: Enter'la aynı form onSubmit'inden geçer. */}
        <button type="submit" className="rounded-md bg-accent px-md py-sm text-accent-foreground">
          Gönder
        </button>
        <button
          type="button"
          onClick={() => void pass()}
          className="rounded-md border border-border bg-surface px-md py-sm"
        >
          Pas
        </button>
      </div>
    </form>
  );
}
