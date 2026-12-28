import { describe, expect, it, vi } from "vitest";

import type { Verdict } from "../../lib/review-queue";
import { REVOKED_MEMBER_MESSAGE, type ReviewQuestionPayload } from "../../lib/submit-review";
import { findAll, textOf, byTag, buttonLabelled, type TreeElement } from "../../tests/support/element-tree";
import { ReviewScreen, type ReviewScreenProps } from "./review-screen";

const QUESTION: ReviewQuestionPayload = {
  questionId: 7,
  locale: "tr",
  letter: "z",
  clue: "Kabuğundan yağı çıkarılan meyve",
  answer: "zeytin",
};

const classesOf = (el: { props: { className?: string } }) => (el.props.className ?? "").split(/\s+/);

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

/** Question phase screen with defaults. */
function questionScreen(overrides: Partial<ReviewScreenProps> = {}) {
  return ReviewScreen({
    phase: "question",
    question: QUESTION,
    judgedToday: 12,
    onVerdict: () => {},
    ...overrides,
  });
}

describe("ReviewScreen — question view", () => {
  it('renders heading "Bu tanım doğru mu?" and "Bugün N soruya baktın"', () => {
    const tree = questionScreen();
    const text = textOf(tree);

    const headings = findAll(tree, byTag("h1"), { expand: true });
    expect(headings).toHaveLength(1);
    expect(textOf(headings[0])).toBe("Bu tanım doğru mu?");
    expect(headings[0].props.tabIndex).toBe(-1);

    expect(text).toContain("Bugün 12 soruya baktın");
    expect(text).toContain(QUESTION.clue);
  });

  it("renders the answer as white idle enamel plates; long answers wrap", () => {
    const tree = questionScreen();
    const plates = findAll(tree, (el) => classesOf(el).includes("plate--idle"), {
      expand: true,
    });

    expect(plates.map((el) => textOf(el))).toEqual(["Z", "E", "Y", "T", "İ", "N"]);
    for (const plate of plates) {
      expect(classesOf(plate)).toContain("h-16");
      expect(classesOf(plate)).toContain("w-16");
      // Below 388 px five 64 px plates no longer fit: they shrink to 56 px.
      expect(classesOf(plate)).toContain("max-[387px]:h-14");
      expect(classesOf(plate)).toContain("max-[387px]:w-14");
    }
    // Line wrapping: the plate row carries flex-wrap.
    const rows = findAll(tree, (el) => classesOf(el).includes("flex-wrap"), { expand: true });
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it("exposes the answer to screen readers as a single word, not letter by letter", () => {
    const tree = questionScreen();

    // The entire plate row is hidden so individual letters are not read aloud.
    const plateRow = findAll(
      tree,
      (el) => String(el.props["aria-hidden"]) === "true" && classesOf(el).includes("flex-wrap"),
      { expand: true },
    );
    expect(plateRow).toHaveLength(1);
    expect(findAll(plateRow[0], (el) => classesOf(el).includes("plate--idle"), { expand: true })).toHaveLength(6);

    // Answer sits in a single paragraph as one word.
    const srTexts = findAll(tree, (el) => classesOf(el).includes("sr-only"), { expand: true });
    expect(srTexts.map((el) => textOf(el))).toEqual(["Cevap: zeytin"]);
  });

  it('renders three verdict buttons ("Doğru" primary, "Hatalı" and "Emin değilim" secondary) and keyboard hint', () => {
    const tree = questionScreen();
    const labels = ["Doğru", "Hatalı", "Emin değilim"];

    for (const label of labels) {
      const [button] = findAll(tree, buttonLabelled(label), { expand: true });
      expect(classesOf(button)).toContain("w-full");
    }

    const [dogru] = findAll(tree, buttonLabelled("Doğru"), { expand: true });
    expect(classesOf(dogru)).toContain("bg-accent");
    const [hatali] = findAll(tree, buttonLabelled("Hatalı"), { expand: true });
    expect(classesOf(hatali)).toContain("border-ink");
    expect(classesOf(hatali)).not.toContain("bg-accent");
    const [emin] = findAll(tree, buttonLabelled("Emin değilim"), { expand: true });
    expect(classesOf(emin)).toContain("border-ink");
    expect(classesOf(emin)).not.toContain("bg-accent");

    expect(textOf(tree)).toContain("Klavyeden D, H ve E ile de seçebilirsin.");
  });

  it("keeps the DOM button order while CSS puts Doğru below the other two on phones", () => {
    const tree = questionScreen();

    // DOM (and tab) order stays Doğru, Hatalı, Emin değilim.
    const labels = findAll(tree, byTag("button"), { expand: true })
      .map((el) => textOf(el).trim())
      .filter((label) => ["Doğru", "Hatalı", "Emin değilim"].includes(label));
    expect(labels).toEqual(["Doğru", "Hatalı", "Emin değilim"]);

    // Phones: a two-column grid; "Doğru" spans row 2, the others share row 1.
    const [dogru] = findAll(tree, buttonLabelled("Doğru"), { expand: true });
    expect(classesOf(dogru)).toContain("row-start-2");
    expect(classesOf(dogru)).toContain("col-span-2");
    const containers = findAll(
      tree,
      (el) => classesOf(el).includes("grid-cols-2") && classesOf(el).includes("mt-auto"),
      { expand: true },
    );
    expect(containers).toHaveLength(1);
  });

  it("hides the keyboard hint below lg: phones have no keys", () => {
    const tree = questionScreen();
    const hints = findAll(
      tree,
      (el) => textOf(el).trim() === "Klavyeden D, H ve E ile de seçebilirsin.",
      { expand: true },
    );

    expect(hints).toHaveLength(1);
    expect(classesOf(hints[0])).toContain("max-lg:hidden");
  });

  it("passes the matching verdict when a button is clicked", () => {
    const onVerdict = vi.fn();
    const tree = questionScreen({ onVerdict });

    const cases: [string, Verdict][] = [
      ["Doğru", "sound"],
      ["Hatalı", "broken"],
      ["Emin değilim", "unsure"],
    ];
    for (const [label, verdict] of cases) {
      const [button] = findAll(tree, buttonLabelled(label), { expand: true });
      (button.props.onClick as () => void)();
      expect(onVerdict).toHaveBeenCalledWith(verdict);
    }
    expect(onVerdict).toHaveBeenCalledTimes(3);
  });

  it("marks buttons aria-disabled and ignores clicks while a request is in flight", () => {
    const onVerdict = vi.fn();
    const tree = questionScreen({ busy: true, onVerdict });

    for (const label of ["Doğru", "Hatalı", "Emin değilim"]) {
      const [button] = findAll(tree, buttonLabelled(label), { expand: true });
      expect(button.props["aria-disabled"]).toBe(true);
      expect(button.props.disabled).toBeUndefined();
      (button.props.onClick as () => void)();
    }

    expect(onVerdict).not.toHaveBeenCalled();
  });

  it("announces a failed verdict with short copy and keeps the question on screen", () => {
    const tree = questionScreen({ failure: "Hüküm kaydedilemedi; yeniden dene." });
    const text = textOf(tree);

    expect(text).toContain("Bu tanım doğru mu?");
    expect(text).toContain(QUESTION.clue);
    const alerts = findAll(tree, (el) => el.props.role === "alert", { expand: true });
    expect(alerts.map((el) => textOf(el))).toEqual(["Hüküm kaydedilemedi; yeniden dene."]);
  });

  it("has no timer and no score: no minutes or points in text", () => {
    const text = textOf(questionScreen());

    expect(text).not.toMatch(/\d{2}:\d{2}/);
    expect(text).not.toContain("puan");
  });
});

describe("ReviewScreen — empty queue, error and revoked member", () => {
  it('empty queue: shows "Şimdilik bakacak soru kalmadı" and "Oyna" link', () => {
    const tree = ReviewScreen({ phase: "empty", judgedToday: 4 });

    const text = textOf(tree);
    expect(text).toContain("Şimdilik bakacak soru kalmadı");
    expect(text).toContain("Bir oyun daha bitirince yenileri gelir.");

    const playLinks = findAll(tree, (el) => el.props.href === "/play", { expand: true });
    expect(playLinks).toHaveLength(1);
    expect(textOf(playLinks[0])).toBe("Oyna");
  });

  it("loading: keeps the heading in place with short status copy", () => {
    const tree = ReviewScreen({ phase: "loading", judgedToday: 0 });

    const text = textOf(tree);
    expect(text).toContain("Bu tanım doğru mu?");
    expect(text).toContain("Sorular yükleniyor");
  });

  it("error: shows short copy and 'Yeniden dene' button retries", () => {
    const onRetry = vi.fn();
    const tree = ReviewScreen({ phase: "error", judgedToday: 0, onRetry });

    const text = textOf(tree);
    expect(text).toContain("Sorular gelmedi");
    expect(text).toContain("Bağlantını kontrol edip yeniden dene.");

    const [retry] = findAll(tree, buttonLabelled("Yeniden dene"), { expand: true });
    (retry.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("revoked member reads the reason for refusal and gets a link home", () => {
    const tree = ReviewScreen({ phase: "revoked", judgedToday: 0 });
    const [main] = findAll(tree, byTag("main"), { expand: true });

    const headings = findAll(main, byTag("h1"), { expand: true });
    expect(headings).toHaveLength(1);
    expect(textOf(headings[0])).toBe(REVOKED_MEMBER_MESSAGE);
    // No verdict buttons and no retry in main: member cannot participate.
    expect(findAll(main, byTag("button"), { expand: true })).toEqual([]);
    // Avoid a dead end: link back home is present.
    const home = findAll(main, (el) => el.props?.href === "/", { expand: true });
    expect(home).toHaveLength(1);
    expect(textOf(home[0])).toBe("Ana sayfa");
  });
});

describe("ReviewScreen — verdict saved, next question failed to load", () => {
  it("keeps the question on screen with saved notice and a GET-only button", () => {
    const onNext = vi.fn();
    const onVerdict = vi.fn();
    const tree = ReviewScreen({
      phase: "question",
      question: QUESTION,
      judgedToday: 12,
      saved: true,
      onVerdict,
      onNext,
    });
    const text = textOf(tree);

    expect(text).toContain("Bu tanım doğru mu?");
    expect(text).toContain(QUESTION.clue);
    expect(text).toContain("Hüküm kaydedildi.");

    // No verdict buttons: verdict is already on the server, resending would mislead.
    for (const label of ["Doğru", "Hatalı", "Emin değilim"]) {
      expect(findAll(tree, buttonLabelled(label), { expand: true })).toEqual([]);
    }

    const [next] = findAll(tree, buttonLabelled("Sıradaki soru"), { expand: true });
    (next.props.onClick as () => void)();
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onVerdict).not.toHaveBeenCalled();
  });

  it("'Sıradaki soru' button is aria-disabled while request is in flight", () => {
    const onNext = vi.fn();
    const tree = ReviewScreen({
      phase: "question",
      question: QUESTION,
      judgedToday: 0,
      saved: true,
      busy: true,
      onNext,
    });

    const [next] = findAll(tree, buttonLabelled("Sıradaki soru"), { expand: true });
    expect(next.props["aria-disabled"]).toBe(true);
    expect(next.props.disabled).toBeUndefined();
    (next.props.onClick as () => void)();
    expect(onNext).not.toHaveBeenCalled();
  });
});

describe("ReviewScreen — touch targets", () => {
  it("every interactive element is at least 44×44", () => {
    const trees = [
      questionScreen(),
      ReviewScreen({ phase: "empty", judgedToday: 0 }),
      ReviewScreen({ phase: "error", judgedToday: 0, onRetry: () => {} }),
      ReviewScreen({ phase: "revoked", judgedToday: 0 }),
      ReviewScreen({ phase: "loading", judgedToday: 0 }),
      ReviewScreen({ phase: "question", question: QUESTION, judgedToday: 0, saved: true, onNext: () => {} }),
    ];

    for (const tree of trees) {
      expect(belowTouchFloor(tree)).toEqual([]);
    }
  });
});

describe("ReviewScreen capitals follow the clue's pool", () => {
  it.each([
    ["en", "junior", "JUNIOR"],
    ["tr", "incir", "İNCİR"],
  ] as const)("writes a %s answer %s as %s", (locale, answer, plates) => {
    const tree = ReviewScreen({
      phase: "question",
      judgedToday: 0,
      question: { ...QUESTION, locale, letter: answer[0], answer },
    });
    const shown = findAll(tree, (el) => classesOf(el).includes("plate-letter"), { expand: true })
      .map((el) => textOf(el))
      .join("");
    expect(shown).toBe(plates);
  });
});
