import { describe, expect, it, vi } from "vitest";

import { createRing, markOutcome, selectLetter, type RingState } from "../../lib/ring";
import { createSingleFlight } from "../../lib/single-flight";
import {
  buttonLabelled,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../tests/support/element-tree";
import { GameScreen } from "./game-screen";

vi.mock("../../lib/sound", () => ({ primeAudioContext: vi.fn() }));

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

/**
 * "Ekrandaki her interaktif öğe 44×44 eşiğini geçmeli." Tanım bilerek geniş:
 * etiketi ne olursa olsun tıklanabilen her şey sayılır (onClick'li bir <div>
 * de, role="button" da), yoksa birinin ekleyeceği sahte buton denetimi atlar.
 */
const INTERACTIVE_TAGS = new Set(["button", "input", "textarea", "select", "a", "summary"]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "textbox",
  "combobox",
  "slider",
]);

function isInteractive(el: TreeElement): boolean {
  if (el.props.type === "hidden") return false;
  return (
    INTERACTIVE_TAGS.has(String(el.type)) ||
    INTERACTIVE_ROLES.has(String(el.props.role)) ||
    typeof el.props.onClick === "function" ||
    el.props.tabIndex !== undefined
  );
}

const meetsFloor = (el: TreeElement) => {
  const classes = classesOf(el);
  return classes.includes("min-h-11") && classes.includes("min-w-11");
};

/** Tabanı taşımayan interaktif öğelerin okunur dökümü; boş liste = temiz. */
function belowTouchFloor(tree: Parameters<typeof findAll>[0]): string[] {
  return findAll(tree, isInteractive, { expand: true })
    .filter((el) => !meetsFloor(el))
    .map((el) => `<${String(el.type)}> ${JSON.stringify(textOf(el.props.children).trim())}`);
}

const interactiveIn = (tree: Parameters<typeof findAll>[0]) =>
  findAll(tree, isInteractive, { expand: true });

function buildRing(): RingState {
  let ring = createRing(["a", "b", "c", "ç", "d"]);
  ring = markOutcome(ring, "a", "correct");
  ring = markOutcome(ring, "b", "wrong");
  ring = markOutcome(ring, "c", "passed");
  return selectLetter(ring, "ç");
}

function render(overrides: { withForm?: boolean; ring?: RingState; error?: string | null } = {}) {
  const { withForm = true, ring = buildRing(), error = null } = overrides;
  const onToggleMuted = vi.fn();
  const onSelectLetter = vi.fn();

  const tree = GameScreen({
    minutes: "05",
    seconds: "07",
    muted: false,
    onToggleMuted,
    ring,
    onSelectLetter,
    answerForm: withForm
      ? {
          clue: "Miyavlayan evcil hayvan",
          answerText: "",
          onAnswerChange: vi.fn(),
          onResolve: vi.fn(async () => {}),
          inputRef: { current: null },
          flight: createSingleFlight(),
          pending: false,
          error,
        }
      : null,
  });

  return { tree, onToggleMuted, onSelectLetter };
}

describe("GameScreen — ekrandaki her interaktif öğe 44×44 tabanını taşır", () => {
  it("cevap formu açıkken: halka + ses düğmesi + cevap kutusu + Gönder + Pas", () => {
    const { tree } = render();

    const interactive = interactiveIn(tree);
    // Açılımın gerçekten her alt bileşene ulaştığının kanıtı (yoksa test boş geçer):
    // 26 harf + ses + Gönder + Pas = 29 buton, 1 cevap kutusu.
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(29);
    expect(interactive.filter((el) => el.type === "input").length).toBeGreaterThanOrEqual(1);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("oynanacak harf kalmadığında (form yok): halka + ses düğmesi", () => {
    const { tree } = render({ withForm: false });

    const interactive = interactiveIn(tree);
    expect(interactive.filter((el) => el.type === "button").length).toBeGreaterThanOrEqual(27);
    expect(interactive.some((el) => el.type === "input")).toBe(false);

    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("hata mesajı görünürken de ekran denetimden geçer (mesaj etkileşimli değil)", () => {
    const { tree } = render({ error: "Cevap gönderilemedi. Tekrar dene." });

    const alerts = findAll(tree, (el) => el.props.role === "alert", { expand: true });
    expect(alerts).toHaveLength(1);
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("ses düğmesi taşıyor (eskiden 62×20'ydi, ekrandaki tek küçük hedefti)", () => {
    const { tree } = render();

    const [mute, ...rest] = findAll(tree, buttonLabelled("Sesi kapat"), { expand: true });

    expect(rest).toHaveLength(0);
    expect(meetsFloor(mute)).toBe(true);
  });
});

describe("GameScreen — denetimin kendisi çalışıyor", () => {
  it("tabansız her tür interaktif öğeyi yakalar", () => {
    const offenders = [
      <main key="a"><button>küçük</button></main>,
      <main key="b"><div onClick={() => {}}>tıkla</div></main>,
      <main key="c"><a href="#">bağlantı</a></main>,
      <main key="d"><input /></main>,
      <main key="e"><div role="button">sahte</div></main>,
      <main key="f"><button className="min-h-11">yalnız yükseklik</button></main>,
      <main key="g"><button className="min-w-11">yalnız genişlik</button></main>,
    ];

    offenders.forEach((tree, i) => {
      expect(belowTouchFloor(tree), `örnek ${i}`).toHaveLength(1);
    });
  });

  it("tabanı taşıyan öğeyi ve etkileşimsiz öğeleri yakalamaz", () => {
    const clean = (
      <main>
        <button className="min-h-11 min-w-11">tamam</button>
        <p>metin</p>
        <div role="list">liste</div>
        <input type="hidden" />
      </main>
    );

    expect(belowTouchFloor(clean)).toEqual([]);
  });

  it("gerçek ekrana tabansız bir buton eklenirse rapor eder", () => {
    const { tree } = render();
    const withBareButton = (
      <div>
        {tree}
        <button>eklenen buton</button>
      </div>
    );

    expect(belowTouchFloor(withBareButton)).toEqual(['<button> "eklenen buton"']);
  });
});

describe("GameScreen — ekran taşınırken davranış korundu", () => {
  it("bileşenler sırasıyla: başlık, skor, halka, cevap formu", () => {
    const { tree } = render();

    const order = (tree.props.children as TreeElement[]).map((child) =>
      typeof child.type === "function" ? child.type.name : String(child.type),
    );

    expect(order).toEqual(["div", "ScoreLine", "LetterRing", "AnswerForm"]);
  });

  it("süre, mm:ss olarak gösteriliyor", () => {
    const { tree } = render();

    const timer = findOne(tree, (el) => el.type === "div" && classesOf(el).includes("text-2xl"));
    expect(textOf(timer.props.children)).toBe("05:07");
  });

  it("skor satırı halka durumundan besleniyor", () => {
    const { tree } = render();

    const paragraphs = findAll(tree, (el) => el.type === "p", { expand: true }).map((p) =>
      textOf(p.props.children),
    );
    expect(paragraphs).toContain("Doğru: 1 · Yanlış: 1 · Pas: 1");
  });

  it("form yokken 'Sıradaki harf yok.' gösterilir", () => {
    const { tree } = render({ withForm: false });

    const paragraphs = findAll(tree, (el) => el.type === "p", { expand: true }).map((p) =>
      textOf(p.props.children),
    );
    expect(paragraphs).toContain("Sıradaki harf yok.");
    expect(findAll(tree, (el) => el.type === "form", { expand: true })).toHaveLength(0);
  });

  it("ses düğmesi ve harf düğmeleri üst bileşenin handler'larına bağlı", () => {
    const { tree, onToggleMuted, onSelectLetter } = render();

    handler(findAll(tree, buttonLabelled("Sesi kapat"), { expand: true })[0], "onClick")();
    expect(onToggleMuted).toHaveBeenCalledTimes(1);

    handler(findAll(tree, buttonLabelled("B"), { expand: true })[0], "onClick")();
    expect(onSelectLetter).toHaveBeenCalledWith("b");
  });
});
