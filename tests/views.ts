// A small app shared by tests of views, and showing views in the page.
import { afterEach } from "vitest";
import { command, createApp, event, query, scenario, store, when } from "telmajs";
import type { Rendered } from "telmajs/dom";
import { mount } from "./mount.ts";

export const Data = store("data", { state: { n: 0, on: false, text: "", rows: [1, 2] } });
export const Root = store("root", { children: [Data] });
export const Add = command("Add", Data, (s) => {
  s.n += 1;
});
export const Set = command("Set", Data, (s, change: Partial<typeof Data.initial>) => {
  Object.assign(s, change);
});
export const AddPressed = event("AddPressed");
export const Changed = event<Partial<typeof Data.initial>>("Changed");
/** Applies what the user does on the page directly to the state. */
export const editing = scenario<{ ready: {} }>("editing", Data, "ready", {
  ready: () => [
    when(AddPressed).do(($) => $.sendOrSkip(Add)),
    when(Changed).do(($, change) => $.sendOrSkip(Set, change)),
  ],
});
export const double = query(Data, (s) => s.n * 2);

const MARKERS = /<!--.*?-->/g;
export const visible = (root: Element) => root.innerHTML.replace(MARKERS, "");

let undo = () => {};
/** Removes what was shown last and ends its app. Done after each test anyway. */
export function cleanup(): void {
  undo();
  undo = () => {};
}
afterEach(cleanup);

export function show(rendered: Rendered, options: Partial<Parameters<typeof createApp>[0]> = {}) {
  const app = createApp({ root: Root, scenarios: options.root ? [] : [editing], ...options });
  const unmount = mount(app, rendered, document.body);
  undo = () => (unmount(), app.dispose());
  return { app, root: document.body.lastElementChild as HTMLElement };
}

/** Tells what kinds of changes were made to the elements in root since the last call. */
export function changesIn(root: Element): () => string[] {
  const observer = new MutationObserver(() => {});
  observer.observe(root, { childList: true, characterData: true, attributes: true, subtree: true });
  return () => observer.takeRecords().map((record) => record.type);
}
