/**
 * İngilizce oyun: metinler, büyük harf, alfabe ve `lang`. Hook yok; ekranlar
 * düz fonksiyon gibi çağrılıp element ağacı gezilir (bkz. tests/support).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ENGLISH_ALPHABET, TURKISH_ALPHABET } from "../../lib/alphabet";
import { createRing, selectLetter, type RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import { createSingleFlight } from "../../lib/single-flight";
import { TEXTS, upperCase } from "../../lib/texts";
import { byTag, findAll, findOne, textOf, type TreeElement } from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";
import { fetchGameFor, fetchNewGame, type QuestionInfo } from "./game-start";
import { GameScreen } from "./game-screen";
import { LetterRing } from "./letter-ring";
import { MuteToggle } from "./mute-toggle";
import { Plate, StaticPlate } from "./plate";
import { createPlayWiring, finishFailureMessage, type PlayWiringDeps } from "./play-wiring";
import { createReportManager } from "./report-manager";
import { ReportForm, reportOptions, type RowReportState } from "./report-controls";
import { ResultsScreen } from "./results-screen";
import { ScoreLine } from "./score-line";
import { LoadingScreen, PlayLiveRegion, StartErrorScreen } from "./start-screens";

const ALL_EN = createRing([...ENGLISH_ALPHABET]);

function gameScreen(locale: "tr" | "en", ring: RingState = ALL_EN) {
  return GameScreen({
    locale,
    minutes: "05",
    seconds: "00",
    muted: false,
    onToggleMuted: vi.fn(),
    ring,
    onSelectLetter: vi.fn(),
    answerForm: {
      clue: "A clue",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
    },
    finishFailure: { message: "x", busy: false, onRetry: vi.fn() },
  });
}

const buttons = (tree: Parameters<typeof findAll>[0]) =>
  findAll(tree, byTag("button"), { expand: true });
const labelsOf = (els: TreeElement[]) => els.map((el) => String(el.props["aria-label"] ?? ""));

describe("büyük harf yerele uyar", () => {
  it("plaka: İngilizce 'i' → 'I', Türkçe 'i' → 'İ'", () => {
    const en = Plate({ letter: "i", state: "idle", onSelect: vi.fn(), locale: "en" });
    const tr = Plate({ letter: "i", state: "idle", onSelect: vi.fn() });
    expect(en.props["aria-label"]).toBe("I, waiting");
    expect(textOf(en)).toBe("I");
    expect(tr.props["aria-label"]).toBe("İ, bekliyor");
    expect(textOf(tr)).toBe("İ");
  });

  it("sonuç plakası ve ekran okuyucu etiketi", () => {
    const en = StaticPlate({ letter: "i", state: "correct", srOutcome: "correct", locale: "en" });
    const tr = StaticPlate({ letter: "i", state: "correct", srOutcome: "doğru" });
    expect(textOf(en)).toBe("I, correct");
    expect(textOf(tr)).toBe("İ, doğru");
  });

  it("sonuç ekranı: satır plakası ve 'Report' etiketi", () => {
    const key: AnswerKeyItem[] = [
      { letter: "i", questionId: 1, clue: "c", outcome: "correct", submittedAnswer: "ink", correctAnswer: "ink" },
    ];
    const base = {
      correctCount: 1,
      wrongCount: 0,
      passCount: 0,
      durationSeconds: 5,
      answerKey: key,
      onPlayAgain: vi.fn(),
    };
    const en = ResultsScreen({ ...base, locale: "en" });
    const tr = ResultsScreen(base);
    expect(textOf(en)).toContain("I, correct");
    expect(labelsOf(buttons(en))).toContain("Report: I");
    expect(textOf(tr)).toContain("İ, doğru");
    expect(labelsOf(buttons(tr))).toContain("Bildir: İ");
  });
});

describe("İngilizce halka", () => {
  it("25 harf (x yok) ve 26. plaka boş", () => {
    const tree = LetterRing({ ring: ALL_EN, onSelectLetter: vi.fn(), locale: "en" });
    const plates = buttons(tree);
    expect(plates).toHaveLength(ENGLISH_ALPHABET.length);
    expect(plates.map((p) => textOf(p))).toEqual(ENGLISH_ALPHABET.map((l) => upperCase(l, "en")));
    expect(plates.map((p) => textOf(p))).not.toContain("X");
    const empties = findAll(tree, (el) => el.props["data-state"] === "empty", { expand: true });
    expect(empties).toHaveLength(26 - ENGLISH_ALPHABET.length);
    expect(findOne(tree, (el) => el.props.role === "group").props["aria-label"]).toBe("Letter ring");
  });

  it("Türkçe halka değişmedi: 26 harf, boş plaka yok", () => {
    const ring = createRing([...TURKISH_ALPHABET]);
    const tree = LetterRing({ ring, onSelectLetter: vi.fn() });
    expect(buttons(tree)).toHaveLength(26);
    expect(findAll(tree, (el) => el.props["data-state"] === "empty", { expand: true })).toHaveLength(0);
  });
});

describe("lang ve metinler", () => {
  it("oyun alanı İngilizce oyunda lang=en, Türkçede lang=tr", () => {
    expect(gameScreen("en").props.lang).toBe("en");
    expect(gameScreen("tr").props.lang).toBe("tr");
  });

  it("oyun ekranının görünür metinleri İngilizce", () => {
    const ring = selectLetter(ALL_EN, "a");
    const text = textOf(findAll(gameScreen("en", ring), () => true, { expand: true }).map((e) => textOf(e)));
    expect(text).toContain("Pass");
    expect(text).toContain("Submit");
    expect(text).toContain("Mute");
    expect(text).toContain("0 correct");
    expect(text).toContain("Try again");
    expect(text).not.toMatch(/Pas\b|Gönder|doğru/);
  });

  it("cevap kutusu etiketi, sessize alma, skor satırı", () => {
    const form = AnswerForm({
      clue: "c",
      answerText: "",
      onAnswerChange: vi.fn(),
      onResolve: vi.fn(async () => true),
      inputRef: { current: null },
      flight: createSingleFlight(),
      pending: false,
      error: null,
      locale: "en",
    });
    expect(findOne(form, byTag("input")).props["aria-label"]).toBe("Your answer");
    expect(textOf(MuteToggle({ muted: true, onToggle: vi.fn(), locale: "en" }))).toBe("Unmute");
    expect(
      textOf(ScoreLine({ correctCount: 2, wrongCount: 1, passCount: 3, locale: "en" })),
    ).toBe("2 correct 1 wrong 3 pass");
  });

  it("yükleme, hata ve canlı bölge ekranları lang=en taşır", () => {
    expect(LoadingScreen({ locale: "en" }).props.lang).toBe("en");
    const err = StartErrorScreen({ onRetry: vi.fn(), locale: "en" });
    expect(err.props.lang).toBe("en");
    expect(textOf(err)).toContain("The game did not start");
    expect(textOf(err)).toContain("Try again");
    const live = PlayLiveRegion({ loading: true, locale: "en" });
    expect(textOf(live)).toBe("Setting up the letters");
    expect(live.props.lang).toBe("en");
    expect(textOf(PlayLiveRegion({ loading: true }))).toBe("Harfler diziliyor");
  });

  it("sonuç ekranı lang=en ve İngilizce metin; 'Play again' orada", () => {
    const tree = ResultsScreen({
      correctCount: 19,
      wrongCount: 4,
      passCount: 3,
      durationSeconds: 276,
      answerKey: [],
      onPlayAgain: vi.fn(),
      locale: "en",
    });
    expect(tree.props.lang).toBe("en");
    expect(textOf(tree)).toContain("19 correct");
    expect(textOf(tree)).toContain("4 wrong, 3 passed. Time 4:36.");
    expect(textOf(tree)).toContain("Play again");
    expect(textOf(tree)).toContain("Home");
  });

  it("cevapsız kalan satır erken bitişte de doğru söylenir: 'Unanswered'", () => {
    const tree = ResultsScreen({
      correctCount: 0,
      wrongCount: 0,
      passCount: 0,
      durationSeconds: 3,
      answerKey: [
        { letter: "k", questionId: 1, clue: "c", outcome: "unanswered", submittedAnswer: null, correctAnswer: "key" },
      ],
      onPlayAgain: vi.fn(),
      locale: "en",
    });
    expect(textOf(tree)).toContain("K, unanswered");
    expect(textOf(tree)).toContain("Unanswered");
    expect(textOf(tree)).not.toMatch(/ran out/i);
  });

  it("bitirme hatası ve hız sınırı metinleri dile uyar", () => {
    const failed = { busy: false, failed: true, retryAfterSeconds: null };
    expect(finishFailureMessage(failed, "en")).toBe("Could not finish the game.");
    expect(finishFailureMessage(failed)).toBe("Oyun bitirilemedi.");
    expect(finishFailureMessage({ ...failed, retryAfterSeconds: 4 }, "en")).toContain("4 seconds");
  });
});

describe("şikâyet formu", () => {
  const TYPES = ["alt_answer_valid", "wrong_answer", "bad_clue", "inappropriate"] as const;
  const LABELS = {
    tr: [
      "Yazdığım da doğruydu",
      "Kabul edilen cevap yanlış",
      "Soru bozuk veya anlaşılmıyor",
      "Uygunsuz içerik",
    ],
    en: [
      "My answer was correct too",
      "The accepted answer is wrong",
      "The clue is broken or unclear",
      "Inappropriate content",
    ],
  } as const;
  const SEND = { tr: "Gönder", en: "Submit" } as const;
  const WRONG_ROW: AnswerKeyItem = {
    letter: "c",
    questionId: 7,
    clue: "clue",
    outcome: "wrong",
    submittedAnswer: "cat",
    correctAnswer: "cot",
  };

  const radiosOf = (tree: TreeElement) =>
    findAll(tree, (el) => el.type === "input" && el.props.type === "radio", { expand: true });

  it("dört seçenek iki dilde de sırayla ve açık etiketlerle çizilir", () => {
    for (const locale of ["tr", "en"] as const) {
      const form = ReportForm({
        questionId: 7,
        options: reportOptions(WRONG_ROW),
        type: null,
        note: "",
        sending: false,
        failed: false,
        onTypeChange: vi.fn(),
        onNoteChange: vi.fn(),
        onSend: vi.fn(),
        onCancel: vi.fn(),
        locale,
      });
      expect(radiosOf(form)).toHaveLength(4);
      const labels = findAll(form, byTag("label")).map((el) => textOf(el));
      expect(labels).toEqual([...LABELS[locale]]);
    }
  });

  it("gönderilen JSON gövdesi iki dilde aynı: tür değeri etikete bağlı değil", async () => {
    const bodies: Record<string, unknown[]> = { tr: [], en: [] };
    let current: "tr" | "en" = "tr";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        bodies[current].push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ok: true, alreadyReported: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    try {
      for (const locale of ["tr", "en"] as const) {
        current = locale;
        for (const [index, type] of TYPES.entries()) {
          let reports: Record<number, RowReportState> = {};
          const manager = createReportManager({
            getSessionId: () => 5,
            getReports: () => reports,
            updateReports: (updater) => {
              reports = updater(reports);
            },
          });
          const render = () =>
            ResultsScreen({
              correctCount: 0,
              wrongCount: 1,
              passCount: 0,
              durationSeconds: 1,
              answerKey: [WRONG_ROW],
              onPlayAgain: vi.fn(),
              reports,
              reportHandlers: manager.handlers,
              locale,
            });

          manager.handlers.onOpen(7);
          const radios = radiosOf(render());
          expect(radios).toHaveLength(4);
          (radios[index].props.onChange as () => void)();
          manager.handlers.onNoteChange(7, "note");
          const sendButton = findOne(
            render(),
            (el) => el.type === "button" && textOf(el) === SEND[locale],
          );
          (sendButton.props.onClick as () => void)();
          await vi.waitFor(() => expect(reports[7].done).toBe(true));
          expect(bodies[locale].at(-1)).toEqual({
            sessionId: 5,
            questionId: 7,
            type,
            note: "note",
          });
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies.en).toEqual(bodies.tr);
    expect(bodies.en).toHaveLength(4);
  });

  it("not alanı İngilizce yer tutucu taşır", () => {
    const en = ReportForm({
      questionId: 7,
      options: reportOptions(WRONG_ROW),
      type: "bad_clue",
      note: "",
      sending: false,
      failed: false,
      onTypeChange: vi.fn(),
      onNoteChange: vi.fn(),
      onSend: vi.fn(),
      onCancel: vi.fn(),
      locale: "en",
    });
    expect(findOne(en, byTag("textarea")).props.placeholder).toBe(
      "What is wrong, briefly? (optional)",
    );
  });
});

type Harness = { selected: () => string | null; deps: PlayWiringDeps };

function harness(fetchGame: PlayWiringDeps["fetchGame"], locale?: "tr" | "en"): Harness {
  let selected: string | null = null;
  const noop = () => {};
  const deps: PlayWiringDeps = {
    locale,
    fetchGame,
    submitAnswer: async () => ({ ok: true, outcome: "correct" }),
    submitFinish: async () => ({ ok: false }) as never,
    playOutcomeSound: noop,
    now: () => 1_000,
    onUnauthorized: noop,
    setPhase: noop,
    setSessionId: noop,
    setQuestionsByLetter: (_: Map<string, QuestionInfo>) => {},
    setRing: noop,
    setSelectedLetter: (letter) => {
      selected = letter;
    },
    setAnswerText: noop,
    setErrorMessage: noop,
    setStartedAt: noop,
    setNow: noop,
    setPending: noop,
    setFinishResult: noop,
    setElapsedSeconds: noop,
    setFinishState: noop,
    setReports: noop,
    setStarting: noop,
  };
  return { selected: () => selected, deps };
}

describe("oyun başlatma", () => {
  function recordingFetch() {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          sessionId: 1,
          questions: [
            { questionId: 1, letter: "w", clue: "c" },
            { questionId: 2, letter: "j", clue: "c" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    return { bodies, fetchImpl: fetchImpl as unknown as typeof fetch };
  }

  it("istek dili gövdede taşır; verilmezse tr", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    await fetchNewGame(fetchImpl, {}, "en");
    await fetchNewGame(fetchImpl);
    expect(bodies).toEqual([{ locale: "en" }, { locale: "tr" }]);
  });

  it("İngilizce oyunda ilk harf İngilizce alfabe sırasına göre seçilir", async () => {
    const { fetchImpl } = recordingFetch();
    const h = harness(() => fetchNewGame(fetchImpl, {}, "en"), "en");
    const wiring = createPlayWiring(h.deps);
    await wiring.starter.start();
    expect(h.selected()).toBe("j");
  });

  it("'Yeniden oyna': sayfanın dili PlayClient'ın bağlantısından geçip iki başlatmada da gider", async () => {
    // PlayClient hook kullanır, çizilemez: üretim yolunun parçaları kaynakta
    // sabitlenir (play-wiring.test.ts'teki answerHandler kalıbı), davranış
    // aynı fabrikalarla çalıştırılır.
    const dir = __dirname;
    const page = readFileSync(join(dir, "page.tsx"), "utf8");
    expect(page).toContain("const locale = parseLocale(dil);");
    expect(page).toContain("<PlayClient key={locale} locale={locale} signedIn={signedIn} />");
    const client = readFileSync(join(dir, "play-client.tsx"), "utf8");
    expect(client).toMatch(/createPlayWiring\(\{\s+locale,/);
    expect(client).toContain("fetchGame: fetchGameFor(locale),");
    expect(client).toContain("onPlayAgain={() => void wiring.starter.start()}");

    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ sessionId: 1, questions: [{ questionId: 1, letter: "a", clue: "c" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    try {
      const h = harness(fetchGameFor("en"), "en");
      const wiring = createPlayWiring(h.deps);
      await wiring.starter.start();

      const results = ResultsScreen({
        correctCount: 0,
        wrongCount: 0,
        passCount: 0,
        durationSeconds: 1,
        answerKey: [],
        // PlayClient'ın verdiği işleyicinin aynısı.
        onPlayAgain: () => void wiring.starter.start(),
        locale: "en",
      });
      const again = findOne(results, (el) => el.type === "button" && textOf(el) === "Play again");
      (again.props.onClick as () => void)();
      await vi.waitFor(() => expect(bodies).toHaveLength(2));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies).toEqual([{ locale: "en" }, { locale: "en" }]);
  });
});
