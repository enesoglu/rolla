import { describe, expect, it, vi } from "vitest";

import type { MemberListResult, MemberRow } from "../../../lib/members";
import { MEMBER_LIST_THRESHOLDS } from "../../../lib/moderation-thresholds";
import {
  buttonLabelled,
  findAll,
  findOne,
  handler,
  textOf,
  type TreeElement,
} from "../../../tests/support/element-tree";
import { handleDialogKeyDown } from "../confirm-dialog";
import { formatMemberAccuracy, formatTrustScore } from "./members-copy";
import { MembersView } from "./members-view";
import {
  createRevokeFlow,
  INITIAL_REVOKE_FLOW_STATE,
  type RevokeFlowState,
} from "./revoke-flow";

const classesOf = (el: { props: { className?: string } }) =>
  (el.props.className ?? "").split(/\s+/);

function isInteractive(el: TreeElement): boolean {
  return (
    ["button", "input", "textarea", "select", "a", "summary"].includes(String(el.type)) ||
    typeof el.props.href === "string" ||
    typeof el.props.onClick === "function"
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

function sampleRow(overrides: Partial<MemberRow> = {}): MemberRow {
  return {
    userId: "u1",
    displayName: "Deniz K.",
    role: "user",
    reportsAccurate: 6,
    reportsResolved: 21,
    trustScore: 0.31,
    reviewCount: 84,
    contributionsRevokedAt: null,
    ...overrides,
  };
}

function sampleList(overrides: Partial<MemberListResult> = {}): MemberListResult {
  return {
    rows: [sampleRow()],
    filter: "low_accuracy",
    page: 1,
    pageSize: 50,
    totalCount: 1,
    totalPages: 1,
    counts: { lowAccuracy: 2, all: 48 },
    ...overrides,
  };
}

describe("Turkish copy helpers", () => {
  it("formats accuracy with proper Turkish possessive suffixes and percentages", () => {
    expect(formatMemberAccuracy(6, 21)).toBe("21 bildirimden 6’sı (%29)");
    expect(formatMemberAccuracy(4, 12)).toBe("12 bildirimden 4’ü (%33)");
    expect(formatMemberAccuracy(0, 10)).toBe("10 bildirimden 0’ı (%0)");
    expect(formatMemberAccuracy(10, 30)).toBe("30 bildirimden 10’u (%33)");
    expect(formatMemberAccuracy(0, 0)).toBe("0 bildirim");
  });

  it("formats trust score with Turkish comma", () => {
    expect(formatTrustScore(0.31)).toBe("0,31");
    expect(formatTrustScore(0.5)).toBe("0,50");
  });
});

describe("MembersView", () => {
  it("renders navigation, filter links, member cells, revoked state and hides revoke on admins", () => {
    const flow = { ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() };
    const list = sampleList({
      rows: [
        sampleRow({ userId: "u1", displayName: "Deniz K." }),
        sampleRow({
          userId: "u2",
          displayName: "Ege T.",
          reportsAccurate: 4,
          reportsResolved: 12,
          trustScore: 0.38,
          reviewCount: 0,
          contributionsRevokedAt: new Date("2026-12-01T00:00:00Z"),
        }),
        sampleRow({
          userId: "u-admin",
          displayName: "Yönetici Can",
          role: "admin",
        }),
      ],
    });

    const tree = MembersView({
      list,
      thresholds: MEMBER_LIST_THRESHOLDS,
      state: INITIAL_REVOKE_FLOW_STATE,
      flow,
    });

    const fullText = textOf(tree);
    expect(fullText).toContain("Şikâyetler");
    expect(fullText).toContain("Üyeler");
    expect(fullText).toContain("Düşük isabet (2)");
    expect(fullText).toContain("Herkes (48)");
    expect(fullText).toContain("Deniz K.");
    expect(fullText).toContain("21 bildirimden 6’sı (%29)");
    expect(fullText).toContain("0,31");
    expect(fullText).toContain("84 soru");
    expect(fullText).toContain("Katkıları geri alındı");
    expect(fullText).toContain("Yönetici Canyönetici");
    expect(fullText).not.toContain("(yönetici)");
    expect(belowTouchFloor(tree)).toEqual([]);

    // Only u1 gets the revoke action button; u2 is already revoked and u-admin is an admin.
    const buttons = findAll(tree, buttonLabelled("Katkılarını geri al"), { expand: true });
    expect(buttons).toHaveLength(1);

    handler(buttons[0], "onClick")();
    expect(flow.ask).toHaveBeenCalledWith("u1", "Deniz K.");
  });

  it("renders pagination links that preserve the active filter", () => {
    const flow = { ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() };
    const tree = MembersView({
      list: sampleList({
        filter: "all",
        page: 2,
        totalCount: 120,
        totalPages: 3,
      }),
      thresholds: MEMBER_LIST_THRESHOLDS,
      state: INITIAL_REVOKE_FLOW_STATE,
      flow,
    });

    const links = findAll(tree, (el) => typeof el.props.href === "string", { expand: true });
    const prev = links.find((l) => textOf(l) === "Önceki sayfa");
    const next = links.find((l) => textOf(l) === "Sonraki sayfa");

    expect(prev?.props.href).toBe("/moderation/members?filter=all");
    expect(next?.props.href).toBe("/moderation/members?filter=all&page=3");
    expect(textOf(tree)).toContain("Sayfa 2 / 3");
    expect(belowTouchFloor(tree)).toEqual([]);
  });

  it("asks with server-counted numbers in a dialog, then shows the result numbers and links to manual-look questions", async () => {
    const fetchPreview = vi.fn(async () => ({
      ok: true as const,
      value: {
        status: "ok" as const,
        memberId: "u1",
        displayName: "Deniz K.",
        alreadyRevoked: false,
        reportsCount: 21,
        reviewsCount: 84,
        changesUndone: 3,
        changesManual: 2,
        changesQuarantined: 1,
        manualQuestions: [
          { questionId: 17, locale: "tr" as const, letter: "i", clue: "İnce uzun çivi" },
          { questionId: 29, locale: "tr" as const, letter: "ş", clue: "Yağmurda açılan siper" },
        ],
      },
    }));
    const submit = vi.fn(async () => ({
      ok: true as const,
      value: {
        status: "revoked" as const,
        reportsReverted: 21,
        reviewsReverted: 84,
        changesUndone: 3,
        changesManual: 2,
        changesQuarantined: 1,
        manualQuestions: [
          { questionId: 17, locale: "tr" as const, letter: "i", clue: "İnce uzun çivi" },
          { questionId: 29, locale: "tr" as const, letter: "ş", clue: "Yağmurda açılan siper" },
        ],
      },
    }));

    let state: RevokeFlowState = INITIAL_REVOKE_FLOW_STATE;
    const flow = createRevokeFlow({ fetchPreview, submit }, (next) => {
      state = next;
    });

    const render = () =>
      MembersView({
        list: sampleList(),
        thresholds: MEMBER_LIST_THRESHOLDS,
        state,
        flow,
      });

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    // Step 1: Click action button -> loads preview, opens the dialog.
    handler(findOne(render(), buttonLabelled("Katkılarını geri al")), "onClick")();
    await flush();

    const confirmingTree = render();
    expect(submit).not.toHaveBeenCalled();
    expect(belowTouchFloor(confirmingTree)).toEqual([]);
    const panel = findOne(
      confirmingTree,
      (el) => el.props.role === "dialog",
    );
    const panelText = textOf(panel);
    expect(panelText).toContain("Deniz K. adlı üyenin katkıları geri alınsın mı?");
    expect(panelText).toContain("21 bildirim");
    expect(panelText).toContain("84 inceleme");
    expect(panelText).toContain("3 soru değişikliği eski hâline döner");
    expect(panelText).toContain("2 soru değişikliği sonradan değiştiği için elle incelemeye bırakılır");
    expect(panelText).toContain("1 soru, kalan hükümler üye konsensüsüne ulaştığı için karantinaya alınır");
    expect(panelText).toContain("Üyenin hesabı açık kalır.");

    // Step 2: Double-click confirm -> submits once and displays result with manual-look links.
    const confirmBtn = findOne(panel, buttonLabelled("Katkılarını geri al"));
    handler(confirmBtn, "onClick")();
    handler(confirmBtn, "onClick")();
    await flush();

    expect(submit).toHaveBeenCalledTimes(1);

    const doneTree = render();
    expect(belowTouchFloor(doneTree)).toEqual([]);
    const statusBox = findOne(doneTree, (el) => el.props.role === "status");
    expect(textOf(statusBox)).toContain(
      "Deniz K. adlı üyenin katkıları geri alındı: 21 bildirim, 84 inceleme ve 3 soru değişikliği geri alındı; 2 soru değişikliği elle incelemeye bırakıldı.",
    );
    expect(textOf(statusBox)).toContain(
      "1 soru, kalan hükümler üye konsensüsüne ulaştığı için karantinaya alındı.",
    );

    const manualLinks = findAll(statusBox, (el) => typeof el.props.href === "string");
    expect(manualLinks.map((l) => [l.props["aria-label"], l.props.href])).toEqual([
      ["İncele: İnce uzun çivi", "/moderation/questions/17"],
      ["İncele: Yağmurda açılan siper", "/moderation/questions/29"],
    ]);
  });

  it("sends nothing from Vazgeç or Escape, and leaves the page behind the dialog inert only while it is open", async () => {
    const preview = {
      status: "ok" as const,
      memberId: "u1",
      displayName: "Deniz K.",
      alreadyRevoked: false,
      reportsCount: 1,
      reviewsCount: 0,
      changesUndone: 1,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    };
    const submit = vi.fn();
    let state: RevokeFlowState = INITIAL_REVOKE_FLOW_STATE;
    const flow = createRevokeFlow(
      { fetchPreview: async () => ({ ok: true, value: preview }), submit },
      (next) => {
        state = next;
      },
    );
    const render = () =>
      MembersView({ list: sampleList(), thresholds: MEMBER_LIST_THRESHOLDS, state, flow });
    const inert = () => findAll(render(), (el) => el.props.inert === true).length === 1;
    const ways = [
      () => handler(findOne(render(), buttonLabelled("Vazgeç")), "onClick")(),
      () =>
        handleDialogKeyDown(
          { key: "Escape", shiftKey: false, preventDefault: () => {} },
          null,
          flow.cancel,
        ),
    ];

    for (const goBack of ways) {
      await flow.ask("u1", "Deniz K.");
      expect(inert()).toBe(true);
      goBack();
      expect(inert()).toBe(false);
      expect(findAll(render(), (el) => el.props.role === "dialog")).toEqual([]);
    }
    expect(submit).not.toHaveBeenCalled();
  });

  it("gives each trigger the member's name, so rows can be told apart by a screen reader", () => {
    const tree = MembersView({
      list: sampleList({
        rows: [sampleRow(), sampleRow({ userId: "u2", displayName: "Ayşe T." })],
      }),
      thresholds: MEMBER_LIST_THRESHOLDS,
      state: INITIAL_REVOKE_FLOW_STATE,
      flow: { ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() },
    });

    const names = findAll(tree, (el) => el.type === "button").map((el) => el.props["aria-label"]);
    expect(names).toEqual(["Katkılarını geri al: Deniz K.", "Katkılarını geri al: Ayşe T."]);
  });

  it("shows the questions left for a manual look on a revoked member's row, from the data the page read", () => {
    const tree = MembersView({
      list: sampleList({
        rows: [sampleRow({ contributionsRevokedAt: new Date("2026-12-01T10:00:00Z") })],
      }),
      thresholds: MEMBER_LIST_THRESHOLDS,
      state: INITIAL_REVOKE_FLOW_STATE,
      flow: { ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() },
      manualByMember: { u1: [{ questionId: 17, locale: "tr" as const, letter: "i", clue: "İnce uzun çivi" }] },
    });

    expect(textOf(tree)).toContain("İncelenecek sorular");
    const links = findAll(tree, (el) => el.props.href === "/moderation/questions/17");
    expect(links.map((l) => l.props["aria-label"])).toEqual(["İncele: İnce uzun çivi"]);
  });

  it("says so when the numbers changed since the admin looked", () => {
    const preview = {
      status: "ok" as const,
      memberId: "u1",
      displayName: "Deniz K.",
      alreadyRevoked: false,
      reportsCount: 1,
      reviewsCount: 0,
      changesUndone: 1,
      changesManual: 0,
      changesQuarantined: 0,
      manualQuestions: [],
    };
    const tree = MembersView({
      list: sampleList(),
      thresholds: MEMBER_LIST_THRESHOLDS,
      state: {
        ...INITIAL_REVOKE_FLOW_STATE,
        confirming: { memberId: "u1", displayName: "Deniz K.", preview, countsChanged: true },
      },
      flow: { ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() },
    });

    expect(textOf(tree)).toContain("Sen bakarken sayılar değişti");
  });
});
