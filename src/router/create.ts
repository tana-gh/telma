import { callEach, type CallEach } from "../define/call.ts";
import type { Command, EventMessage } from "../define/message.ts";
import { query } from "../define/query.ts";
import type { Router } from "../define/router.ts";
import type { Ask } from "../define/source.ts";
import { end, type End, type Start } from "../define/step.ts";
import { scenario, type Scenario } from "../define/scenario.ts";
import type { Store } from "../define/store.ts";
import { when } from "../define/wait.ts";
import { drawings } from "../dom/hot.ts";
import type { Rendered } from "../dom/types.ts";
import { childPath, encodeKey, isWithin, itemPath, ROUTER } from "../runtime/paths.ts";
import { goTo } from "./go.ts";
import { internalsOf, type Routes, type RoutingState } from "./routes.ts";
import type { AnyPage, Level } from "./table.ts";
import type { Contents, Page, PageView, RouteTree } from "./types.ts";

type Component = (props: {}) => Rendered;

/** What belongs to a node, without the types that depend on the tree. */
interface Entry {
  readonly view?: PageView;
  readonly scenarios?: readonly Scenario<any>[];
  readonly redirect?: (ask: Ask, page: AnyPage) => AnyPage | "wait" | null;
  readonly children?: Readonly<Record<string, Entry>>;
  readonly paths?: () => readonly AnyPage["params"][] | Promise<readonly AnyPage["params"][]>;
}

/** What views and the syncing with the URL need. */
export interface Pages {
  readonly routes: Routes<RouteTree>;
  readonly missing: Component;
  /** The view of a node: `undefined` if it isn't loaded yet, and `null` if it has none. */
  readonly viewOf: (node: string) => Component | null | undefined;
  readonly isReady: (page: AnyPage) => boolean;
  /** Loads the views a page needs. `undefined` if they are all here. */
  readonly load: (page: AnyPage) => Promise<void> | undefined;
  /** Where redirect sends someone who goes to a page. `null` if it says to wait. */
  readonly resolve: (page: AnyPage, ask: Ask) => AnyPage | null;
}

/** How often one move can be redirected. */
const MAX_REDIRECTS = 20;

const made = new WeakMap<Router, Pages>();
export const pagesOf = (router: Router): Pages => made.get(router)!;

/**
 * Gives the pages of `defineRoutes` their views and scenarios. Pass the result to `createApp` as `router`.
 *
 * - `view` of a page may be a function that imports it. It is then loaded when the page is first needed.
 * - `scenarios` run only while the page is at that node or below it. Those at the top run on every page.
 * - `redirect` of a node can send people elsewhere before a page there is shown.
 * - `missing` is shown for URLs that fit no page.
 *
 * ```ts
 * export const router = createRouter(routes, {
 *   view: Layout,
 *   scenarios: [session],
 *   missing: NotFound,
 *   children: {
 *     home: { view: () => import("./home.tsx") },
 *     articles: {
 *       children: {
 *         list: { view: () => import("./list.tsx") },
 *         detail: { view: () => import("./detail.tsx"), scenarios: [editing] },
 *       },
 *     },
 *   },
 * });
 * ```
 */
export function createRouter<T extends RouteTree>(
  routes: Routes<T>,
  contents: Contents<T, {}, T> & {
    /** The view for URLs that fit no page. It is shown inside the view at the top. */
    readonly missing: (props: {}) => Rendered;
  },
): Router {
  const { table, store, requested, waiting, SetFailed, SetWaiting } = internalsOf(routes);
  const { levelsOf, format } = table;
  const entries = new Map<string, Entry>();
  /** The node that each scenario belongs to, by the scenario's name. */
  const nodes = new Map<string, string>();
  const visit = (entry: Entry, node: string) => {
    entries.set(node, entry);
    for (const { name } of entry.scenarios ?? []) {
      if (nodes.has(name)) {
        throw new Error(`Scenario "${name}" is listed twice in the router. List it once, at a node above both`);
      }
      nodes.set(name, node);
    }
    for (const [name, child] of Object.entries(entry.children ?? {})) visit(child, node ? `${node}.${name}` : name);
  };
  visit(contents as Entry, "");

  // ---- Scenarios ----

  const levelAt = (page: AnyPage | null, node: string): Level | undefined =>
    levelsOf(page).find((level) => level.node === node);

  const calls = [...entries].flatMap(([node, { scenarios = [] }]) =>
    scenarios.map((one): CallEach => {
      const items = query(store, ({ page }: RoutingState) => {
        const level = levelAt(page, node);
        return level ? [level] : [];
      });
      const how = { key: (level: Level) => level.key, input: (level: Level) => level.params };
      return { ...callEach(one, items, how), isPage: true };
    }),
  );
  const scenarios = new WeakMap<Store<any>, Scenario<any>>();
  const { NavigateRequested, Navigate, NavigateFailed } = routes;

  type Waiting = { waiting: Start<{ page: AnyPage }>; done: End };
  /** Goes to the page that redirect said to wait for, once it no longer does. */
  const waitingIn = (root: Store<any>) =>
    callEach(
      scenario<Waiting>("@waiting", root, "waiting", {
        waiting: ({ page }) => [
          goTo(page as Page, {
            ok: ($) => $.to("done"),
            fail: ($, error) =>
              $.send(SetFailed, page)
                .emit(NavigateFailed as EventMessage<unknown>, { page, error })
                .to("done"),
          }),
        ],
        done: end,
      }),
      query(store, (_, ask) => {
        const page = ask(waiting);
        return page ? [page] : [];
      }),
      { key: format, input: (page) => ({ page }) },
    );

  function scenarioFor(root: Store<any>): Scenario<any> {
    let found = scenarios.get(root);
    if (!found) {
      const held = redirects ? [waitingIn(root)] : [];
      found = scenario<{ running: {} }>(ROUTER, root, "running", {
        running: () => [
          when(NavigateRequested).do(($, page) => $.sendOrSkip(Navigate as Command<{}>, page)),
          ...calls,
          ...held,
        ],
      });
      scenarios.set(root, found);
    }
    return found;
  }

  function isEnding(path: string, from: unknown, to: unknown): boolean {
    for (const [name, node] of nodes) {
      const now = levelAt(from as AnyPage | null, node);
      if (!now || !isWithin(itemPath(childPath(ROUTER, name), encodeKey(now.key)), path)) continue;
      return levelAt(to as AnyPage, node)?.key !== now.key;
    }
    return false;
  }

  // ---- Redirects ----

  const redirects = [...entries.values()].some(({ redirect }) => redirect);

  function resolve(page: AnyPage, ask: Ask): AnyPage | null {
    if (!redirects) return page;
    let now = page;
    for (let count = 0; count < MAX_REDIRECTS; count++) {
      let next: AnyPage | null = null;
      for (const { node } of levelsOf(now)) {
        const to = entries.get(node)!.redirect?.(ask, now) ?? null;
        if (to === "wait") return null;
        if (to === null || format(to) === format(now)) continue;
        next = to;
        break;
      }
      if (!next) return now;
      now = next;
    }
    throw new Error(`redirect keeps sending people on without end, from "${format(page)}" to "${format(now)}"`);
  }

  // ---- Views ----

  const loaded = new Map<string, Component>();
  const loading = new Map<string, Promise<void>>();
  const isView = (view: PageView): view is Component => drawings.has(view);

  function viewOf(node: string): Component | null | undefined {
    const { view } = entries.get(node)!;
    if (!view) return null;
    return isView(view) ? view : loaded.get(node);
  }

  function loadNode(node: string): Promise<void> {
    let found = loading.get(node);
    if (!found) {
      const view = entries.get(node)!.view as () => Promise<{ default: Component } | Component>;
      found = (async () => {
        const result = await view();
        const found = drawings.has(result) ? (result as Component) : (result as { default?: Component }).default;
        // Going on without it would load it again and again.
        if (!found || !drawings.has(found)) {
          throw new Error(
            `The view of "${node || "/"}" in createRouter is neither made with view() nor a function that imports one. ` +
              "Wrap the component in view(), or make it the default export of the imported file",
          );
        }
        loaded.set(node, found);
      })().finally(() => loading.delete(node)); // So that it can be tried again
      loading.set(node, found);
    }
    return found;
  }

  function load(page: AnyPage): Promise<void> | undefined {
    const lacking = levelsOf(page).filter(({ node }) => viewOf(node) === undefined);
    if (lacking.length === 0) return undefined;
    return Promise.all(lacking.map(({ node }) => loadNode(node))).then(() => {});
  }

  async function urls(): Promise<string[]> {
    const all: string[] = [];
    for (const { name, nodes } of table.leaves) {
      const { params } = nodes.at(-1)!;
      const { paths } = entries.get(name)!;
      if (params.length > 0 && !paths) {
        throw new Error(`The page "${name}" has params, so its URLs can't be listed. Add paths to it in createRouter`);
      }
      const list = params.length > 0 ? await paths!() : [{}];
      for (const each of list) all.push(table.format({ name, params: each, query: {}, hash: "" }));
    }
    return all;
  }

  const router: Router = {
    part: {
      store,
      scenarioFor,
      request: NavigateRequested,
      isEnding,
      load,
      loading: requested,
      navigate: Navigate as Command<any>,
      resolve,
      hold: SetWaiting,
    },
    urls,
  };
  made.set(router, {
    routes: routes as unknown as Routes<RouteTree>,
    missing: contents.missing,
    viewOf,
    isReady: (page) => levelsOf(page).every(({ node }) => viewOf(node) !== undefined),
    load,
    resolve,
  });
  return router;
}
