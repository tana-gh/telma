import type { App } from "../app.ts";
import type { ScrollOptions } from "../scroll.ts";
import { follow } from "../url/follow.ts";
import { loadAhead } from "./ahead.ts";
import { isElsewhere } from "./leave.ts";
import { internalsOf } from "./routes.ts";
import { markSynced, pagesIn, reportFailure } from "./show.ts";
import type { AnyPage } from "./table.ts";

/** What to pass to `syncRoutes`. */
export interface SyncRoutesOptions {
  /** Scrolls the window after moving, as `scroll` of `syncUrl` does. `false` leaves it alone. By default, `true`. */
  scroll?: boolean | Pick<ScrollOptions<unknown>, "focus">;
  /**
   * Whether to load the view of a page when a link to it seems about to be followed: when the pointer or the focus stays
   * on it for a moment, or it is pressed. By default, `true`. `data-preload="false"` or `"true"` on a link, or on
   * something around it, comes before this. Browsers asked to save data never do it.
   */
  preload?: boolean;
}

/**
 * Keeps the current page and the URL in step, like `syncUrl`, for an app with a router.
 *
 * - The first page is the one of the URL that was opened, unless the app was restored on another one.
 * - When a link or the back button asks for a page, its view is loaded first, and then `NavigateRequested` is emitted.
 *   Until then the previous page goes on working. If loading fails, the app doesn't move, and the URL is put back.
 * - The address of a file, such as `/about.html`, becomes the URL of its page. Moving to a page with other HTML around
 *   it, from `templates/` of `telma({ pages })`, loads the whole page.
 * - Emits `Navigated` after each move, and `NavigateFailed` when a view couldn't be loaded.
 *
 * ```ts
 * const app = createApp({ root: App, router });
 * syncRoutes(app, { scroll: { focus: "main" } });
 * mount(app, <RouterView />, document.body);
 * ```
 */
export function syncRoutes(app: App, { scroll = true, preload = true }: SyncRoutesOptions = {}): () => void {
  const pages = pagesIn(app, "syncRoutes");
  markSynced(app);
  const { load, isReady } = pages;
  const { current, NavigateRequested, Navigated, parse, format } = pages.routes;
  const { table, SetLoading, requested: loading } = internalsOf(pages.routes);
  let isStopped = false;

  const setLoading = (page: AnyPage | null) => {
    if (page || app.ask(loading)) app.trySend(SetLoading, page);
  };
  const isSame = (a: AnyPage | null, b: AnyPage | null) =>
    a === b || (a !== null && b !== null && format(a as never) === format(b as never));

  /** The page whose view is really being loaded. */
  let underway: AnyPage | null = null;
  const isWaiting = (page: AnyPage | null) =>
    !isStopped && app.viewing === null && isSame(app.ask(loading) as AnyPage | null, page);
  /** Clears `loading` if nothing is, as when the state was saved while loading, or the past was viewed when it ended. */
  function clearLoading(): void {
    if (!isStopped && app.viewing === null && !isWaiting(underway)) setLoading(null);
  }
  clearLoading();

  const resolve = (page: AnyPage) => pages.resolve(page, app.ask);
  /** Loads what following a link to a page would show. redirect may lead elsewhere by the time it is loaded. */
  const loadFor = (page: AnyPage): Promise<void> | undefined => load(resolve(page) ?? page)?.then(() => loadFor(page));

  /** Whether going to a page loads a new document, which then loads the view. */
  const leadsElsewhere = (page: AnyPage) => isElsewhere(format((resolve(page) ?? page) as never));

  function prepare(page: AnyPage): Promise<void> | undefined {
    const ready = leadsElsewhere(page) ? undefined : loadFor(page);
    underway = ready ? page : null;
    setLoading(underway);
    if (!ready) return undefined;
    const settled = ready.then(
      () => {
        if (underway === page) underway = null;
      },
      (error) => {
        if (underway === page) underway = null;
        if (isWaiting(page)) reportFailure(app, pages, page, error);
        throw error;
      },
    );
    // One step after the page is requested, so that a goTo waiting for this sees whether the request was granted.
    void settled
      .then(
        () => {},
        () => {},
      )
      .then(clearLoading);
    return settled;
  }

  // The host answers to the address of a file too, but the page has one URL.
  const tidied = table.tidy(new URL(location.href));
  if (tidied !== null) history.replaceState(history.state, "", tidied + location.search + location.hash);

  const { stop, moved } = follow<any>(
    app,
    { route: current, request: NavigateRequested, parse, format, scroll },
    {
      prepare: prepare as never,
      isReady,
      isInside: table.isInside,
      isHeading: table.isHeading,
      placeOf: table.placeOf,
      resolve: resolve as never,
      isElsewhere,
    },
  );

  let last = app.ask(current) as AnyPage | null;
  let isLeaving = false;
  /** Tells once the page is on the screen. What failed is told by RouterView. */
  function announce(page: AnyPage, isMove: boolean): void {
    const isCurrent = () => !isStopped && app.viewing === null && isSame(app.ask(current) as AnyPage | null, page);
    // Nothing can be sent while others are being told of the change.
    const ready = load(page) ?? Promise.resolve();
    ready.then(
      () => {
        if (!isCurrent()) return;
        moved();
        if (isMove) app.emit(Navigated, page as never);
      },
      () => {},
    );
  }
  if (last && !isReady(last)) announce(last, false);
  const unsubscribe = app.subscribe(current, (page) => {
    if (app.viewing !== null || isSame(page as AnyPage | null, last)) return;
    const isMove = last !== null;
    last = page as AnyPage | null;
    isLeaving ||= last !== null && isElsewhere(format(last as never));
    // The new document tells of the move instead.
    if (last && !isLeaving) announce(last, isMove);
  });
  const stopAhead = loadAhead(table.isInside, preload, (url) => {
    // Links do nothing while viewing the past.
    if (app.viewing !== null) return;
    // If it fails, or redirect raises an error, following the link tries again.
    (async () => {
      const page = table.parse(url);
      if (!leadsElsewhere(page)) await loadFor(page);
    })().catch(() => {});
  });

  const stopClearing = app.onCommit(() => {
    // Nothing can be sent while others are being told of the change.
    if (app.viewing === null && !isWaiting(underway) && app.ask(loading)) queueMicrotask(clearLoading);
  });

  return () => {
    isStopped = true;
    unsubscribe();
    stopClearing();
    stopAhead();
    stop();
  };
}
