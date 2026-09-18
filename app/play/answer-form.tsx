import type { FormEvent, KeyboardEvent, MouseEvent, RefObject } from "react";

import { primeAudioContext } from "../../lib/sound";
import { TOUCH_TARGET_CLASS } from "./touch-target";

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
  /**
   * Telefonda input odağı giderse klavye kapanır, sayfa zıplar ve kullanıcı
   * her soruda kutuya yeniden dokunmak zorunda kalır. Odak iki kez input'a
   * verilir: işlemden ÖNCE, jestin senkron çağrı yığınında (iOS klavyeyi
   * ancak jestin içindeki focus() ile geri açar) ve işlemden SONRA (hata
   * fırlatsa bile). Odak zaten input'taysa ikisi de no-op.
   */
  async function resolveKeepingFocus(answer: string) {
    inputRef.current?.focus();
    try {
      await onResolve(answer);
    } finally {
      inputRef.current?.focus();
    }
  }

  function handleSubmit(e: FormEvent) {
    // Gönder ve Enter'ın ortak yolu. Butonlar yeni jest giriş noktaları:
    // kullanıcı hiç tuşa basmadan doğrudan dokunmuş olabilir, ses bağlamı bu
    // noktaya kadar hiç ısınmamış olabilir — bu yüzden her şeyden önce.
    primeAudioContext();
    e.preventDefault();
    return resolveKeepingFocus(answerText);
  }

  /**
   * Pas'ın TEK yolu: Pas butonu da Tab kısayolu da buradan geçer, ayrı bir
   * pas mantığı yok. Yazılı metin görmezden gelinir, boş cevap gönderilir.
   */
  function pass() {
    primeAudioContext();
    return resolveKeepingFocus("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      // Tarayıcının varsayılan Tab davranışı odağı bir sonraki elemana taşır;
      // burada Tab'ı pas geçme kısayolu olarak kullanıyoruz, odak kutuda kalır.
      e.preventDefault();
      return pass();
    }

    // Safari/iOS, AudioContext.resume()'un gerçek jest handler'ının senkron
    // çağrı yığınında olmasını istiyor — burada, herhangi bir await'ten önce.
    primeAudioContext();
  }

  /**
   * Butona basış (mouse ve dokunmanın emüle ettiği mousedown) odağı butona
   * taşır ve input'u blur eder. Varsayılanı engellemek odağı input'ta tutar;
   * click yine de normal ateşlenir.
   */
  function keepInputFocus(e: MouseEvent) {
    e.preventDefault();
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full max-w-field flex-col items-center gap-sm">
      <p className="text-center">{clue}</p>
      <input
        ref={inputRef}
        value={answerText}
        onChange={(e) => onAnswerChange(e.target.value)}
        onKeyDown={handleKeyDown}
        className={`w-full rounded-md border border-border p-sm ${TOUCH_TARGET_CLASS}`}
        autoComplete="off"
      />
      {/*
        Dar ekranda (~400px) butonlar cevap kutusunun ALTINDA, tam genişlikte
        ve eşit paylaşımlı: sabit piksel genişliği yok, bu yüzden form
        genişliğinin dışına taşıp yatay kaydırma çıkaramazlar.
      */}
      <div className="flex w-full gap-sm">
        {/* Gönder bir submit butonu: Enter'la aynı form onSubmit'inden geçer. */}
        <button
          type="submit"
          onMouseDown={keepInputFocus}
          className={`flex-1 rounded-md bg-accent px-md py-sm text-accent-foreground ${TOUCH_TARGET_CLASS}`}
        >
          Gönder
        </button>
        <button
          type="button"
          onClick={pass}
          onMouseDown={keepInputFocus}
          className={`flex-1 rounded-md border border-border bg-surface px-md py-sm ${TOUCH_TARGET_CLASS}`}
        >
          Pas
        </button>
      </div>
    </form>
  );
}
