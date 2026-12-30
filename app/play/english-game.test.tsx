/**
 * English game: copy, uppercasing, alphabet and `lang`. Hook-free; screens are
 * called as plain functions and their element trees inspected directly (see tests/support).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ENGLISH_ALPHABET, TURKISH_ALPHABET } from "../../lib/alphabet";
import { resolveAnswer } from "../../lib/resolve-answer";
import { createRing, selectLetter, type RingState } from "../../lib/ring";
import type { AnswerKeyItem } from "../../lib/session";
import { createSingleFlight } from "../../lib/single-flight";
import { upperCase } from "../../lib/texts";
import { byTag, findAll, findOne, textOf, type TreeElement } from "../../tests/support/element-tree";
import { AnswerForm } from "./answer-form";
import { fetchGameFor, fetchNewGame, type PlayPhase, type QuestionInfo } from "./game-start";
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
const plates = (tree: Parameters<typeof findAll>[0]) =>
  findAll(tree, (el) => el.props.role === "img", { expand: true });
const labelsOf = (els: TreeElement[]) => els.map((el) => String(el.props["aria-label"] ?? ""));

describe("uppercasing follows locale", () => {
  it("plate: English 'i' -> 'I', Turkish 'i' -> 'İ'", () => {
    const en = Plate({ letter: "i", state: "idle", locale: "en" });
    const tr = Plate({ letter: "i", state: "idle" });
    expect(en.props["aria-label"]).toBe("I, waiting");
    expect(textOf(en)).toBe("I");
    expect(tr.props["aria-label"]).toBe("İ, bekliyor");
    expect(textOf(tr)).toBe("İ");
  });

  it("static result plate and screen-reader label", () => {
    const en = StaticPlate({ letter: "i", state: "correct", srOutcome: "correct", locale: "en" });
    const tr = StaticPlate({ letter: "i", state: "correct", srOutcome: "doğru" });
    expect(textOf(en)).toBe("I, correct");
    expect(textOf(tr)).toBe("İ, doğru");
  });

  it("results screen: row plate and 'Report' label", () => {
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

describe("English ring", () => {
  it("25 letters (no x) and 26th plate is empty", () => {
    const tree = LetterRing({ ring: ALL_EN, locale: "en" });
    const letters = plates(tree).map((p) => textOf(p));
    expect(letters).toEqual(ENGLISH_ALPHABET.map((l) => upperCase(l, "en")));
    expect(letters).not.toContain("X");
    const empties = findAll(tree, (el) => el.props["data-state"] === "empty", { expand: true });
    expect(empties).toHaveLength(26 - ENGLISH_ALPHABET.length);
    expect(findOne(tree, (el) => el.props.role === "group").props["aria-label"]).toBe("Letter ring");
  });

  it("Turkish ring unchanged: 26 letters, no empty plate", () => {
    const ring = createRing([...TURKISH_ALPHABET]);
    const tree = LetterRing({ ring });
    expect(plates(tree)).toHaveLength(26);
    expect(findAll(tree, (el) => el.props["data-state"] === "empty", { expand: true })).toHaveLength(0);
  });
});

describe("lang and copy", () => {
  it("game area has lang=en in English game, lang=tr in Turkish", () => {
    expect(gameScreen("en").props.lang).toBe("en");
    expect(gameScreen("tr").props.lang).toBe("tr");
  });

  it("visible game screen copy is English", () => {
    const ring = selectLetter(ALL_EN, "a");
    const text = textOf(findAll(gameScreen("en", ring), () => true, { expand: true }).map((e) => textOf(e)));
    expect(text).toContain("Pass");
    expect(text).toContain("Submit");
    expect(text).toContain("Mute");
    expect(text).toContain("0 correct");
    expect(text).toContain("Try again");
    expect(text).not.toMatch(/Pas\b|Gönder|doğru/);
  });

  it("answer box label, mute toggle, score line", () => {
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
    const scoreText = textOf(ScoreLine({ correctCount: 2, wrongCount: 1, passCount: 3, locale: "en" }));
    expect(scoreText).toContain("2 correct");
    expect(scoreText).toContain("1 wrong");
    expect(scoreText).toContain("3 pass");
  });

  it("loading, error and live region screens carry lang=en", () => {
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

  it("results screen carries lang=en and English copy; 'Play again' is present", () => {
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

  it("unanswered row reads 'Unanswered' even on early finish", () => {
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

  it("finish error and rate-limit copy follow locale", () => {
    const failed = { busy: false, failed: true, retryAfterSeconds: null };
    expect(finishFailureMessage(failed, "en")).toBe("Could not finish the game.");
    expect(finishFailureMessage(failed)).toBe("Oyun bitirilemedi.");
    expect(finishFailureMessage({ ...failed, retryAfterSeconds: 4 }, "en")).toContain("4 seconds");
  });
});

describe("report form", () => {
  const TYPES = ["alt_answer_valid", "wrong_answer", "bad_clue", "inappropriate"] as const;
  const LABELS = {
    tr: [
      "Yazdığım da doğruydu",
      "Kabul edilen cevap yanlış",
      "Tanım bozuk ya da anlaşılmıyor",
      "Uygunsuz içerik",
    ],
    en: [
      "My answer was correct too",
      "The accepted answer is wrong",
      "The clue is broken or unclear",
      "Inappropriate content",
    ],
  } as const;
  const SEND = { tr: "Bildir", en: "Report" } as const;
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

  it("renders four options in order with clear labels in both locales", () => {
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

  it("submitted JSON payload is identical in both locales: type is independent of label", async () => {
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

  it("note field carries English placeholder", () => {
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

type Harness = {
  selected: () => string | null;
  phase: () => PlayPhase;
  ring: () => RingState;
  deps: PlayWiringDeps;
};

function harness(
  fetchGame: PlayWiringDeps["fetchGame"],
  locale?: "tr" | "en",
  overrides: {
    submitAnswer?: PlayWiringDeps["submitAnswer"];
    submitFinish?: PlayWiringDeps["submitFinish"];
  } = {},
): Harness {
  let selected: string | null = null;
  let phase: PlayPhase = "loading";
  let ring: RingState = {};
  const noop = () => {};
  const deps: PlayWiringDeps = {
    locale,
    fetchGame,
    fetchRunningGame: async () => ({ ok: true, game: null }),
    submitAnswer: overrides.submitAnswer ?? (async () => ({ ok: true, outcome: "correct" })),
    submitFinish: overrides.submitFinish ?? (async () => ({ ok: false }) as never),
    playOutcomeSound: noop,
    now: () => 1_000,
    onUnauthorized: noop,
    setPhase: (next) => {
      phase = next;
    },
    setSessionId: noop,
    setQuestionsByLetter: (_: Map<string, QuestionInfo>) => {},
    setRing: (next) => {
      ring = next;
    },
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
  return { selected: () => selected, phase: () => phase, ring: () => ring, deps };
}

describe("game start", () => {
  function recordingFetch() {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          sessionId: 1,
          elapsedMs: 0,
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

  it("carries locale in the request body; defaults to tr when omitted", async () => {
    const { bodies, fetchImpl } = recordingFetch();
    await fetchNewGame(fetchImpl, {}, "en");
    await fetchNewGame(fetchImpl);
    expect(bodies).toEqual([{ locale: "en" }, { locale: "tr" }]);
  });

  it("picks the first letter in English alphabetical order in an English game", async () => {
    const { fetchImpl } = recordingFetch();
    const h = harness(() => fetchNewGame(fetchImpl, {}, "en"), "en");
    const wiring = createPlayWiring(h.deps);
    await wiring.starter.start();
    expect(h.selected()).toBe("j");
  });

  it("'Play again': page locale flows through PlayClient wiring across both starts", async () => {
    // PlayClient uses hooks and cannot be rendered here: pin the production
    // pieces in source (same pattern as play-wiring.test.ts answerHandler)
    // and exercise behavior with the same factories.
    const dir = __dirname;
    const page = readFileSync(join(dir, "page.tsx"), "utf8");
    expect(page).toContain("const locale = parseLocale(lang);");
    expect(page).toContain("<PlayClient key={locale} locale={locale} signedIn={signedIn} />");
    const client = readFileSync(join(dir, "play-client.tsx"), "utf8");
    expect(client).toMatch(/createPlayWiring\(\{\s+locale,/);
    expect(client).toContain("fetchGame: fetchGameFor(locale),");
    expect(client).toContain("onPlayAgain={wiring.showReady}");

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
        // PlayClient shows the ready screen first; Start ends in the same call.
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

describe("early finish command", () => {
  it("typing 'finish' ends an English game early via resolveAnswer without submitting an answer", async () => {
    const submit = vi.fn();
    const finishGame = vi.fn();

    await resolveAnswer(
      {
        sessionId: 1,
        selectedLetter: "a",
        ring: selectLetter(ALL_EN, "a"),
        alphabet: ENGLISH_ALPHABET,
        locale: "en",
        questionIdForLetter: () => 10,
      },
      {
        submit,
        playOutcome: vi.fn(),
        setRing: vi.fn(),
        setSelectedLetter: vi.fn(),
        setAnswerText: vi.fn(),
        setError: vi.fn(),
        finishGame,
      },
      "finish",
    );

    expect(submit).not.toHaveBeenCalled();
    expect(finishGame).toHaveBeenCalledTimes(1);
  });

  it("typing 'finish' in play-wiring with locale='en' finishes the game early", async () => {
    const submitAnswer = vi.fn(async () => ({ ok: true as const, outcome: "correct" as const }));
    const submitFinish = vi.fn(async () => ({
      ok: true as const,
      result: { correctCount: 0, wrongCount: 0, passCount: 0, answerKey: [] },
    }));
    const h = harness(
      async () => ({
        ok: true,
        game: {
          sessionId: 42,
          elapsedMs: 0,
          questions: [
            { questionId: 1, letter: "a", clue: "c1" },
            { questionId: 2, letter: "b", clue: "c2" },
          ],
        },
      }),
      "en",
      { submitAnswer, submitFinish },
    );
    const wiring = createPlayWiring(h.deps);
    await wiring.starter.start();

    await wiring.resolveCurrent("finish", h.ring());
    await vi.waitFor(() => expect(h.phase()).toBe("finished"));

    expect(submitAnswer).not.toHaveBeenCalled();
    expect(submitFinish).toHaveBeenCalledWith(42);
  });
});
