import type { App } from "./app.ts";
import type { Source } from "./define/source.ts";

/** How `syncUrl` scrolls and moves the focus after the page changes. */
export interface ScrollOptions<R> {
  /**
   * A selector of the element to focus after moving to another page, such as `main`. This lets people who use
   * a screen reader notice the change. Give the element `tabindex="-1"` so that it can be focused.
   * If the focus is already inside it, for example because of `autofocus`, the focus stays there.
   */
  focus?: string;
  /**
   * The page that is on the screen, or `null` while it is loading. Give it if pages are loaded after the URL
   * changes, so that scrolling waits for them. By default, `route`.
   */
  shown?: Source<R | null>;
}

export interface Scrolling {
  /** Tells that the browser has moved to another history entry, as the page may be the same as before. */
  moved(): void;
  stop(): void;
}

/** Where positions are kept while the page is reloaded or another site is open. */
const STORAGE = "telma-scroll";
/**
 * The name, in the state of a browser history entry, of the ID its position is kept under. The number that
 * `syncUrl` attaches won't do, as it starts again from 0 when a URL is typed into the address bar.
 */
const KEY = "telmaScroll";
/** Positions beyond this are forgotten, oldest first. */
const MAX_POSITIONS = 200;

/** Where the URL points to, split so that moving within a page can be told apart. */
export type Place = Pick<Location, "pathname" | "search" | "hash">;

/**
 * Scrolls to the right place after moving, which the browser does by itself only when it loads a whole page.
 * `isHere` tells whether a page is the one the URL points to, and is ready to be shown.
 */
export function keepScroll<R>(
  app: App,
  { focus, shown }: ScrollOptions<R> & { shown: Source<R | null> },
  isHere: (page: R) => boolean,
  placeOf: () => Place,
): Scrolling {
  const { history } = window;
  const positions = load();
  /** The history entry that was last scrolled to the right place. */
  let current: string | undefined;
  let before: Place | null = null;
  /** False from leaving a page until scrolling in the next. What is scrolled meanwhile isn't recorded. */
  let isSettled = false;
  /** Whether something else has been on the screen since, so that the position is lost even in the same entry. */
  let wasReplaced = false;
  let frame = 0;

  /** Waits for the URL and the screen to change. This is still before the browser draws the page. */
  function schedule(): void {
    isSettled = false;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(settle);
  }

  function settle(): void {
    const page = app.ask(shown);
    // If the URL is still to change, or to be put back, this is called again when it has.
    // While viewing the past, the URL stays, so pages other than the present one are left alone.
    if (page === null || !isHere(page as R)) return;

    const id: string | undefined = history.state?.[KEY];
    if (id === undefined || id !== current || wasReplaced) scroll(id);
    isSettled = true;
    wasReplaced = false;
  }

  function scroll(id: string | undefined): void {
    const { pathname, search, hash } = placeOf();
    const isFirst = before === null;
    const isNewPage = before !== null && before.pathname !== pathname;
    const isHashRemoved = !isNewPage && before?.search === search && before.hash !== "" && hash === "";
    before = { pathname, search, hash };

    if (isNewPage && focus !== undefined) {
      const element = document.querySelector<HTMLElement>(focus);
      if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });
    }
    // Moving to another page never glides, even if CSS says `scroll-behavior: smooth`.
    const behavior = isNewPage || isFirst ? "instant" : "auto";
    const saved = id === undefined ? undefined : positions.get(id);
    const target = headingOf(hash);
    if (saved !== undefined) scrollTo({ top: saved, behavior: "instant" });
    // When the app starts, the browser has already gone to the heading, unless the page was loaded only now.
    else if (target && (!isFirst || wasReplaced)) target.scrollIntoView({ behavior });
    else if (isNewPage || isHashRemoved) scrollTo({ top: 0, behavior });

    current = id ?? Math.random().toString(36).slice(2);
    if (id === undefined) history.replaceState({ ...history.state, [KEY]: current }, "");
    // Going back must find a position even if the reader never scrolls here.
    record();
  }

  function record(): void {
    positions.delete(current!); // To put it last
    positions.set(current!, window.scrollY);
  }

  const onScroll = () => {
    if (isSettled) record();
  };
  const takeOver = () => {
    history.scrollRestoration = "manual";
  };
  const handBack = () => {
    save(positions);
    // When the page is loaded again, the browser can go back to the position before any script runs.
    history.scrollRestoration = "auto";
  };

  takeOver();
  const first = app.ask(shown);
  /** Where the app started, if that page was on the screen from the beginning. */
  let start: Place | null = null;
  if (first === null || !isHere(first as R)) wasReplaced = true;
  else {
    const { pathname, search, hash } = placeOf();
    start = { pathname, search, hash };
  }
  schedule();
  const unsubscribe = app.subscribe(shown, () => {
    // Even if the reader is back in the same entry before the next frame, the position has been lost.
    wasReplaced = true;
    // Moving right after the start, before the first frame, is a move like any other.
    before ??= start;
    schedule();
  });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("pagehide", handBack);
  window.addEventListener("pageshow", takeOver);
  return {
    moved: schedule,
    stop() {
      cancelAnimationFrame(frame);
      unsubscribe();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", handBack);
      window.removeEventListener("pageshow", takeOver);
      handBack();
    },
  };
}

function headingOf(hash: string): Element | null {
  const id = hash.slice(1);
  if (id === "") return null;
  try {
    return document.getElementById(id) ?? document.getElementById(decodeURIComponent(id));
  } catch {
    return null; // Not a valid encoding, such as #100%
  }
}

function load(): Map<string, number> {
  try {
    return new Map(JSON.parse(sessionStorage.getItem(STORAGE) ?? "[]"));
  } catch {
    return new Map(); // The browser doesn't allow saving, or what was saved is broken
  }
}

function save(positions: Map<string, number>): void {
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify([...positions].slice(-MAX_POSITIONS)));
  } catch {
    // The browser doesn't allow saving. Positions are then kept only until the page is reloaded.
  }
}
