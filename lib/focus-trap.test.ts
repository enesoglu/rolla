import { describe, expect, it, vi } from "vitest";

import { getFocusableElements, trapFocusKeyDown } from "./focus-trap";

function fakeElement(options: { tabIndex?: number; ariaHidden?: string; checked?: boolean } = {}) {
  const focus = vi.fn();
  return {
    tabIndex: options.tabIndex ?? 0,
    tagName: options.checked === undefined ? "BUTTON" : "INPUT",
    type: options.checked === undefined ? "button" : "radio",
    name: options.checked === undefined ? "" : "report",
    checked: options.checked,
    focus,
    getAttribute: (name: string) => (name === "aria-hidden" ? (options.ariaHidden ?? null) : null),
  } as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };
}

function fakeContainer(elements: HTMLElement[]) {
  return {
    querySelectorAll: () => elements,
    contains: (element: HTMLElement) => elements.includes(element),
  } as unknown as HTMLElement;
}

function tabEvent(shiftKey = false) {
  return { key: "Tab", shiftKey, preventDefault: vi.fn() };
}

describe("getFocusableElements", () => {
  it("excludes elements with negative tabIndex or aria-hidden='true'", () => {
    const visible = fakeElement();
    const hidden = fakeElement({ ariaHidden: "true" });
    const untabbable = fakeElement({ tabIndex: -1 });
    const container = fakeContainer([visible, hidden, untabbable]);

    expect(getFocusableElements(container)).toEqual([visible]);
  });
});

describe("trapFocusKeyDown", () => {
  it("wraps reverse Tab from the checked non-first radio", () => {
    const unchecked = fakeElement({ checked: false });
    const checked = fakeElement({ checked: true });
    const last = fakeElement();
    const container = fakeContainer([unchecked, checked, last]);

    expect(trapFocusKeyDown(tabEvent(true), container, checked)).toBe(true);
    expect(last.focus).toHaveBeenCalledOnce();
    expect(trapFocusKeyDown(tabEvent(), container, last)).toBe(true);
    expect(checked.focus).toHaveBeenCalledOnce();
  });

  it("wraps Tab from last focusable element back to first", () => {
    const first = fakeElement();
    const last = fakeElement();
    const container = fakeContainer([first, last]);
    const e = tabEvent(false);

    expect(trapFocusKeyDown(e, container, last)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(first.focus).toHaveBeenCalledTimes(1);
    expect(last.focus).not.toHaveBeenCalled();
  });

  it("wraps Shift+Tab from first focusable element back to last", () => {
    const first = fakeElement();
    const last = fakeElement();
    const container = fakeContainer([first, last]);
    const e = tabEvent(true);

    expect(trapFocusKeyDown(e, container, first)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(last.focus).toHaveBeenCalledTimes(1);
    expect(first.focus).not.toHaveBeenCalled();
  });

  it("pulls focus into the dialog if activeElement is outside", () => {
    const first = fakeElement();
    const last = fakeElement();
    const outside = fakeElement();
    const container = fakeContainer([first, last]);

    const forward = tabEvent(false);
    expect(trapFocusKeyDown(forward, container, outside)).toBe(true);
    expect(forward.preventDefault).toHaveBeenCalledTimes(1);
    expect(first.focus).toHaveBeenCalledTimes(1);

    const backward = tabEvent(true);
    expect(trapFocusKeyDown(backward, container, outside)).toBe(true);
    expect(backward.preventDefault).toHaveBeenCalledTimes(1);
    expect(last.focus).toHaveBeenCalledTimes(1);
  });

  it("lets Tab move naturally between interior elements and ignores non-Tab keys", () => {
    const first = fakeElement();
    const middle = fakeElement();
    const last = fakeElement();
    const container = fakeContainer([first, middle, last]);

    const e = tabEvent(false);
    expect(trapFocusKeyDown(e, container, first)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();

    const esc = { key: "Escape", shiftKey: false, preventDefault: vi.fn() };
    expect(trapFocusKeyDown(esc, container, first)).toBe(false);
    expect(esc.preventDefault).not.toHaveBeenCalled();
  });
});
