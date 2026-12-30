// Showing a view in the page, making its HTML on the server, and taking that HTML over.
import type { App, Snapshot } from "../app.ts";
import { adoptFrom, build, cursor, Mismatch, replays, type ServerDocument, serveWith, update } from "./drawing.ts";
import { rangeOf, removeRange, TEXT } from "./nodes.ts";
import { createScope, disposeOnError } from "./scope.ts";
import type { Rendered, View } from "./types.ts";
import { collectFiles, viewIn } from "./view.ts";

/** Puts a view at the end of `target`, which must be in the document. The returned function removes it. */
export function mount(app: App, view: Rendered | View, target: Element): () => void {
  assertConnected(target);
  const scope = createScope(app);
  const node = build(() => disposeOnError(scope, () => viewIn(view)(scope)));
  const range = rangeOf(node);
  update(() => target.append(node));
  return () => {
    scope.dispose();
    update(() => removeRange(range));
  };
}

/**
 * Takes over the HTML made by `telmajs/server`, using its elements as they are.
 * If `target` is empty, does the same as `mount`. If the HTML doesn't match the state, warns and builds it anew.
 */
export function hydrate(app: App, view: Rendered | View, target: Element): () => void {
  assertConnected(target);
  // Line breaks around the HTML in the page's template don't matter.
  for (const side of ["firstChild", "lastChild"] as const) {
    const node = target[side];
    if (node?.nodeType === TEXT && node.nodeValue!.trim() === "") node.remove();
  }
  if (!target.firstChild) return mount(app, view, target);
  try {
    return adopt(app, view, target.firstChild);
  } catch (error) {
    if (!(error instanceof Mismatch)) throw error;
    console.warn(
      `The HTML from the server did not match the state, so the page was built anew: ${error.message}. ` +
        "Check that the app starts from serverState(), that no scenario moves on as soon as it is restored, and that the nesting of elements is valid HTML",
    );
    target.replaceChildren();
    return mount(app, view, target);
  }
}

/** ref, autofocus and modal need elements that are in the document. */
function assertConnected(target: Element): void {
  if (!target.isConnected) throw new Error("Add the target element to the document before showing a view in it");
}

/** The id of the element that holds the state in the page. */
export const STATE_ID = "telma-state";

/** The state sent by `telmajs/server` together with the HTML. `undefined` if there is none. */
export function serverState(): Snapshot | undefined {
  const text = document.getElementById(STATE_ID)?.textContent;
  return text ? JSON.parse(text) : undefined;
}

/** Builds a view on the server. Adds the files whose views are in it to files. */
export function serve(app: App, view: Rendered | View, on: ServerDocument, files = new Set<string>()): Node {
  const scope = createScope(app);
  try {
    return collectFiles(files, () => serveWith(on, () => build(() => viewIn(view)(scope))));
  } finally {
    scope.dispose();
  }
}

/** Takes over a series of nodes from first to the last of its siblings. */
export function adopt(app: App, view: Rendered | View, first: Node | null): () => void {
  const scope = createScope(app);
  const range = disposeOnError(scope, () =>
    adoptFrom(first, () => {
      const adopted = rangeOf(build(() => viewIn(view)(scope)));
      if (cursor) throw new Mismatch("there are extra elements");
      return adopted;
    }),
  );
  update(() => {});
  for (const replay of replays.splice(0)) replay();
  return () => {
    scope.dispose();
    update(() => removeRange(range));
  };
}
