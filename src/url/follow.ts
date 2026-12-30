// Following the URL: what syncUrl and syncRoutes have in common.
import { lastEntryOf, reportTo, type App } from "../app.ts";
import type { Args } from "../define/message.ts";
import { keepScroll, type Place } from "../scroll.ts";
import type { UrlOptions } from "../url.ts";
import { insideLinkAt } from "./link.ts";

/** What only the router needs. */
interface Hooks<R> {
  /**
   * What to finish before requesting a page. Until then the page stays as it is. `undefined` if there is nothing.
   * If it fails, the page isn't requested.
   */
  prepare?: (route: R) => Promise<void> | undefined;
  /** Whether the page can be shown already. Scrolling waits for it, until `moved` is called. */
  isReady?: (route: R) => boolean;
  /** Whether a link is to somewhere in the app. */
  isInside?: (url: URL) => boolean;
  /** Whether a link is to a heading of the page that the URL points to. The browser goes there by itself. */
  isHeading?: (url: URL) => boolean;
  placeOf?: () => Place;
  /** Where someone who goes to a page is sent. `null` if that isn't known yet. */
  resolve?: (route: R) => R | null;
  /** Whether the page at a URL can only be shown by loading a new document. */
  isElsewhere?: (path: string) => boolean;
}

const isHeadingHere = ({ pathname, search, hash }: URL): boolean =>
  hash !== "" && pathname === location.pathname && search === location.search;

/** A number attached to each browser history entry, used to work out how far to go back. */
const KEY = "telma";

/** How long a move in the browser history may take, in ms. */
const PATIENCE = 1000;

export function follow<R>(
  app: App,
  { route, request, parse, format, scroll = false }: UrlOptions<R>,
  {
    prepare,
    isReady = () => true,
    isInside = () => true,
    isHeading = isHeadingHere,
    placeOf = () => location,
    resolve,
    isElsewhere = () => false,
  }: Hooks<R> = {},
): { stop: () => void; moved: () => void } {
  const { history, location } = window;
  let index: number = history.state?.[KEY] ?? 0;
  /** Waiting for a back or forward that we started. The browser moves later, asynchronously. */
  let moving = false;
  /** While a request is being emitted. The URL isn't changed until the outcome is known. */
  let requesting = false;
  /** The destination that was declined. */
  let refused: { index: number; path: string } | null = null;
  let seen = lastEntryOf(app)?.seq;
  /** The latest move whose page is being prepared. A later one takes its place. */
  let preparing: object | null = null;
  /** While preparing after the browser has moved: the entry of the page that is still shown, and its path. */
  let home: { index: number; path: string | null } | null = null;

  /** The URL of a page as the browser writes it, since format may leave characters such as spaces as they are. */
  function pathOf(page: R): string {
    const { pathname, search, hash } = new URL(format(page), location.origin);
    return pathname + search + hash;
  }
  const here = () => pathOf(parse(new URL(location.href)));
  const wanted = (): string | null => {
    const current = app.ask(route);
    return current === null ? null : pathOf(current);
  };
  const stateWith = (at: number) => ({ ...history.state, [KEY]: at });

  const emit = (url: string) => app.emit(request, ...([parse(new URL(url))] as unknown as Args<R>));

  /** Requests that the page follow to where the browser has already gone. */
  function requestHere(): void {
    requesting = true;
    try {
      emit(location.href);
    } finally {
      requesting = false;
      seen = lastEntryOf(app)?.seq;
    }
  }

  let checking: ReturnType<typeof setTimeout> | undefined;
  /** Ends a move that we started. */
  function arrived(): void {
    clearTimeout(checking);
    moving = false;
    sync();
    scrolling?.moved();
  }

  function go(to: number): void {
    moving = true;
    history.go(to - index);
    // If the user goes back and forward at the same moment, Firefox may ignore this, and also when it is tried again.
    // Then set the URL from where the browser is, though that removes the entries after it.
    clearTimeout(checking);
    checking = setTimeout(() => {
      index = history.state?.[KEY] ?? index;
      refused = null;
      arrived();
    }, PATIENCE);
  }

  /** The page that a new document is being loaded for. From then on, only that can show any page, even if it is stopped. */
  let leaving: string | null = null;

  /** Sets the URL of this entry, or loads the page in its place. */
  function replaceWith(path: string): void {
    if (isElsewhere(path)) {
      leaving = path;
      location.replace(path);
    } else history.replaceState(stateWith(index), "", path);
  }

  /** Makes the URL match the page. */
  function sync(): void {
    // Viewing the past happens only inside the app, so it isn't recorded in the browser history.
    if (moving || requesting || app.viewing !== null) return;
    const path = wanted();
    if (leaving !== null) {
      // Asking again at every change of the state would start the loading over.
      if (path === null || path === leaving) return;
      leaving = path;
      const { pathname, search } = new URL(path, location.origin);
      if (pathname === location.pathname && search === location.search) {
        // A different part after # alone wouldn't load anything.
        history.replaceState(stateWith(index), "", path);
        location.reload();
      } else location.assign(path);
      return;
    }
    if (preparing) {
      // Until it is ready, the URL may be ahead of the page.
      if (home ? path === home.path : path === here()) return;
      // The app has moved by itself in the meantime.
      preparing = null;
    }
    if (home) {
      const { index: to, path: from } = home;
      home = null;
      if (path === from && path !== here()) {
        go(to);
        return;
      }
    }
    if (path === here()) undecided = false;
    if (path === null || path === here()) return;
    if (refused?.path === path) {
      const { index: to } = refused;
      refused = null;
      go(to);
      return;
    }
    refused = null;
    if (undecided) {
      // No page was shown at this URL, so there is nothing to go back to.
      undecided = false;
      replaceWith(path);
      return;
    }
    if (isElsewhere(path)) {
      leaving = path;
      location.assign(path);
      return;
    }
    index += 1;
    history.pushState({ [KEY]: index }, "", path);
  }

  /**
   * Has the page of a URL prepared, and then calls request. leave is called instead if preparing fails,
   * if redirect raises an error, or if the past is being viewed by then.
   */
  function whenReady(url: string, request: () => void, leave: () => void): void {
    preparing = null;
    // What prepare sends must not put the URL back.
    requesting = true;
    let ready: Promise<void> | undefined;
    let isBroken = false;
    try {
      ready = prepare?.(parse(new URL(url)));
    } catch (error) {
      isBroken = true;
      reportTo(app, error);
    } finally {
      requesting = false;
      seen = lastEntryOf(app)?.seq;
    }
    if (isBroken) {
      leave();
      return;
    }
    if (!ready) {
      request();
      return;
    }
    const own = (preparing = {});
    const finish = (next: () => void) => () => {
      if (preparing !== own) return;
      preparing = null;
      next();
    };
    ready.then(
      finish(() => (app.viewing === null ? request() : leave())),
      finish(leave),
    );
  }

  function onCommit(): void {
    const last = lastEntryOf(app);
    if (last && last.seq !== seen) {
      seen = last.seq;
      // Once there is a new request, the destination declined earlier no longer matters.
      if (!requesting && last.messages.some((m) => m.name === request.name)) refused = null;
    }
    sync();
  }

  function onPopState(event: PopStateEvent): void {
    if (leaving !== null) {
      location.reload();
      return;
    }
    let to: number | undefined = event.state?.[KEY];
    if (to === undefined) {
      // An entry the browser added, for example when the part after # was changed in the address bar.
      to = index + 1;
      history.replaceState(stateWith(to), "");
    }
    if (moving) {
      index = to;
      arrived();
      return;
    }

    // While viewing the past, decline even if the page shown is the destination, as it may not be the current page.
    const viewing = app.viewing !== null;
    const path = here();
    const from = home?.index ?? index;
    index = to;
    const decline = () => {
      home = null;
      refused = viewing ? null : { index: to, path };
      go(from);
    };
    const settle = () => {
      const now = wanted();
      if (path !== now) {
        const sentTo = resolve?.(parse(new URL(location.href))) ?? null;
        if (sentTo === null || pathOf(sentTo) !== now) {
          decline();
          return;
        }
        // It was granted, but led elsewhere.
        if (now !== null) replaceWith(now);
      }
      home = null;
      refused = null;
      scrolling?.moved();
    };
    if (viewing) decline();
    else if (path === wanted()) {
      preparing = null;
      settle();
    } else {
      home = { index: from, path: wanted() };
      whenReady(
        location.href,
        () => {
          requestHere();
          settle();
        },
        decline,
      );
    }
  }

  function onClick(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const to = insideLinkAt(event.target, isInside)?.to;
    if (!to) return;
    if (isHeading(to)) return;
    // This document no longer follows the page. If loading the new one was stopped, links lead out of it by themselves.
    if (leaving !== null) return;
    event.preventDefault();
    if (app.viewing !== null) return;
    whenReady(
      to.href,
      () => emit(to.href),
      () => sync(),
    );
  }

  /** The browser may bring this document back as it was when it was left for another one. */
  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted && leaving !== null) location.reload();
  }

  history.replaceState(stateWith(index), "");
  if (here() !== wanted()) {
    requestHere();
    const path = wanted();
    if (path !== null && path !== here()) replaceWith(path);
  }
  /** Whether the first page is still to be decided, as when redirect says to wait. */
  let undecided = resolve !== undefined && wanted() === null;
  const stop = app.onCommit(onCommit);
  const scrolling = scroll
    ? keepScroll(
        app,
        { shown: route, ...(scroll === true ? {} : scroll) },
        (page: R) => pathOf(page) === here() && isReady(page),
        placeOf,
      )
    : null;
  window.addEventListener("popstate", onPopState);
  document.addEventListener("click", onClick);
  window.addEventListener("pageshow", onPageShow);
  return {
    moved: () => scrolling?.moved(),
    stop() {
      preparing = null;
      clearTimeout(checking);
      stop();
      scrolling?.stop();
      document.removeEventListener("click", onClick);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
    },
  };
}
