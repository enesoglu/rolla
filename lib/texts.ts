/**
 * Oyunun, sonuç ekranının ve şikâyet formunun TÜM metinleri, iki dil için tek
 * tipli nesnede. `TEXTS: Record<Locale, Texts>` olduğu için İngilizce bir metin
 * eksikse derleme durur. i18n kütüphanesi yok: ekranlar `TEXTS[locale]` okur.
 *
 * Büyük harf yerele bağlıdır: Türkçe "i" → "İ", İngilizce "i" → "I". Her yerde
 * `upperCase(...)` kullanılır; yerelsiz `toUpperCase()` yasak
 * (bkz. tests/turkish-locale.test.ts).
 */
import { ALPHABETS } from "./alphabet";

/** Oyun dili; anahtarlar db/schema.ts'teki locale enum'uyla aynıdır. */
export type Locale = keyof typeof ALPHABETS;

export const DEFAULT_LOCALE: Locale = "tr";

/** `?dil=` değeri: yalnızca "en" İngilizce; başka her değer (yok, dizi, bozuk) Türkçe. */
export function parseLocale(raw: unknown): Locale {
  return raw === "en" ? "en" : DEFAULT_LOCALE;
}

/** Büyük harf için BCP 47 etiketi (`toLocaleUpperCase`). */
const UPPER_CASE_TAGS: Record<Locale, string> = { tr: "tr-TR", en: "en-US" };

export function upperCase(text: string, locale: Locale = DEFAULT_LOCALE): string {
  return text.toLocaleUpperCase(UPPER_CASE_TAGS[locale]);
}

/** Sunucuya giden şikâyet türleri her iki dilde aynıdır; yalnız etiketler değişir. */
type ReportTypeKey = "alt_answer_valid" | "wrong_answer" | "bad_clue" | "inappropriate";
type PlateStateKey = "idle" | "current" | "correct" | "wrong" | "passed" | "not-in-game";
type OutcomeKey = "correct" | "wrong" | "passed" | "unanswered";

export type Texts = {
  /** HTML `lang` değeri. */
  lang: string;
  home: {
    /** Ana sayfada o dilde oynama düğmesi. */
    play: string;
  };
  game: {
    ringLabel: string;
    noLettersLeft: string;
    muteOn: string;
    muteOff: string;
    scoreCorrect: (n: number) => string;
    scoreWrong: (n: number) => string;
    scorePass: (n: number) => string;
    plateStates: Record<PlateStateKey, string>;
    answerLabel: string;
    pass: string;
    submit: string;
    answerFailed: string;
    finishFailed: string;
    retry: string;
    rateLimited: (seconds: number) => string;
  };
  start: {
    loading: string;
    errorTitle: string;
    errorBody: string;
    retry: string;
    home: string;
  };
  results: {
    headline: (correct: number) => string;
    summary: (wrong: number, pass: number, duration: string) => string;
    playAgain: string;
    home: string;
    outcomeWords: Record<OutcomeKey, string>;
    youWrote: (answer: string) => string;
    passedNote: string;
    unansweredNote: string;
    report: string;
    reportLabel: (letter: string) => string;
    /** Guests cannot report: the link that takes them to sign-in. */
    signInToReport: string;
  };
  report: {
    labels: Record<ReportTypeKey, string>;
    notePlaceholders: Record<ReportTypeKey, string>;
    done: string;
    failed: string;
    send: string;
    cancel: string;
  };
};

const tr: Texts = {
  lang: "tr",
  home: { play: "Türkçe oyna" },
  game: {
    ringLabel: "Harf halkası",
    noLettersLeft: "Sıradaki harf yok.",
    muteOn: "Sesi kapat",
    muteOff: "Sesi aç",
    scoreCorrect: (n) => `${n} doğru`,
    scoreWrong: (n) => `${n} yanlış`,
    scorePass: (n) => `${n} pas`,
    plateStates: {
      idle: "bekliyor",
      current: "şu anki harf",
      correct: "doğru",
      wrong: "yanlış",
      passed: "pas geçildi",
      "not-in-game": "oyunda değil",
    },
    answerLabel: "Cevabın",
    pass: "Pas",
    submit: "Gönder",
    answerFailed: "Cevap gönderilemedi. Tekrar dene.",
    finishFailed: "Oyun bitirilemedi.",
    retry: "Tekrar dene",
    rateLimited: (seconds) => `Çok hızlı gittin. ${seconds} saniye sonra tekrar dene.`,
  },
  start: {
    loading: "Harfler diziliyor",
    errorTitle: "Oyun başlamadı",
    errorBody: "Bağlantını kontrol edip yeniden dene.",
    retry: "Yeniden dene",
    home: "Ana sayfa",
  },
  results: {
    headline: (correct) => `${correct} doğru`,
    summary: (wrong, pass, duration) => `${wrong} yanlış, ${pass} pas. Süre ${duration}.`,
    playAgain: "Yeniden oyna",
    home: "Ana sayfa",
    outcomeWords: {
      correct: "doğru",
      wrong: "yanlış",
      passed: "pas geçildi",
      unanswered: "cevapsız",
    },
    youWrote: (answer) => `Sen: ${answer}`,
    passedNote: "Pas geçtin",
    unansweredNote: "Cevapsız",
    report: "Bildir",
    reportLabel: (letter) => `Bildir: ${letter}`,
    signInToReport: "Bildirmek için giriş yap",
  },
  report: {
    labels: {
      alt_answer_valid: "Yazdığım da doğruydu",
      wrong_answer: "Kabul edilen cevap yanlış",
      bad_clue: "Soru bozuk veya anlaşılmıyor",
      inappropriate: "Uygunsuz içerik",
    },
    // Her tür için not isteğe bağlıdır. "Yazdığım da doğruydu" notu cevabın
    // kendisini değil NEDEN sayılması gerektiğini sorar: cevap zaten kayıtlı
    // (`user_typed_answer`).
    notePlaceholders: {
      alt_answer_valid: "Neden doğru olmalıydı? (isteğe bağlı, cevabın kayıtlı)",
      wrong_answer: "Kabul edilen cevap neden yanlış? (isteğe bağlı)",
      bad_clue: "Kısaca ne sorunlu? (isteğe bağlı)",
      inappropriate: "Kısaca ne sorunlu? (isteğe bağlı)",
    },
    done: "Bildirildi, teşekkürler.",
    failed: "Gönderilemedi, tekrar dener misin?",
    send: "Gönder",
    cancel: "Vazgeç",
  },
};

const en: Texts = {
  lang: "en",
  home: { play: "Play in English" },
  game: {
    ringLabel: "Letter ring",
    noLettersLeft: "No letters left.",
    muteOn: "Mute",
    muteOff: "Unmute",
    scoreCorrect: (n) => `${n} correct`,
    scoreWrong: (n) => `${n} wrong`,
    scorePass: (n) => `${n} pass`,
    plateStates: {
      idle: "waiting",
      current: "current letter",
      correct: "correct",
      wrong: "wrong",
      passed: "passed",
      "not-in-game": "not in this game",
    },
    answerLabel: "Your answer",
    pass: "Pass",
    submit: "Submit",
    answerFailed: "Could not send your answer. Try again.",
    finishFailed: "Could not finish the game.",
    retry: "Try again",
    rateLimited: (seconds) =>
      `You are going too fast. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
  },
  start: {
    loading: "Setting up the letters",
    errorTitle: "The game did not start",
    errorBody: "Check your connection and try again.",
    retry: "Try again",
    home: "Home",
  },
  results: {
    headline: (correct) => `${correct} correct`,
    summary: (wrong, pass, duration) => `${wrong} wrong, ${pass} passed. Time ${duration}.`,
    playAgain: "Play again",
    home: "Home",
    outcomeWords: {
      correct: "correct",
      wrong: "wrong",
      passed: "passed",
      unanswered: "unanswered",
    },
    youWrote: (answer) => `You: ${answer}`,
    passedNote: "You passed",
    unansweredNote: "Unanswered",
    report: "Report",
    reportLabel: (letter) => `Report: ${letter}`,
    signInToReport: "Sign in to report a clue",
  },
  report: {
    labels: {
      alt_answer_valid: "My answer was correct too",
      wrong_answer: "The accepted answer is wrong",
      bad_clue: "The clue is broken or unclear",
      inappropriate: "Inappropriate content",
    },
    notePlaceholders: {
      alt_answer_valid: "Why should it count? (optional, your answer is saved)",
      wrong_answer: "Why is the accepted answer wrong? (optional)",
      bad_clue: "What is wrong, briefly? (optional)",
      inappropriate: "What is wrong, briefly? (optional)",
    },
    done: "Reported, thank you.",
    failed: "Could not send, try again?",
    send: "Submit",
    cancel: "Cancel",
  },
};

export const TEXTS: Record<Locale, Texts> = { tr, en };
