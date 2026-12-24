import { describe, expect, it, vi } from "vitest";

import { buttonLabelled, byTag, findAll, findOne, handler, textOf } from "../../tests/support/element-tree";
import { ConfirmDialog, handleDialogKeyDown } from "./confirm-dialog";

function setup(busy = false) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const tree = ConfirmDialog({
    title: "Soruyu emekli et",
    children: "Bu işlem geri alınamaz.",
    confirmLabel: "Onayla",
    busy,
    onConfirm,
    onCancel,
  });
  return { tree, onConfirm, onCancel };
}

const key = (name: string) => ({ key: name, shiftKey: false, preventDefault: vi.fn() });

describe("ConfirmDialog", () => {
  it("is a modal dialog named by its title and described by its text", () => {
    const { tree } = setup();
    const dialog = findOne(tree, (el) => el.props.role === "dialog");
    const byId = (id: unknown) => textOf(findOne(dialog, (el) => el.props.id === id));

    expect(dialog.props["aria-modal"]).toBe("true");
    expect(byId(dialog.props["aria-labelledby"])).toBe("Soruyu emekli et");
    expect(byId(dialog.props["aria-describedby"])).toBe("Bu işlem geri alınamaz.");
  });

  it("fills Vazgeç and outlines the action in the error colour", () => {
    const { tree } = setup();
    const dialog = findOne(tree, (el) => el.props.role === "dialog");

    expect(findOne(tree, buttonLabelled("Vazgeç")).props.className).toContain("bg-accent");
    const action = String(findOne(tree, buttonLabelled("Onayla")).props.className);
    expect(action).toContain("border-error");
    expect(action).not.toContain("bg-accent");
  });

  it("separates the dialog from the page with the line colour: a top edge on the phone sheet, all around on desktop", () => {
    const dialog = findOne(setup().tree, (el) => el.props.role === "dialog");
    const classes = String(dialog.props.className).split(/\s+/);

    // Dark gives the dialog the page's colour; the line colour draws its edge.
    expect(classes).toContain("max-sm:border-t");
    expect(classes).toContain("max-sm:border-line");
    expect(classes).toContain("sm:border");
    expect(classes).toContain("sm:border-line");
  });

  it("puts Vazgeç first for the keyboard and keeps the see-through layer out of the tab order", () => {
    const buttons = findAll(setup().tree, byTag("button"));

    expect(buttons.map((el) => [textOf(el), el.props.tabIndex])).toEqual([
      ["", -1],
      ["Vazgeç", undefined],
      ["Onayla", undefined],
    ]);
  });

  it("goes back from Vazgeç and from the layer behind, without confirming", () => {
    const { tree, onConfirm, onCancel } = setup();
    const [layer] = findAll(tree, byTag("button"));

    handler(layer, "onClick")();
    handler(findOne(tree, buttonLabelled("Vazgeç")), "onClick")();

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("handleDialogKeyDown", () => {
  it("goes back on Escape", () => {
    const onCancel = vi.fn();
    const event = key("Escape");

    handleDialogKeyDown(event, null, onCancel);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("does nothing on other keys", () => {
    const onCancel = vi.fn();

    for (const name of ["Enter", "Tab", "a"]) handleDialogKeyDown(key(name), null, onCancel);

    expect(onCancel).not.toHaveBeenCalled();
  });
});
