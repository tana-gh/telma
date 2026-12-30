// Attributes, classes and event handlers.
import type { Ask } from "../define/source.ts";
import type { Classes } from "../jsx-runtime.ts";
import { adopting, serving, updating } from "./drawing.ts";
import type { Scope } from "./types.ts";

export function setAttr(element: Element, name: string, value: unknown): void {
  if (typeof value === "function" || (typeof value === "object" && value !== null)) {
    throw new Error(`Attribute ${name} has a value that cannot be set. Did you forget ask() or ()?`);
  }
  if (name === "readonly") {
    setReadonly(element, { given: value !== null && value !== undefined && value !== false });
    return;
  }
  // For aria-*, false doesn't mean "no attribute" but the value "false".
  const actual = name.startsWith("aria-") && typeof value === "boolean" ? String(value) : value;
  if (actual === null || actual === undefined || actual === false) {
    element.removeAttribute(name);
    return;
  }
  const text = actual === true ? "" : String(actual);
  // Setting even the same src makes some browsers load an <iframe> from the server's HTML again.
  if (adopting && element.getAttribute(name) === text) return;
  element.setAttribute(name, text);
}

export function attr(scope: Scope, element: Element, name: string, compute: (ask: Ask) => unknown): void {
  scope.watch(compute, (value) => setAttr(element, name, value));
}

export function on<K extends keyof HTMLElementEventMap>(
  element: Element,
  type: K,
  handle: (event: HTMLElementEventMap[K]) => void,
): void {
  element.addEventListener(type, (event) => {
    if (updating === 0 && !ownEvents.has(event)) handle(event as HTMLElementEventMap[K]);
  });
}

/** An event that arrives later because a value was changed to match the state. Not a user action. */
export const ownEvents = new WeakSet<Event>();

/** Joins a list of classes into one string. Returns null if there are none. */
function classOf(value: Classes): string | null {
  if (typeof value === "function") return classOf(value());
  if (typeof value !== "object" || value === null) return value || null;
  const names = Array.isArray(value)
    ? value.map(classOf).filter((name) => name !== null)
    : Object.entries(value).flatMap(([name, enabled]) => (enabled ? [name] : []));
  return names.join(" ") || null;
}

const hasFunction = (value: unknown): boolean =>
  typeof value === "function" || (Array.isArray(value) && value.some(hasFunction));

/** Sets class. Follows changes only if it contains a function. */
export function className(scope: Scope, element: Element, value: Classes): void {
  if (hasFunction(value)) attr(scope, element, "class", () => classOf(value));
  else setAttr(element, "class", classOf(value));
}

/**
 * The value of readonly in HTML from the server when only the bound target refuses input. The view itself didn't say
 * so.
 */
const REFUSED = "bind";

/** Why an input is readonly. given is what the view says; refused means the bound target isn't accepting input. */
const readonlys = new WeakMap<Element, { given: boolean; refused: boolean }>();

export function setReadonly(element: Element, change: { given: boolean } | { refused: boolean }): void {
  const before = readonlys.get(element) ?? {
    given: element.hasAttribute("readonly") && element.getAttribute("readonly") !== REFUSED,
    refused: false,
  };
  const next = { ...before, ...change };
  readonlys.set(element, next);
  element.toggleAttribute("readonly", next.given || next.refused);
  // Leave a note for the browser, so that it isn't mistaken for what the view says.
  if (serving && next.refused && !next.given) element.setAttribute("readonly", REFUSED);
}
