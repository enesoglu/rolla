/**
 * Oyun sayfasının TÜM bağlantı mantığı: başlatma, cevap, bitirme, şikâyet
 * odaklaması. PlayClient hook içerir, düz testte çağrılamaz; bu fabrika
 * hook içermeyen tek parçadır ve PlayClient ile testler AYNI örnekleri
 * kullanır — PlayClient buradaki korumaların hiçbirini atlayamaz.
 *
 * Okuma/yazma dengesi: fabrika bir kez örneklenir, canlı değerleri kendi
 * aynasında tutar (her sarmalanan setter önce aynayı, sonra React state'i
 * yazar); ayna, test düzeneğinde düz değişkenlerle beslenir.
 */
import { ALPHABETS } from "../../lib/alphabet";
import { GAME_DURATION_MS, isExpired } from "../../lib/countdown";
import {
  createFinishFlow,
  type FinishActions,
  type FinishFlow,
  type FinishState,
  type FinishTrigger,
} from "../../lib/finish-flow";
import type { AnswerOutcome } from "../../lib/submit-answer";
import type { FinishResult } from "../../lib/submit-finish";
import { rateLimitedMessage, resolveAnswer, type ResolveActions } from "../../lib/resolve-answer";
import { selectLetter, type RingState } from "../../lib/ring";
import { createSingleFlight, type SingleFlight } from "../../lib/single-flight";
import { primeAudioContext } from "../../lib/sound";
import { DEFAULT_LOCALE, TEXTS, type Locale } from "../../lib/texts";
import {
  clearGameState,
  createGameStarter,
  type GameStarter,
  type PlayPhase,
  type QuestionInfo,
  type StartGameResult,
} from "./game-start";
import { INITIAL_ROW_REPORT_STATE, type RowReportState } from "./report-controls";
import { createReportManager, type ReportManager } from "./report-manager";
import type { ReportRowRefs } from "./results-screen";

const GAME_DURATION_SECONDS = GAME_DURATION_MS / 1000;

/**
 * Bitirme isteği başarısızsa gösterilecek metin: 429'da beklenecek süre,
 * başka başarısızlıkta genel cümle. 401 için bkz. lib/finish-flow.ts başlığı.
 */
export function finishFailureMessage(
  state: FinishState,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return state.retryAfterSeconds !== null
    ? rateLimitedMessage(state.retryAfterSeconds, locale)
    : TEXTS[locale].game.finishFailed;
}

/**
 * Kullanılan oyun süresini saniye cinsinden istemci saatinden hesaplar ve
 * 0..300 sn aralığına sıkıştırır. Sunucu bir süre göndermediği için tek
 * kaynak istemcinin kendi saati.
 */
export function resolveElapsedSeconds(
  startedAt: number | null,
  finishedAt: number,
): number {
  const raw = startedAt !== null ? (finishedAt - startedAt) / 1000 : 0;
  return Math.min(GAME_DURATION_SECONDS, Math.max(0, Math.round(raw)));
}

/**
 * Cevap uçarken oyun değişebilirse (süre biter, "Yeniden oyna" yeni oyun
 * açar, sonuç ekranı gelir) eski oyunun geç gelen sonucu hiçbir şeyi
 * değiştirmesin: `submit` her durumda iletilir — istek çoktan atılmıştır —
 * ama sonucun uygulandığı her callback yalnızca cevabın ait olduğu oyun
 * hâlâ sürüyorsa çağrılır.
 */
export function guardResolveActions(
  actions: ResolveActions,
  isGameLive: () => boolean,
): ResolveActions {
  function onlyIfLive<A extends unknown[]>(apply: (...args: A) => void) {
    return (...args: A) => {
      if (isGameLive()) apply(...args);
    };
  }

  return {
    submit: actions.submit,
    playOutcome: onlyIfLive(actions.playOutcome),
    setRing: onlyIfLive(actions.setRing),
    setSelectedLetter: onlyIfLive(actions.setSelectedLetter),
    setAnswerText: onlyIfLive(actions.setAnswerText),
    setError: onlyIfLive(actions.setError),
    finishGame: onlyIfLive(actions.finishGame),
  };
}

/**
 * Şikâyet satırının odak geçişleri: açılınca ilk seçeneğe, iptal edince
 * "Bildir" düğmesine, gönderilince teşekkür metnine odak gider.
 */
export type ReportFocusPart = "firstOption" | "trigger" | "thanks";

export function reportFocusTargets(
  prev: Record<number, RowReportState>,
  next: Record<number, RowReportState>,
): { questionId: number; part: ReportFocusPart }[] {
  const targets: { questionId: number; part: ReportFocusPart }[] = [];
  for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const questionId = Number(id);
    const before = prev[questionId] ?? INITIAL_ROW_REPORT_STATE;
    const after = next[questionId] ?? INITIAL_ROW_REPORT_STATE;
    if (!before.open && after.open && !after.done) {
      targets.push({ questionId, part: "firstOption" });
    }
    if (before.open && !after.open && !before.done && !after.done) {
      targets.push({ questionId, part: "trigger" });
    }
    if (!before.done && after.done) {
      targets.push({ questionId, part: "thanks" });
    }
  }
  return targets;
}

export type PlayWiringDeps = {
  /**
   * Oyunun dili; verilmezse Türkçe. Halka sırası ve hata metinleri buradan.
   * Yeni oyun isteğine `fetchGame` kendi dilini taşır (PlayClient aynı değeri verir).
   */
  locale?: Locale;
  /** Yeni oyun isteği (bkz. game-start.ts `fetchNewGame`). */
  fetchGame: () => Promise<StartGameResult>;
  /** Cevap/pas isteği (bkz. lib/submit-answer.ts). */
  submitAnswer: ResolveActions["submit"];
  /** Oyunu bitirme isteği (bkz. lib/submit-finish.ts). */
  submitFinish: FinishActions["submit"];
  /** Yalnızca BAŞARILI cevapta ses (bkz. lib/resolve-answer.ts sözleşmesi). */
  playOutcomeSound: (outcome: AnswerOutcome) => void;
  /** İstemci saati; testte sahte saat verilir. */
  now?: () => number;
  /** Sayfa hâlâ mount mu? Geç gelen cevap sayfa gidince yok sayılır. */
  isMounted?: () => boolean;
  /** Oyun başlatmada 401: /giris'e yönlendirme. */
  onUnauthorized: () => void;

  // React state setter'ları. Bağlantı mantığı canlı değerleri okuduğu için
  // her setter sarmalanır: önce aşağıdaki aynalar, sonra React güncellenir.
  setPhase: (phase: PlayPhase) => void;
  setSessionId: (id: number | null) => void;
  setQuestionsByLetter: (map: Map<string, QuestionInfo>) => void;
  setRing: (ring: RingState) => void;
  setSelectedLetter: (letter: string | null) => void;
  setAnswerText: (text: string) => void;
  setErrorMessage: (message: string | null) => void;
  setStartedAt: (ts: number | null) => void;
  setNow: (ts: number) => void;
  setPending: (busy: boolean) => void;
  setFinishResult: (result: FinishResult | null) => void;
  setElapsedSeconds: (seconds: number) => void;
  setFinishState: (state: FinishState) => void;
  setReports: (reports: Record<number, RowReportState>) => void;
  setStarting: (busy: boolean) => void;
};

export type PlayWiring = {
  starter: GameStarter;
  reportManager: ReportManager;
  /** Sonuç satırlarının odak hedefleri (ResultsScreen'a verilir). */
  reportRowRefs: ReportRowRefs;
  /** O anki oyunun cevap kilidi; yeni oyunda taze örnek. */
  readonly answerFlight: SingleFlight;
  /**
   * Son başlatma 429 ile reddedildiyse beklenecek saniye; başka başarısızlıkta
   * ya da başarıda null. Hata ekranı metni bunu okur.
   */
  readonly startRateLimitSeconds: number | null;
  /**
   * Formun cevap işleyicisi; PlayClient AnswerForm'a bunu verir. `shownRing`,
   * ekranda çizili halkadır. Her cevap ve her yeni oyun yeni bir halka nesnesi
   * yazar ve bu fabrika onu ekrandan bir an önce görür: ekran henüz yetişmemişse
   * (aynı harf kalsa da, yeni oyun aynı harfle açılsa da) eski metin yeni soruya
   * gitmesin diye istek atılmaz.
   */
  answerHandler(shownRing: RingState): (answer: string) => Promise<boolean>;
  /**
   * Cevabı işler. Dönen `true`: cevabın ait olduğu oyun hâlâ sürüyor (odak geri
   * verilebilir). `false`: oyun bitti/yeniden başladı — geç gelen cevap hiçbir
   * şeyi değiştirmez, AnswerForm odağı geri VERMEZ.
   */
  resolveCurrent(answer: string, shownRing: RingState): Promise<boolean>;
  finishGame(trigger?: FinishTrigger): Promise<void>;
  handleSelectLetter(letter: string): void;
  /** Sayaç tıkı: saati ilerletir, süre dolduysa otomatik bitirir. */
  handleTick(): Promise<void>;
  /** reports değişince çağrılır: odak geçişlerini uygular. */
  syncReportsFocus(next: Record<number, RowReportState>): void;
};

export function createPlayWiring(deps: PlayWiringDeps): PlayWiring {
  const locale = deps.locale ?? DEFAULT_LOCALE;
  const alphabet = ALPHABETS[locale];
  const now = deps.now ?? Date.now;
  const isMounted = deps.isMounted ?? (() => true);

  // Aynalar: fabrika bir kez örnekendiği için canlı değerler burada durur.
  let sessionId: number | null = null;
  let questionsByLetter = new Map<string, QuestionInfo>();
  let ring: RingState = {};
  let selectedLetter: string | null = null;
  let startedAt: number | null = null;
  let reports: Record<number, RowReportState> = {};

  function setSessionIdW(id: number | null) {
    sessionId = id;
    deps.setSessionId(id);
  }
  function setQuestionsByLetterW(map: Map<string, QuestionInfo>) {
    questionsByLetter = map;
    deps.setQuestionsByLetter(map);
  }
  function setRingW(next: RingState) {
    ring = next;
    deps.setRing(next);
  }
  function setSelectedLetterW(letter: string | null) {
    selectedLetter = letter;
    deps.setSelectedLetter(letter);
  }
  function setStartedAtW(ts: number | null) {
    startedAt = ts;
    deps.setStartedAt(ts);
  }
  function setReportsW(next: Record<number, RowReportState>) {
    reports = next;
    deps.setReports(next);
  }

  /**
   * "Sürüyor" işareti: oturum kimliği sonuç ekranında şikâyet formları için
   * yaşamaya devam ettiği için "cevabın hangi oyuna ait" sorusu ayrı bir
   * jetonla cevaplanır. phase "playing" olunca taze jeton, oyun bitince /
   * yeni oyun açılınca düşer; sayfa gidince `isMounted` devreye girer.
   */
  let gameToken: object | null = null;
  function setPhaseTracked(next: PlayPhase) {
    gameToken = next === "playing" ? {} : null;
    deps.setPhase(next);
  }

  /**
   * Oyunun bitiş anı: oyuncu (veya saat) oyunu bitirdiği anda yakalanır,
   * bitirme isteğinin yanıtı beklendiği için DEĞİL. Elle tekrar denemeler ilk
   * anı korur; başarısız bitirmeden sonra başka bir harf cevaplanınca silinir
   * ki sonraki bitiş kendi anını yakalasın. Bitirme uçarken dönen cevap onu
   * silmez: o istek başarısız olursa tekrar deneme yine ilk anı kullanır.
   */
  let endedAt: number | null = null;
  let finishInFlight = false;

  let finishFlow: FinishFlow = createFinishFlow(deps.setFinishState);

  // Aynı anda tek cevap/pas isteği. `pending` yalnızca arayüzü yansıtır; asıl
  // kilit `flight` içinde ve senkron (bkz. lib/single-flight.ts). Yeni oyunda
  // uçuş taze örneklenir ki uçarken kalan eski cevap yeni oyunu kilitlemesin;
  // eski uçuşun `pending` güncellemesi de yerini yitirdiği için sessiz kalır.
  let answerFlight: SingleFlight | null = null;
  function freshAnswerFlight(): SingleFlight {
    const flight: SingleFlight = createSingleFlight((busy) => {
      if (answerFlight === flight) deps.setPending(busy);
    });
    return flight;
  }
  answerFlight = freshAnswerFlight();

  const reportManager = createReportManager({
    getSessionId: () => sessionId,
    getReports: () => reports,
    updateReports: (updater) => setReportsW(updater(reports)),
  });

  // Şikâyet satırı odak hedefleri: ResultsScreen ref'leri buraya takar,
  // syncReportsFocus değişime göre odaklar.
  type RowNodeRefs = {
    trigger: { current: HTMLButtonElement | null };
    firstOption: { current: HTMLInputElement | null };
    thanks: { current: HTMLParagraphElement | null };
  };
  const reportRowNodes = new Map<number, RowNodeRefs>();
  function rowNodes(questionId: number): RowNodeRefs {
    let nodes = reportRowNodes.get(questionId);
    if (!nodes) {
      nodes = {
        trigger: { current: null },
        firstOption: { current: null },
        thanks: { current: null },
      };
      reportRowNodes.set(questionId, nodes);
    }
    return nodes;
  }
  const reportRowRefs: ReportRowRefs = {
    trigger: (questionId) => rowNodes(questionId).trigger,
    firstOption: (questionId) => rowNodes(questionId).firstOption,
    thanks: (questionId) => rowNodes(questionId).thanks,
  };
  let lastSeenReports: Record<number, RowReportState> = {};
  function syncReportsFocus(next: Record<number, RowReportState>) {
    for (const target of reportFocusTargets(lastSeenReports, next)) {
      rowNodes(target.questionId)[target.part].current?.focus();
    }
    lastSeenReports = next;
  }

  function finishGame(trigger: FinishTrigger = "manual") {
    // Uçan istek kendi anını taşır: arada dönen bir cevap `endedAt`i silse de
    // gösterilen süre değişmez.
    const finishedAt = endedAt ?? now();
    endedAt = finishedAt;
    finishInFlight = true;
    return finishFlow
      .run(trigger, sessionId, {
        submit: deps.submitFinish,
        onFinished: (data) => {
          deps.setElapsedSeconds(resolveElapsedSeconds(startedAt, finishedAt));
          deps.setFinishResult(data);
          setPhaseTracked("finished");
        },
      })
      .finally(() => {
        finishInFlight = false;
      });
  }

  async function resolveCurrent(answer: string, shownRing: RingState) {
    const token = gameToken;
    // Oyun bitti ama form henüz ekrandan kalkmadı: cevap gönderilmez.
    if (token === null) return false;
    const isGameLive = () => isMounted() && gameToken === token;
    if (shownRing !== ring) return isGameLive();

    await resolveAnswer(
      {
        sessionId,
        selectedLetter,
        ring,
        alphabet,
        locale,
        questionIdForLetter: (letter) => questionsByLetter.get(letter)?.questionId,
      },
      guardResolveActions(
        {
          submit: deps.submitAnswer,
          playOutcome: deps.playOutcomeSound,
          // Başarısız bitirmeden sonra oyun sürer: kalan bitiş anı silinir ki
          // sonraki bitiş kendi anını yakalasın.
          setRing: (next) => {
            if (!finishInFlight) endedAt = null;
            setRingW(next);
          },
          setSelectedLetter: setSelectedLetterW,
          setAnswerText: deps.setAnswerText,
          setError: deps.setErrorMessage,
          finishGame: () => void finishGame("manual"),
        },
        isGameLive,
      ),
      answer,
    );
    return isGameLive();
  }

  function handleSelectLetter(letter: string) {
    primeAudioContext();
    if (ring[letter] === undefined) return;
    deps.setErrorMessage(null);
    setRingW(selectLetter(ring, letter));
    setSelectedLetterW(letter);
  }

  function handleTick() {
    const tick = now();
    deps.setNow(tick);
    if (startedAt !== null && isExpired(startedAt, GAME_DURATION_MS, tick)) {
      // Otomatik: başarısız bir denemeden sonra susar, oyuncu elle tekrar dener.
      return finishGame("auto");
    }
    return Promise.resolve();
  }

  // Oyun başlatmada 429: beklenecek saniye hata ekranında gösterilir.
  let startRateLimitSeconds: number | null = null;
  async function fetchGameTracked() {
    const result = await deps.fetchGame();
    startRateLimitSeconds = result.ok ? null : (result.retryAfterSeconds ?? null);
    return result;
  }

  const starter = createGameStarter(
    {
      alphabet,
      isMounted,
      now,
      fetchGame: fetchGameTracked,
      onUnauthorized: deps.onUnauthorized,
      resetForNewGame: () => {
        endedAt = null;
        clearGameState({
          setSessionId: setSessionIdW,
          setQuestionsByLetter: setQuestionsByLetterW,
          setRing: setRingW,
          setSelectedLetter: setSelectedLetterW,
          setAnswerText: deps.setAnswerText,
          setErrorMessage: deps.setErrorMessage,
          setStartedAt: setStartedAtW,
          setFinishResult: deps.setFinishResult,
          setElapsedSeconds: deps.setElapsedSeconds,
          setFinishState: deps.setFinishState,
          resetFinishFlow: () => {
            finishFlow = createFinishFlow(deps.setFinishState);
          },
          resetAnswerFlight: () => {
            answerFlight = freshAnswerFlight();
            deps.setPending(false);
          },
          setReports: setReportsW,
          resetReportManager: () => reportManager.reset(),
        });
      },
      setPhase: setPhaseTracked,
      setSessionId: setSessionIdW,
      setQuestionsByLetter: setQuestionsByLetterW,
      setRing: setRingW,
      setSelectedLetter: setSelectedLetterW,
      setStartedAt: setStartedAtW,
      setNow: deps.setNow,
    },
    deps.setStarting,
  );

  return {
    starter,
    reportManager,
    reportRowRefs,
    get answerFlight() {
      return answerFlight!;
    },
    get startRateLimitSeconds() {
      return startRateLimitSeconds;
    },
    resolveCurrent,
    answerHandler: (shownRing) => (answer) => resolveCurrent(answer, shownRing),
    finishGame,
    handleSelectLetter,
    handleTick,
    syncReportsFocus,
  };
}
