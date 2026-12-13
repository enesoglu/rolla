import type { FormEvent, KeyboardEvent, MouseEvent, RefObject } from "react";

import { ANSWER_MAX_LENGTH } from "../../lib/answer-length";
import type { SingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import { CLUE_ID } from "./letter-ring";
import { TOUCH_TARGET_CLASS } from "./touch-target";

export type AnswerFormProps = {
  clue: string;
  answerText: string;
  onAnswerChange: (value: string) => void;
  /**
   * Cevabı işler. Boş string pas demek — sunucu da boş cevabı pas sayıyor.
   * Dönen değer "cevabın ait olduğu oyun hâlâ sürüyor" demektir: `false`
   * dönerse (sonuçlar geldi, yeni oyun açıldı, sayfa gitti) işlem bitince
   * odak GERİ VERİLMEZ — eski oyunun geç gelen cevabı yeni oyunun kutusunu
   * odaktan çıkarmasın.
   */
  onResolve: (answer: string) => Promise<boolean>;
  inputRef: RefObject<HTMLInputElement | null>;
  /**
   * Tek uçan istek kilidi. Kilit burada, senkron: iki dokunuş yeniden render
   * arasına sığabilir, o yüzden `pending` prop'una güvenilmez.
   */
  flight: SingleFlight;
  /** `flight.busy`nin render'a yansıması; yalnızca arayüz (aria-disabled) için. */
  pending: boolean;
  /** Son isteğin başarısız olduğunu söyleyen kısa mesaj; yoksa null. */
  error: string | null;
  /** Etiket ve düğme metinlerinin dili; verilmezse Türkçe. */
  locale?: Locale;
};

/**
 * Cevap kutusu ve onun tüm giriş yolları (Enter, Tab, Pas, Gönder). Kasıtlı
 * olarak hook içermiyor: düz bir fonksiyon gibi çağrılıp dönen element ağacı
 * gezilebiliyor, böylece testte jsdom kurmadan handler'lar doğrudan tetiklenir.
 */
export function AnswerForm({
  answerText,
  onAnswerChange,
  onResolve,
  inputRef,
  flight,
  pending,
  error,
  locale = DEFAULT_LOCALE,
}: AnswerFormProps) {
  const t = TEXTS[locale].game;
  /**
   * Telefonda input odağı giderse klavye kapanır, sayfa zıplar ve kullanıcı
   * her soruda kutuya yeniden dokunmak zorunda kalır. Odak iki kez input'a
   * verilir: işlemden ÖNCE, jestin senkron çağrı yığınında (iOS klavyeyi
   * ancak jestin içindeki focus() ile geri açar) ve işlemden SONRA — ama
   * yalnızca cevabın ait olduğu oyun hâlâ sürüyorsa. Odak zaten input'taysa
   * ikisi de no-op.
   *
   * İstek uçarken gelen her giriş (Gönder, Pas, Enter, Tab) `flight` tarafından
   * yok sayılır: ikinci istek hiç başlamaz. Kilit başarıyla da hatayla da
   * bırakılır. Yok sayılan dokunuşta da odak verilir (ilk satır) — klavye
   * kapanmasın — ama sonuçlanacak bir iş olmadığı için ikinci odak koşullu.
   */
  async function resolveKeepingFocus(answer: string) {
    inputRef.current?.focus();
    let roundStillLive = true;
    await flight.run(async () => {
      try {
        roundStillLive = await onResolve(answer);
      } finally {
        // `onResolve` fırlarsa oyun sürüyordur: klavye açık kalsın.
        if (roundStillLive) inputRef.current?.focus();
      }
    });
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
    <form onSubmit={handleSubmit} className="loop-width flex w-full flex-col items-center gap-sm">
      <input
        ref={inputRef}
        value={answerText}
        onChange={(e) => onAnswerChange(e.target.value)}
        onKeyDown={handleKeyDown}
        // Sunucunun kabul edeceği en uzun cevap: kutu daha uzununu
        // yazdırmaz, oyuncu reddedilecek bir cevabı hiç gönderemez.
        maxLength={ANSWER_MAX_LENGTH}
        aria-label={t.answerLabel}
        aria-describedby={CLUE_ID}
        className={`w-full rounded-plate border border-border bg-surface px-md py-sm text-base text-foreground ${TOUCH_TARGET_CLASS}`}
        autoComplete="off"
      />
      {/*
        Butonlar cevap kutusunun ALTINDA, tam genişlikte: önce sarı "Pas",
        sonra daha geniş kobalt "Gönder". Sabit piksel genişliği yok, bu yüzden
        form genişliğinin dışına taşıp yatay kaydırma çıkaramazlar.

        İstek uçarken butonlar aria-disabled: kilidi `flight` sağlıyor, bu sadece
        görünüm. Gerçek `disabled` KULLANILMIYOR — devre dışı buton fare olaylarını
        yutar, böylece çift dokunuşun ikinci dokunuşunda onMouseDown korumamız
        çalışmaz ve input odağı (telefonda klavye) kaybolabilir. Cevap kutusu da
        bilerek açık bırakılıyor: input devre dışı kalırsa klavye kapanır.
      */}
      <div className="flex w-full gap-sm">
        <button
          type="button"
          onClick={pass}
          onMouseDown={keepInputFocus}
          aria-disabled={pending}
          className={`flex-1 rounded-plate border border-ink bg-yellow px-md py-sm font-semibold text-ink aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.pass}
        </button>
        {/* Gönder bir submit butonu: Enter'la aynı form onSubmit'inden geçer. */}
        <button
          type="submit"
          onMouseDown={keepInputFocus}
          aria-disabled={pending}
          className={`flex-[2] rounded-plate border border-ink bg-cobalt px-md py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
        >
          {t.submit}
        </button>
      </div>
      {/* Başarısız istekte harf ilerlemez; oyuncu neden ilerlemediğini görsün, aynı soruyu tekrar denesin. */}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </form>
  );
}
