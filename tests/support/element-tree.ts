/**
 * Helpers for hook-free component tests without jsdom. Calling a hook-free
 * component as a plain function returns a React element tree; we can locate
 * host elements (form, input, button...) and invoke props like onClick/onSubmit
 * directly — no real browser events, but real wiring.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";

export type ElementProps = {
  children?: ReactNode;
  type?: string;
  className?: string;
  [prop: string]: unknown;
};
export type TreeElement = ReactElement<ElementProps>;
export type Handler = (event?: unknown) => unknown;

export type FindOptions = {
  /**
   * Call function components and walk the trees they return as well: all host
   * elements of a composed screen (GameScreen -> LetterRing, AnswerForm ...)
   * become visible at once. Components must not use hooks; calling a hook
   * component directly throws a React error — failing loudly rather than
   * skipping silently.
   */
  expand?: boolean;
};

export function findAll(
  root: ReactNode,
  match: (el: TreeElement) => boolean,
  { expand = false }: FindOptions = {},
): TreeElement[] {
  const found: TreeElement[] = [];

  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isValidElement<ElementProps>(node)) return;

    if (expand && typeof node.type === "function") {
      visit((node.type as (props: unknown) => ReactNode)(node.props));
      return;
    }

    if (match(node)) found.push(node);
    visit(node.props.children);
  };

  visit(root);
  return found;
}

/** Plain text content of an element (including nested elements). */
export function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<ElementProps>(node)) return textOf(node.props.children);
  return "";
}

export function findOne(root: ReactNode, match: (el: TreeElement) => boolean): TreeElement {
  const found = findAll(root, match);
  if (found.length !== 1) {
    throw new Error(`Expected exactly 1 element, found ${found.length}`);
  }
  return found[0];
}

export function byTag(tag: string): (el: TreeElement) => boolean {
  return (el) => el.type === tag;
}

export function buttonLabelled(label: string): (el: TreeElement) => boolean {
  return (el) => el.type === "button" && textOf(el.props.children).trim() === label;
}

export function handler(el: TreeElement, name: string): Handler {
  const fn = el.props[name];
  if (typeof fn !== "function") {
    throw new Error(`No ${name} handler on <${String(el.type)}>`);
  }
  return fn as Handler;
}
