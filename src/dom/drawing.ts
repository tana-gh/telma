// What is going on while views are drawn. Every other file here reads it, so it is kept in this one place.
import { type App, reportTo } from "../app.ts";
import type { Ask } from "../define/source.ts";

//
// On the server, the same code builds a simple tree instead of the DOM, and that becomes the HTML.
// Everything whose nodes may vary is put between the comments "[" and "]". In the browser, the same code
// then runs again, and picks up the existing nodes in the same order instead of creating them.

/** What the server needs in place of document. */
export interface ServerDocument extends Pick<Document, "createComment" | "createTextNode" | "createDocumentFragment"> {
  /** Turns static HTML into nodes. Called each time the template is used. */
  build(html: string, fragment: boolean): Node;
}

// Only the functions below change these. If an app never takes over HTML, the bundler can see that and drop that code.

/** Set while building on the server. */
export let serving: ServerDocument | null = null;
/** Whether existing HTML is being taken over. */
export let adopting = false;
/** While adopting, the next node to pick up. */
export let cursor: Node | null = null;
/** The radio buttons chosen before startup. Matching one to the state deselects the others, so look at all of them first. */
export let chosenRadios: ReadonlySet<Element> = new Set();
/** What the user did before startup, passed to the event handlers once everything is connected. */
export let replays: (() => void)[] = [];
/** The ask of the computation in progress. Whatever is read through it is tracked. */
export let tracking: Ask | null = null;
/** How deep we are in building views. */
export let building = 0;
/** How deep we are in updating the DOM. Events during this (such as blur caused by a removal) aren't user actions. */
export let updating = 0;
/** What to do once the element is in the document. */
export let whenConnected: { app: App; element: Element; run: () => void }[] = [];

export function serveWith<T>(on: ServerDocument, body: () => T): T {
  serving = on;
  try {
    return body();
  } finally {
    serving = null;
    whenConnected = [];
  }
}

/** Has body pick up the nodes from first on. If it fails, forgets what it was going to do afterwards. */
export function adoptFrom<T>(first: Node | null, body: () => T): T {
  adopting = true;
  cursor = first;
  chosenRadios = new Set(first?.parentElement?.querySelectorAll("input[type=radio]:checked"));
  try {
    return body();
  } catch (error) {
    whenConnected = [];
    replays = [];
    throw error;
  } finally {
    adopting = false;
    cursor = null;
    chosenRadios = new Set();
  }
}

export function moveCursor(next: Node | null): void {
  cursor = next;
}

/** Tracks what body reads. */
export function trackWith<T>(ask: Ask, body: () => T): T {
  const previous = tracking;
  tracking = ask;
  try {
    return body();
  } finally {
    tracking = previous;
  }
}

/** The existing HTML isn't what the current state would give. */
export class Mismatch extends Error {}

export const UNTRACKED =
  "Read state inside {} in JSX or inside an event handler. A value read here will not follow later changes. " +
  "To hand it to another view, pass () => value instead of the value";

/** A function passed by For, Show and Switch that reads the current value. */
export const accessor =
  <T>(read: () => T) =>
  (): T => {
    if (building > 0 && !tracking) throw new Error(UNTRACKED);
    return read();
  };

export function build<T>(body: () => T): T {
  building++;
  try {
    return body();
  } finally {
    building--;
  }
}

export function update(body: () => void): void {
  updating++;
  try {
    body();
    // While still being built, the element isn't in the document yet.
    if (updating === 1 && building === 0) {
      const tasks = whenConnected;
      whenConnected = [];
      for (const { app, element, run } of tasks) {
        if (!element.isConnected) continue;
        try {
          run();
        } catch (error) {
          // The elements are already shown, so do the rest.
          reportTo(app, error);
        }
      }
    }
  } finally {
    updating--;
  }
}
