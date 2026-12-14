import { describe, expect, it, vi } from "vitest";

import type { AnswerKeyItem } from "../../lib/session";
import {
  buttonLabelled,
  byTag,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import {
  INITIAL_ROW_REPORT_STATE,
  REPORT_DONE_MESSAGE,
  REPORT_FAILED_MESSAGE,
  type RowReportState,
} from "./report-controls";
import {
  formatDuration,
  OUTCOME_SR_WORDS,
  ResultsScreen,
  type ReportHandlers,
  type ReportRowRefs,
  type ResultsScreenProps,
} from "./results-screen";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

function isInteractive(el: TreeElement): boolean {
  if (el.props.type === "hidden") return false;
  return (
    ["button", "input", "textarea", "select", "a", "summary"].includes(String(el.type)) ||
    typeof el.props.href === "string" ||
    typeof el.props.onClick === "function" ||
    el.props.tabIndex !== undefined
  );
}

function belowTouchFloor(tree: Parameters<typeof findAll>[0]): string[] {
  return findAll(tree, isInteractive, { expand: true })
    .filter((el) => {
      const classes = classesOf(el);
      return !(classes.includes("min-h-11") && classes.includes("min-w-11"));
    })
    .map((el) => `${String(el.type)}:${JSON.stringify(textOf(el).trim())}`);
}

const SAMPLE_KEY: AnswerKeyItem[] = [
  {
    letter: "i",
    questionId: 101,
    clue: "Kitapların sıralandığı raflı mobilya",
    outcome: "correct",
    submittedAnswer: "kitaplık",
    correctAnswer: "kitaplık",
  },
  {
    letter: "c",
    questionId: 102,
    clue: "Eski evlerde sokağa taşan kafesli çıkma",
    outcome: "wrong",
    submittedAnswer: "cumba",
    correctAnswer: "şahnişin",
  },
  {
    letter: "ş",
    questionId: 103,
    clue: "Yağmurda açılan taşınabilir siper",
    outcome: "passed",
    submittedAnswer: null,
    correctAnswer: "şemsiye",
  },
  {
    letter: "z",
    questionId: 104,
    clue: "Vakit ölçen aygıt",
    outcome: "unanswered",
    submittedAnswer: null,
    correctAnswer: "zamanölçer",
  },
  {
    letter: "k",
    questionId: 105,
    clue: "Kitapların sıralandığı raflı mobilya",
    outcome: "correct",
    submittedAnswer: "raflık",
    correctAnswer: "kitaplık",
  },
];

function makeHandlers(): ReportHandlers {
  return {
    onOpen: vi.fn(),
    onCancel: vi.fn(),
    onTypeChange: vi.fn(),
    onNoteChange: vi.fn(),
    onSend: vi.fn(),
  };
}

function renderResults(overrides: Partial<ResultsScreenProps> = {}) {
  const props: ResultsScreenProps = {
    correctCount: 19,
    wrongCount: 4,
    passCount: 3,
    durationSeconds: 276,
    answerKey: SAMPLE_KEY,
    onPlayAgain: vi.fn(),
    reportHandlers: makeHandlers(),
    ...overrides,
  };
  return { props, tree: ResultsScreen(props) };
}

describe("formatDuration", () => {
  it("süreyi m:ss biçiminde yazar", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(276)).toBe("4:36");
    expect(formatDuration(300)).toBe("5:00");
  });
});

describe("ResultsScreen — özet, odak ve üst aksiyonlar", () => {
  it("'19 doğru', '4 yanlış, 3 pas. Süre 4:36.', 'Yeniden oyna' ve 'Ana sayfa' gösterir", () => {
    const headingRef = { current: null };
    const { props, tree } = renderResults({ headingRef });

    const h1 = findOne(tree, byTag("h1"));
    expect(textOf(h1)).toBe("19 doğru");
    expect(h1.props.tabIndex).toBe(-1);
    expect(h1.props.ref).toBe(headingRef);

    expect(textOf(tree)).toContain("4 yanlış, 3 pas. Süre 4:36.");

    const playAgain = findOne(tree, buttonLabelled("Yeniden oyna"));
    expect(playAgain.props["aria-disabled"]).toBe(false);
    expect(playAgain.props.disabled).toBeUndefined();
    handler(playAgain, "onClick")();
    expect(props.onPlayAgain).toHaveBeenCalledTimes(1);

    const homeLinks = findAll(tree, (el) => el.props.href === "/");
    expect(homeLinks).toHaveLength(1);
    expect(textOf(homeLinks[0])).toBe("Ana sayfa");

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("yeni oyun başlarken 'Yeniden oyna' aria-disabled olur ve çift dokunuşu yutar", () => {
    const { props, tree } = renderResults({ playAgainBusy: true });
    const playAgain = findOne(tree, buttonLabelled("Yeniden oyna"));

    expect(playAgain.props["aria-disabled"]).toBe(true);
    expect(playAgain.props.disabled).toBeUndefined();
    handler(playAgain, "onClick")();
    expect(props.onPlayAgain).not.toHaveBeenCalled();
  });
});

describe("ResultsScreen — satırlar, plaka durum işaretleri ve sonuç sözcükleri", () => {
  it("her satırda durumu gösteren plaka, ekran okuyucu sonuç sözcüğü ve doğru metinler vardır; satır buton değildir", () => {
    const { tree } = renderResults();
    const rows = findAll(tree, byTag("li"));

    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.props.onClick).toBeUndefined();
      expect(row.props.role).toBeUndefined();
      expect(row.props.tabIndex).toBeUndefined();
      expect(classesOf(row)).toContain("border-t");
    }

    // 1. Doğru satır: Türkçe büyük İ, tick işareti, ekran okuyucu sözcüğü "doğru", "Sen:" yok
    const [correctRow, wrongRow, passedRow, unansweredRow] = rows;
    const correctPlate = findOne(correctRow, (el) => el.props["data-state"] !== undefined);
    expect(correctPlate.props["data-state"]).toBe("correct");
    expect(findOne(correctPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "tick",
    );
    expect(textOf(correctPlate)).toBe(`İ, ${OUTCOME_SR_WORDS.correct}`);
    expect(textOf(correctRow)).toContain("kitaplık");
    expect(textOf(correctRow)).toContain("Kitapların sıralandığı raflı mobilya");
    expect(textOf(correctRow)).not.toContain("Sen:");

    // 2. Yanlış satır: diagonal çizgi, ekran okuyucu sözcüğü "yanlış", "Sen: cumba"
    const wrongPlate = findOne(wrongRow, (el) => el.props["data-state"] !== undefined);
    expect(wrongPlate.props["data-state"]).toBe("wrong");
    expect(findOne(wrongPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "diagonal",
    );
    expect(textOf(wrongPlate)).toBe(`C, ${OUTCOME_SR_WORDS.wrong}`);
    expect(textOf(wrongRow)).toContain("şahnişin");
    expect(textOf(wrongRow)).toContain("Sen: cumba");

    // 3. Pas satırı: hollow-dot işareti, ekran okuyucu sözcüğü "pas geçildi", "Pas geçtin"
    const passedPlate = findOne(passedRow, (el) => el.props["data-state"] !== undefined);
    expect(passedPlate.props["data-state"]).toBe("passed");
    expect(findOne(passedPlate, (el) => el.props["data-mark"] !== undefined).props["data-mark"]).toBe(
      "hollow-dot",
    );
    expect(textOf(passedPlate)).toBe(`Ş, ${OUTCOME_SR_WORDS.passed}`);
    expect(textOf(passedRow)).toContain("şemsiye");
    expect(textOf(passedRow)).toContain("Pas geçtin");

    // 4. Cevaplanmamış satır: idle plaka, ekran okuyucu sözcüğü "cevapsız", görünen not "Cevapsız"
    // (erken bitişte de doğru; süreyle ilgili bir sözcük değil)
    const unansweredPlate = findOne(unansweredRow, (el) => el.props["data-state"] !== undefined);
    expect(unansweredPlate.props["data-state"]).toBe("idle");
    expect(findAll(unansweredPlate, (el) => el.props["data-mark"] !== undefined)).toEqual([]);
    expect(textOf(unansweredPlate)).toBe(`Z, ${OUTCOME_SR_WORDS.unanswered}`);
    expect(textOf(unansweredRow)).toContain("zamanölçer");
    expect(textOf(unansweredRow)).toContain("Cevapsız");
    expect(textOf(unansweredRow)).not.toContain("Yetişmedi");

    // 5. Kabul edilen alternatif: doğru sayıldı, oyuncunun yazdığı "Sen: …" olarak görünür
    const alternativeRow = rows[4];
    const alternativePlate = findOne(alternativeRow, (el) => el.props["data-state"] !== undefined);
    expect(alternativePlate.props["data-state"]).toBe("correct");
    expect(textOf(alternativeRow)).toContain("kitaplık");
    expect(textOf(alternativeRow)).toContain("Sen: raflık");
  });

  it("kanonik cevabı birebir yazan doğru satırında 'Sen: …' notu yoktur", () => {
    const { tree } = renderResults();
    const [correctRow] = findAll(tree, byTag("li"));

    expect(textOf(correctRow)).toContain("kitaplık");
    expect(textOf(correctRow)).not.toContain("Sen:");
  });
});

describe("ResultsScreen — satır odakları ve erişilebilir adlar", () => {
  it("'Bildir' düğmesi ekran okuyucuya satırının harfiyle adlanır", () => {
    const { tree } = renderResults();
    const rows = findAll(tree, byTag("li"));

    const bildir = findOne(rows[1], buttonLabelled("Bildir"));
    expect(bildir.props["aria-label"]).toBe("Bildir: C");
    // Görünen metin değişmedi: düğme yine "Bildir".
    expect(textOf(bildir)).toBe("Bildir");
  });

  it("ref'ler doğru öğelere takılır: kapalıyken 'Bildir', açıkken yalnız ilk radyo, gönderilmişken odaklanabilir teşekkür metni", () => {
    const triggerRef: { current: HTMLButtonElement | null } = { current: null };
    const firstOptionRef: { current: HTMLInputElement | null } = { current: null };
    const thanksRef: { current: HTMLParagraphElement | null } = { current: null };
    const reportRefs: ReportRowRefs = {
      trigger: () => triggerRef,
      firstOption: () => firstOptionRef,
      thanks: () => thanksRef,
    };

    const openReports: Record<number, RowReportState> = {
      102: {
        ...INITIAL_ROW_REPORT_STATE,
        open: true,
        type: "alt_answer_valid",
        note: "sözlükte var",
      },
      103: {
        ...INITIAL_ROW_REPORT_STATE,
        done: true,
      },
    };

    const { tree } = renderResults({ reports: openReports, reportRefs });
    const rows = findAll(tree, byTag("li"));

    // Kapalı satır: "Bildir" düğmesi iptal edince odak geri döneceği yeri taşır.
    expect(findOne(rows[0], buttonLabelled("Bildir")).props.ref).toBe(triggerRef);

    // Açık satır: ilk radyo açılınca odaklanacağı yeri taşır; diğerleri değil.
    const radios = findAll(rows[1], (el) => el.type === "input" && el.props.type === "radio");
    expect(radios[0].props.ref).toBe(firstOptionRef);
    expect(radios.slice(1).every((r) => r.props.ref === undefined)).toBe(true);

    // Gönderilmiş satır: teşekkür metni odaklanılabilir ve odak hedefini taşır.
    const thanks = findOne(
      rows[2],
      (el) => textOf(el).trim() === REPORT_DONE_MESSAGE,
    );
    expect(thanks.props.tabIndex).toBe(-1);
    expect(thanks.props.ref).toBe(thanksRef);
  });
});

describe("ResultsScreen — satır altı 'Bildir' formu", () => {
  it("'Bildir' yalnızca kendi satırının altında formu açar ve tüm kontroller 44px tabanını taşır", () => {
    const reportHandlers = makeHandlers();
    const closed = renderResults({ reportHandlers });
    const closedRows = findAll(closed.tree, byTag("li"));

    handler(findOne(closedRows[1], buttonLabelled("Bildir")), "onClick")();
    expect(reportHandlers.onOpen).toHaveBeenCalledWith(102);

    const openReports: Record<number, RowReportState> = {
      102: {
        ...INITIAL_ROW_REPORT_STATE,
        open: true,
        type: "alt_answer_valid",
        note: "sözlükte var",
        failed: true,
      },
      103: {
        ...INITIAL_ROW_REPORT_STATE,
        done: true,
      },
    };

    const opened = renderResults({ reports: openReports, reportHandlers });
    const rows = findAll(opened.tree, byTag("li"));

    // 0. satır kapalı: yalnızca "Bildir" düğmesi
    expect(findAll(rows[0], buttonLabelled("Bildir"))).toHaveLength(1);
    expect(findAll(rows[0], byTag("textarea"))).toEqual([]);

    // 1. satır açık (yanlış cevap yazılmış): 4 radyo seçeneği, not kutusu, Gönder/Vazgeç ve hata metni kendi satırının altında
    expect(findAll(rows[1], buttonLabelled("Bildir"))).toEqual([]);
    const radios = findAll(rows[1], (el) => el.type === "input" && el.props.type === "radio");
    expect(radios).toHaveLength(4);
    expect(findAll(rows[1], byTag("textarea"))).toHaveLength(1);
    expect(textOf(rows[1])).toContain(REPORT_FAILED_MESSAGE);

    handler(findOne(rows[1], buttonLabelled("Gönder")), "onClick")();
    expect(reportHandlers.onSend).toHaveBeenCalledWith(SAMPLE_KEY[1]);

    // 2. satır gönderilmiş: teşekkür mesajı
    expect(findAll(rows[2], buttonLabelled("Bildir"))).toEqual([]);
    expect(textOf(rows[2])).toContain(REPORT_DONE_MESSAGE);

    expect(belowTouchFloor(opened.tree)).toEqual([]);
  });

  it("formu ve teşekkür metnini clue ile aynı metin sütununda tutar, satır genişliğinde değil", () => {
    const openReports: Record<number, RowReportState> = {
      102: {
        ...INITIAL_ROW_REPORT_STATE,
        open: true,
        type: "alt_answer_valid",
        note: "sözlükte var",
      },
      103: {
        ...INITIAL_ROW_REPORT_STATE,
        done: true,
      },
    };

    const { tree } = renderResults({ reports: openReports });
    const rows = findAll(tree, byTag("li"));

    const textColumnOf = (row: TreeElement) =>
      findOne(row, (el) => String(el.type) === "div" && classesOf(el).includes("flex-1"));

    // Açık satır: form clue ile aynı sütunda (plakanın sağındaki sütun)
    const openColumn = textColumnOf(rows[1]);
    expect(textOf(openColumn)).toContain("Eski evlerde sokağa taşan kafesli çıkma");
    expect(findAll(openColumn, byTag("textarea"))).toHaveLength(1);

    // Gönderilmiş satır: teşekkür mesajı da aynı sütunda
    const doneColumn = textColumnOf(rows[2]);
    expect(textOf(doneColumn)).toContain(REPORT_DONE_MESSAGE);
  });
});

describe("ResultsScreen — guests", () => {
  it("shows no report buttons and one sign-in link instead", () => {
    const { tree } = renderResults({ canReport: false });
    expect(findAll(tree, (el) => typeof el.props["aria-label"] === "string" && String(el.props["aria-label"]).startsWith("Bildir"), { expand: true })).toEqual([]);
    const signIn = findAll(tree, (el) => el.props.href === "/giris", { expand: true });
    expect(signIn).toHaveLength(1);
    expect(textOf(signIn[0])).toBe("Bildirmek için giriş yap");
  });

  it("says it in English in the English game", () => {
    const { tree } = renderResults({ canReport: false, locale: "en" });
    const signIn = findAll(tree, (el) => el.props.href === "/giris", { expand: true });
    expect(textOf(signIn[0])).toBe("Sign in to report a clue");
  });

  it("keeps the report buttons for signed-in players", () => {
    const { tree } = renderResults();
    expect(findAll(tree, (el) => el.props.href === "/giris", { expand: true })).toEqual([]);
  });
});
