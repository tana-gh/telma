import { command, event, type Command, type EventMessage } from "../define/message.ts";
import { query } from "../define/query.ts";
import type { Source } from "../define/source.ts";
import { store, type Store } from "../define/store.ts";
import { ROUTING } from "../runtime/paths.ts";
import { createTable, type AnyPage, type RouteOptions, type Table } from "./table.ts";
import type { KnownPage, Page, PageArgs, PageExtra, RouteTree } from "./types.ts";

/** A page couldn't be shown because its view failed to load. */
export interface NavigateFailure<P> {
  /** The page that was asked for. */
  readonly page: P;
  /** Why its view couldn't be loaded. */
  readonly error: unknown;
}

/** What `defineRoutes` returns: the pages, their URLs, and the messages about moving between them. */
export interface Routes<T extends RouteTree> {
  readonly tree: T;
  /** The current page. `null` until the first one is decided. The URL follows it. */
  readonly current: Source<Page<T> | null>;
  /**
   * The page that was requested, while its view is being loaded or `redirect` says to wait. Until then the previous
   * page stays.
   */
  readonly loading: Source<Page<T> | null>;
  /** The page whose view couldn't be loaded. `null` again once another move begins. */
  readonly failed: Source<Page<T> | null>;
  /**
   * A request to move, made by a link or the back button. If scenarios that the move would end wait for it, they
   * decide; to move, they send `Navigate`. Otherwise the page changes.
   */
  readonly NavigateRequested: EventMessage<Page<T>>;
  /** Moves to a page without asking any scenario, even if its view isn't loaded yet; `goTo` waits for it. No lock refuses it. */
  readonly Navigate: Command<Page<T>>;
  /** Emitted after the page has changed and its view is loaded. */
  readonly Navigated: EventMessage<Page<T>>;
  /** Emitted when the view of a page couldn't be loaded. */
  readonly NavigateFailed: EventMessage<NavigateFailure<Page<T>>>;
  /** Makes a page, to send with `Navigate`. */
  readonly to: <N extends KnownPage<T>["name"]>(name: N, ...args: PageArgs<T, N>) => Page<T>;
  /** Makes a URL, for `href`. */
  readonly url: <N extends KnownPage<T>["name"]>(name: N, ...args: PageArgs<T, N>) => string;
  /** From a page to its URL. */
  readonly format: (page: Page<T>) => string;
  /** From a URL to its page. What is before the path is ignored, so the result is always a page of the app. */
  readonly parse: (url: URL | string) => Page<T>;
}

export interface RoutingState {
  page: AnyPage | null;
  loading: AnyPage | null;
  failed: AnyPage | null;
  /** Where to go once redirect no longer says to wait. */
  waiting: AnyPage | null;
}

/** What only the router uses. */
export interface Internals {
  readonly table: Table;
  readonly store: Store<RoutingState>;
  readonly SetLoading: Command<AnyPage | null>;
  readonly SetFailed: Command<AnyPage>;
  readonly SetWaiting: Command<AnyPage>;
  /** The page whose view is being loaded for a link or the back button. */
  readonly requested: Source<AnyPage | null>;
  readonly waiting: Source<AnyPage | null>;
}

const internals = new WeakMap<object, Internals>();
export const internalsOf = (routes: object): Internals => internals.get(routes)!;

/**
 * Defines the URLs of an app as a tree. Pages are the nodes without children, and are named by their place in the tree.
 * Parts of a path that start with `:` are params.
 *
 * What the pages show and do is given separately to `createRouter`, so that views and scenarios can use this.
 *
 * ```ts
 * export const routes = defineRoutes({
 *   path: "/",
 *   children: {
 *     home: { path: "" },
 *     articles: { path: "articles", children: { list: { path: "" }, detail: { path: ":id" } } },
 *   },
 * });
 *
 * routes.url("articles.detail", { id: "1" }); // "/articles/1"
 * ```
 */
export function defineRoutes<const T extends RouteTree>(tree: T, options: RouteOptions = {}): Routes<T> {
  const table = createTable(tree, options);
  const state = store(ROUTING, { state: { page: null, loading: null, failed: null, waiting: null } as RoutingState });
  // A saved page may no longer exist in the tree.
  const known = (page: AnyPage | null) => (page && table.isKnown(page) ? page : null);
  const pageOf = (name: string, params: AnyPage["params"] = {}, extra: Partial<PageExtra> = {}): AnyPage => ({
    name,
    params,
    query: extra.query ?? {},
    hash: extra.hash ?? "",
  });
  const routes = {
    tree,
    current: query(state, (s) => known(s.page)),
    loading: query(state, (s) => known(s.loading ?? s.waiting)),
    failed: query(state, (s) => known(s.failed)),
    NavigateRequested: event<AnyPage>("NavigateRequested"),
    Navigate: command("Navigate", state, (s, page: AnyPage) => {
      s.page = page;
      s.loading = null;
      s.failed = null;
      s.waiting = null;
    }),
    Navigated: event<AnyPage>("Navigated"),
    NavigateFailed: event<NavigateFailure<AnyPage>>("NavigateFailed"),
    to: pageOf,
    url: (name: string, params?: AnyPage["params"], extra?: Partial<PageExtra>) =>
      table.format(pageOf(name, params, extra)),
    format: table.format,
    parse: (url: URL | string) => table.parse(new URL(url, "http://localhost")),
  };
  internals.set(routes, {
    table,
    store: state,
    SetLoading: command("PageLoading", state, (s, page: AnyPage | null) => {
      s.loading = page;
      if (page) s.failed = null;
    }),
    SetFailed: command("PageFailed", state, (s, page: AnyPage) => {
      s.loading = null;
      s.failed = page;
      if (s.waiting && table.format(s.waiting) === table.format(page)) s.waiting = null;
    }),
    SetWaiting: command("PageWaiting", state, (s, page: AnyPage) => {
      s.waiting = page;
      s.loading = null;
      s.failed = null;
    }),
    requested: query(state, (s) => known(s.loading)),
    waiting: query(state, (s) => known(s.waiting)),
  });
  return routes as unknown as Routes<T>;
}
