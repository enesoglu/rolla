/**
 * jsdom'suz bileşen testi için yardımcılar. Hook içermeyen bir bileşen düz
 * fonksiyon gibi çağrılınca React element ağacı döner; bu ağaçta host
 * element'leri (form, input, button...) bulup onClick/onSubmit gibi prop'ları
 * doğrudan çağırabiliyoruz — gerçek tarayıcı olayı yok, ama bağlantı gerçek.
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
   * Fonksiyon bileşenlerini çağırıp döndürdükleri ağacı da gez: birleşik bir
   * ekranın (GameScreen → LetterRing, AnswerForm ...) bütün host element'leri
   * tek seferde görünür. Bileşenler hook içermemeli; hook kullanan bir bileşen
   * düz çağrıda React hatası fırlatır — sessizce atlanmaz, yüksek sesle patlar.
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

/** Element'in düz metin içeriği (iç içe element'lerin metni dahil). */
export function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<ElementProps>(node)) return textOf(node.props.children);
  return "";
}

export function findOne(root: ReactNode, match: (el: TreeElement) => boolean): TreeElement {
  const found = findAll(root, match);
  if (found.length !== 1) {
    throw new Error(`tam olarak 1 element bekleniyordu, ${found.length} bulundu`);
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
    throw new Error(`<${String(el.type)}> üzerinde ${name} handler'ı yok`);
  }
  return fn as Handler;
}
