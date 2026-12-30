// Attributes that include {...value}, for which what to do is only known at runtime.
import { attr, className, on, setAttr } from "./attributes.ts";
import { adopting, serving } from "./drawing.ts";
import { focus, modal, reference } from "./elements.ts";
import { control, select } from "./inputs.ts";
import { isMark, make } from "./nodes.ts";
import { insert } from "./template.ts";
import type { Scope } from "./types.ts";

/** Marks children that came from {...value}, to tell them apart from those written inside the element. */
const SPREAD = "[children";

/** A fixed value is written after the spread. The value itself is in the HTML. */
export const asWritten = Symbol("asWritten");

/** Sets attributes that include {...value} together. What is written later wins, and undefined counts as not given. */
export function attributes(scope: Scope, element: HTMLElement, parts: readonly (object | null | undefined)[]): void {
  const merged = new Map<string, any>();
  for (const part of parts) {
    for (const [name, value] of Object.entries(part ?? {})) {
      if (value !== undefined) merged.set(name, value);
    }
  }
  const tag = element.localName;
  const last: (() => void)[] = [];
  for (const [name, value] of merged) {
    if (value === asWritten) continue;
    const compute = typeof value === "function" ? value : () => value;
    if (/^on[A-Z]/.test(name)) {
      if (value !== null) on(element, name.slice(2).toLowerCase() as keyof HTMLElementEventMap, value);
    } else if (name === "children") {
      if (adopting && isMark(element.firstChild, SPREAD)) {
        insert(scope, element.firstChild, value);
        continue;
      }
      if (element.firstChild) continue; // Use the children written inside the element.
      const marker = make().createComment("");
      element.append(marker);
      insert(scope, marker, value);
      if (serving) element.firstChild!.nodeValue = SPREAD;
    } else if (name === "ref") {
      if (value) last.push(() => reference(scope, element, value));
    } else if (name === "autofocus") {
      if (value) focus(scope, element);
    } else if (name === "modal" && tag === "dialog") {
      if (value) modal(scope, element as HTMLDialogElement);
    } else if (name === "value" && tag === "select") {
      last.push(() => select(scope, element as HTMLSelectElement, compute));
    } else if (
      (name === "value" && (tag === "input" || tag === "textarea")) ||
      (name === "checked" && tag === "input") ||
      (name === "open" && tag === "details")
    ) {
      const syncOn = name === "open" ? "toggle" : name === "value" && merged.get("onInput") ? "input" : "change";
      last.push(() => control(scope, element, name, compute, syncOn));
    } else if (name === "class") className(scope, element, value);
    else if (typeof value === "function") attr(scope, element, name, value);
    else setAttr(element, name, value);
  }
  for (const run of last) run();
}
