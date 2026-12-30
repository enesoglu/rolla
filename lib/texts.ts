/**
 * All UI copy for the home, login, maintenance, game, results screen, and report
 * form, typed across both locales. `TEXTS: Record<Locale, Texts>` ensures the
 * build fails if any English string is missing.
 *
 * Uppercasing is locale-dependent: Turkish "i" -> "İ", English "i" -> "I".
 * Always use `upperCase(...)`; bare `toUpperCase()` is forbidden
 * (see tests/turkish-locale.test.ts).
 */
import { ALPHABETS } from "./alphabet";

/** Game locale; keys match the `locale` enum in db/schema.ts. */
export type Locale = keyof typeof ALPHABETS;

export const DEFAULT_LOCALE: Locale = "tr";

/** `?lang=` value: only `"en"` selects English; everything else defaults to Turkish. */
export function parseLocale(raw: unknown): Locale {
  return raw === "en" ? "en" : DEFAULT_LOCALE;
}

/** Internal routes that preserve `?lang=en` across navigation and redirects. */
export type LocalizedRoute = "/" | "/play" | "/login";

/**
 * Appends `?lang=en` for English sessions and leaves Turkish (default) bare.
 * Only accepts fixed internal routes and `Locale` values; never accepts free
 * redirect targets from user input.
 */
export function localePath(route: LocalizedRoute, locale: Locale = DEFAULT_LOCALE): string {
  return locale === "en" ? `${route}?lang=en` : route;
}

/** BCP 47 tag for `toLocaleUpperCase`. */
const UPPER_CASE_TAGS: Record<Locale, string> = { tr: "tr-TR", en: "en-US" };

export function upperCase(text: string, locale: Locale = DEFAULT_LOCALE): string {
  return text.toLocaleUpperCase(UPPER_CASE_TAGS[locale]);
}

/** Report types sent to the server are identical across locales; only labels differ. */
type ReportTypeKey = "alt_answer_valid" | "wrong_answer" | "bad_clue" | "inappropriate";
type PlateStateKey = "idle" | "current" | "correct" | "wrong" | "passed" | "not-in-game";
type OutcomeKey = "correct" | "wrong" | "passed" | "unanswered";

export type Texts = {
  /** HTML `lang` attribute value. */
  lang: string;
  header: {
    homeLabel: string;
    toggleTheme: string;
  };
  home: {
    headlineTop: string;
    headlineBottom: string;
    body: string;
    signInBody: string;
    /** Play button label when both languages are offered. */
    play: string;
    /** Single play button label when only one language is shown. */
    playSingle: string;
    signIn: string;
    signInGoogle: string;
    reviewClues: string;
    moderation: string;
    signOut: string;
    privacy: string;
  };
  login: {
    heading: string;
    body: string;
    action: string;
    playWithoutSignIn: string;
    refusedHeading: string;
    refusedBody: string;
    refusedAction: string;
    devSignIn: string;
    privacy: string;
  };
  maintenance: {
    heading: string;
    body: string;
    retry: string;
    privacy: string;
  };
  game: {
    ringLabel: string;
    noLettersLeft: string;
    muteOn: string;
    muteOff: string;
    timeLeft: string;
    lastSeconds: string;
    letterHeading: (letter: string) => string;
    progressDesktop: (current: number, total: number) => string;
    progressCompact: (current: number, total: number) => string;
    keyboardHint: string;
    finishGame: string;
    finishConfirmTitle: string;
    finishConfirmBody: (unseen: number) => string;
    finishConfirmStay: string;
    finishConfirmEnd: string;
    feedbackCorrect: (nextLetter: string | null) => string;
    feedbackWrong: string;
    feedbackWrongCompact: string;
    scoreLabelCorrect: string;
    scoreLabelWrong: string;
    scoreLabelPass: string;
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
    readyTitle: string;
    /** Rules on the get-ready screen, in the order of its plates. */
    readyRules: { type: string; pass: string; order: string; time: string };
    begin: string;
    loading: string;
    loadingNote: string;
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
    filterGroupLabel: string;
    filterWrongAndPassed: string;
    filterCorrect: string;
    filterAll: string;
    filterEmpty: string;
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
    heading: string;
    noteLabel: string;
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
  header: {
    homeLabel: "rolla ana sayfa",
    toggleTheme: "Temayı değiştir",
  },
  home: {
    headlineTop: "26 harf,",
    headlineBottom: "5 dakika",
    body: "Her harf için bir tanım. Bildiğini yaz, bilmediğini pas geç, süre bitmeden geri dön.",
    signInBody: "Oynamak için Google hesabınla giriş yap.",
    play: "Türkçe oyna",
    playSingle: "Oyna",
    signIn: "Giriş yap",
    signInGoogle: "Google ile giriş yap",
    reviewClues: "Soruları kontrol et",
    moderation: "Moderasyon",
    signOut: "Çıkış yap",
    privacy: "Gizlilik politikası",
  },
  login: {
    heading: "Giriş yap",
    body: "Google hesabınla giriş yapınca yanlış bulduğun soruları bildirebilirsin.",
    action: "Google ile giriş yap",
    playWithoutSignIn: "Girişsiz oyna",
    refusedHeading: "Giriş yapılamadı",
    refusedBody: "Bu hesapla giriş yapılamadı. Başka bir Google hesabıyla yeniden dene.",
    refusedAction: "Başka hesapla giriş yap",
    devSignIn: "Yerel geliştirici girişi (yalnızca localhost)",
    privacy: "Gizlilik politikası",
  },
  maintenance: {
    heading: "Kısa bir aradayız",
    body: "rolla şu an bakımda. Biraz sonra tekrar dene.",
    retry: "Yeniden dene",
    privacy: "Gizlilik politikası",
  },
  game: {
    ringLabel: "Harf halkası",
    noLettersLeft: "Sıradaki harf yok.",
    muteOn: "Sesi kapat",
    muteOff: "Sesi aç",
    timeLeft: "Kalan süre",
    lastSeconds: "Son saniyeler",
    letterHeading: (letter) => `${letter} harfi`,
    progressDesktop: (current, total) => `${current}. harf, ${total} harften`,
    progressCompact: (current, total) => `${current} / ${total}`,
    keyboardHint: "Enter gönderir, Tab pas geçer",
    finishGame: "Oyunu bitir",
    finishConfirmTitle: "Oyunu bitirelim mi?",
    finishConfirmBody: (unseen) =>
      unseen > 0
        ? `${unseen} harfe daha bakmadın. Bitirirsen boş kalan harfler cevapsız sayılır.`
        : "Bitirirsen boş kalan harfler cevapsız sayılır.",
    finishConfirmStay: "Oynamaya dön",
    finishConfirmEnd: "Bitir",
    feedbackCorrect: (nextLetter) =>
      nextLetter ? `Doğru. Sıradaki harf ${nextLetter}.` : "Doğru.",
    feedbackWrong: "Yanlış. Doğrusunu oyunun sonunda görürsün.",
    feedbackWrongCompact: "Yanlış. Doğrusu oyunun sonunda.",
    scoreLabelCorrect: "doğru",
    scoreLabelWrong: "yanlış",
    scoreLabelPass: "pas",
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
    readyTitle: "Hazır mısın?",
    readyRules: {
      type: "Her harf için bir tanım görürsün. Cevabını yaz ve gönder.",
      pass: "Bilmediğini pas geç. Son harften sonra pas geçtiklerin sırayla geri gelir.",
      order: "Harfler sırayla gelir. Gönderdiğin cevabı değiştiremezsin.",
      time: "5 dakikan var. Sayfadan çıksan da süre işler.",
    },
    begin: "Başlat",
    loading: "Harfler diziliyor",
    loadingNote: "Süre, oyun sunucuda oluşturulunca başlar.",
    errorTitle: "Oyun başlamadı",
    errorBody: "Bağlantını kontrol edip yeniden dene. Süren bir oyunun yoksa hiçbir şey kaybolmaz.",
    retry: "Yeniden dene",
    home: "Ana sayfa",
  },
  results: {
    headline: (correct) => `${correct} doğru`,
    summary: (wrong, pass, duration) => `${wrong} yanlış, ${pass} pas. Süre ${duration}.`,
    playAgain: "Yeniden oyna",
    home: "Ana sayfa",
    filterGroupLabel: "Sonuçları filtrele",
    filterWrongAndPassed: "Yanlış ve pas",
    filterCorrect: "Doğru",
    filterAll: "Hepsi",
    filterEmpty: "Bu filtrede soru yok.",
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
    heading: "Bu soruda ne yanlış?",
    noteLabel: "Kısaca açıkla (isteğe bağlı)",
    labels: {
      alt_answer_valid: "Yazdığım da doğruydu",
      wrong_answer: "Kabul edilen cevap yanlış",
      bad_clue: "Tanım bozuk ya da anlaşılmıyor",
      inappropriate: "Uygunsuz içerik",
    },
    // Note is optional for every type. For "alt_answer_valid", the player's
    // answer is already recorded (`user_typed_answer`).
    notePlaceholders: {
      alt_answer_valid: "Neden doğru olmalıydı? (isteğe bağlı, cevabın kayıtlı)",
      wrong_answer: "Kabul edilen cevap neden yanlış? (isteğe bağlı)",
      bad_clue: "Kısaca ne sorunlu? (isteğe bağlı)",
      inappropriate: "Kısaca ne sorunlu? (isteğe bağlı)",
    },
    done: "Bildirildi, teşekkürler.",
    failed: "Gönderilemedi, tekrar dener misin?",
    send: "Bildir",
    cancel: "Vazgeç",
  },
};

const en: Texts = {
  lang: "en",
  header: {
    homeLabel: "rolla home",
    toggleTheme: "Switch theme",
  },
  home: {
    headlineTop: "25 letters,",
    headlineBottom: "5 minutes",
    body: "One clue per letter. Type what you know, pass what you don't, come back before time runs out.",
    signInBody: "Sign in with your Google account to play.",
    play: "Play in English",
    playSingle: "Play",
    signIn: "Sign in",
    signInGoogle: "Sign in with Google",
    reviewClues: "Review clues",
    moderation: "Moderation",
    signOut: "Sign out",
    privacy: "Privacy policy",
  },
  login: {
    heading: "Sign in",
    body: "With your Google account you can report clues you think are wrong.",
    action: "Sign in with Google",
    playWithoutSignIn: "Play as guest",
    refusedHeading: "Could not sign in",
    refusedBody: "Could not sign in with this account. Try again with another Google account.",
    refusedAction: "Sign in with another account",
    devSignIn: "Local developer sign-in (localhost only)",
    privacy: "Privacy policy",
  },
  maintenance: {
    heading: "Back in a moment",
    body: "rolla is under maintenance right now. Try again shortly.",
    retry: "Try again",
    privacy: "Privacy policy",
  },
  game: {
    ringLabel: "Letter ring",
    noLettersLeft: "No letters left.",
    muteOn: "Mute",
    muteOff: "Unmute",
    timeLeft: "Time left",
    lastSeconds: "Last seconds",
    letterHeading: (letter) => `Letter ${letter}`,
    progressDesktop: (current, total) => `Letter ${current} of ${total}`,
    progressCompact: (current, total) => `${current} / ${total}`,
    keyboardHint: "Enter submits, Tab passes",
    finishGame: "Finish game",
    finishConfirmTitle: "Finish the game?",
    finishConfirmBody: (unseen) =>
      unseen > 0
        ? `You haven't looked at ${unseen} ${unseen === 1 ? "letter" : "letters"} yet. If you finish now, the empty ones count as unanswered.`
        : "If you finish now, the empty letters count as unanswered.",
    finishConfirmStay: "Keep playing",
    finishConfirmEnd: "Finish",
    feedbackCorrect: (nextLetter) =>
      nextLetter ? `Correct. Next letter ${nextLetter}.` : "Correct.",
    feedbackWrong: "Wrong. You'll see the answer at the end.",
    feedbackWrongCompact: "Wrong. Answer at the end.",
    scoreLabelCorrect: "correct",
    scoreLabelWrong: "wrong",
    scoreLabelPass: "pass",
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
    readyTitle: "Ready?",
    readyRules: {
      type: "You get one clue per letter. Type your answer and submit it.",
      pass: "Pass what you don't know. After the last letter, the ones you passed come back in order.",
      order: "Letters come in order. You can't change an answer you sent.",
      time: "You have 5 minutes. The clock keeps running if you leave the page.",
    },
    begin: "Start",
    loading: "Setting up the letters",
    loadingNote: "The timer starts when the server creates the game.",
    errorTitle: "The game did not start",
    errorBody: "Check your connection and try again. Nothing is lost if no game is running.",
    retry: "Try again",
    home: "Home",
  },
  results: {
    headline: (correct) => `${correct} correct`,
    summary: (wrong, pass, duration) => `${wrong} wrong, ${pass} passed. Time ${duration}.`,
    playAgain: "Play again",
    home: "Home",
    filterGroupLabel: "Filter results",
    filterWrongAndPassed: "Wrong and passed",
    filterCorrect: "Correct",
    filterAll: "All",
    filterEmpty: "No clues in this filter.",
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
    heading: "What is wrong with this clue?",
    noteLabel: "Explain briefly (optional)",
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
    send: "Report",
    cancel: "Cancel",
  },
};

export const TEXTS: Record<Locale, Texts> = { tr, en };
