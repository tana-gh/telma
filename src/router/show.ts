import { reportTo, routerOf, type App } from "../app.ts";
import type { Ask } from "../define/source.ts";
import { adopting, serving } from "../dom/drawing.ts";
import { show } from "../dom/regions.ts";
import { at, template } from "../dom/template.ts";
import type { Rendered } from "../dom/types.ts";
import { rendered, viewIn } from "../dom/view.ts";
import { pagesOf, type Pages } from "./create.ts";
import { isElsewhere } from "./leave.ts";
import { internalsOf } from "./routes.ts";
import type { AnyPage } from "./table.ts";
import { IS_DEV } from "../env.ts";

/** Apps whose page has been tied to the URL with syncRoutes. */
const synced = new WeakSet<object>();
export const markSynced = (app: App) => synced.add(app);

/** How long to wait for syncRoutes before warning. It may come after something else that takes time. */
const PATIENCE = 1000;

/** Forgetting syncRoutes raises no error. The page is just empty, or links load the whole page again. */
function warnIfNotSynced(app: App, isHydrating: boolean): () => void {
  const timer = setTimeout(() => {
    // Tests and the like may choose the page themselves.
    if (synced.has(app) || (!isHydrating && app.ask(pagesIn(app, "<RouterView />").routes.current) !== null)) return;
    console.warn(
      "<RouterView /> is shown, but the page isn't connected to the URL. Call `syncRoutes(app)` after creating the app",
    );
  }, PATIENCE);
  return () => clearTimeout(timer);
}

export function pagesIn(app: object, what: string): Pages {
  const router = routerOf(app);
  if (!router) throw new Error(`${what} needs a router. Pass what createRouter returned to createApp as router`);
  return pagesOf(router);
}

/** Records that a page couldn't be loaded, and tells the scenarios. */
export function reportFailure(app: App, { routes }: Pages, page: AnyPage, error: unknown): void {
  // Nothing can be sent while viewing the past.
  if (app.viewing !== null) {
    reportTo(app, error);
    return;
  }
  app.trySend(internalsOf(routes).SetFailed, page);
  app.emit(routes.NavigateFailed, { page: page as never, error });
}

/** What one RouterView shows. */
interface Shown {
  /** Elements are recreated when it changes. */
  readonly key: string;
  readonly view: () => Rendered;
}

const outline = template("<!----><!---->", true);

/**
 * Shows the current page. Pass it to `mount`, and write it in the view of a node to show the pages below that node.
 *
 * Usually the view of a page is loaded before moving to it. `loading` is shown when that isn't possible, such as when
 * a scenario sends `Navigate`, when the app starts or `redirect` says to wait then, and while viewing the past.
 */
export function RouterView({ loading }: { loading?: Rendered } = {}): Rendered {
  return rendered((scope) => {
    const { app, depth } = scope;
    const pages = pagesIn(app, "<RouterView />");
    const { routes, viewOf } = pages;
    const { table, waiting } = internalsOf(routes);
    const { levelsOf } = table;
    let isDisposed = false;
    scope.onDispose(() => (isDisposed = true));
    if (IS_DEV && depth === 0 && !serving) scope.onDispose(warnIfNotSynced(app, adopting));

    /** The page this is waiting for, so that it is asked for only once. */
    let awaited: string | null = null;
    function wait(page: AnyPage): void {
      const url = routes.format(page as never);
      if (awaited === url) return;
      awaited = url;
      const finish = (next: () => void) => () => {
        if (isDisposed || awaited !== url) return;
        awaited = null;
        next();
      };
      pages.load(page)!.then(
        finish(() => scope.refresh()),
        (error) => finish(() => reportFailure(app, pages, page, error))(),
      );
    }

    function find(ask: Ask): Shown | null {
      const page = ask(routes.current) as AnyPage | null;
      const failed = ask(routes.failed) as AnyPage | null;
      const level = levelsOf(page)[depth];
      if (!level) {
        if (page?.name === "missing" && depth === 1) return { key: "missing", view: () => pages.missing({}) };
        // Nothing was shown before this, so there is nothing to keep showing.
        return !page && loading && ask(waiting) ? { key: "loading", view: () => loading } : null;
      }
      const key = `${level.node} ${level.key}`;
      const view = viewOf(level.node);
      if (view) return { key, view: () => view({}) };
      if (view === null) return { key, view: () => RouterView({ ...(loading && { loading }) }) };
      if (serving || adopting) {
        throw new Error("The view of the page isn't loaded yet. Call `await loadPage(app)` first");
      }
      if (!page || (failed && routes.format(failed as never) === routes.format(page as never))) return null;
      wait(page);
      return loading ? { key: "loading", view: () => loading } : null;
    }

    let shown: Shown | null = null;
    /** Stops following the state in what is shown. */
    let freeze = () => {};
    let isFrozen = false;
    const root = outline();
    show(
      scope,
      at(root, 1),
      (ask) => {
        const page = ask(routes.current);
        if (!isFrozen && page && shown && synced.has(app) && isElsewhere(routes.format(page))) {
          // Until the browser has loaded the new document, what is shown stays, as with any link.
          freeze();
          isFrozen = true;
        }
        if (isFrozen) return shown;
        const next = find(ask);
        // The same object as before leaves what is shown as it is.
        if (next?.key !== shown?.key) shown = next;
        return shown;
      },
      () =>
        rendered((inner) => {
          inner.depth = depth + 1;
          freeze = () => inner.dispose();
          return viewIn(shown!.view())(inner);
        }),
      ({ key }: Shown) => key,
    );
    return root;
  });
}

/**
 * Loads the view of the current page. Call it before `finish` on the server, and before `hydrate` in the browser,
 * as both need everything on the page at once. Rejects if it can't be loaded.
 */
export async function loadPage(app: Pick<App, "ask">): Promise<void> {
  const { routes, load } = pagesIn(app, "loadPage");
  const page = app.ask(routes.current) as AnyPage | null;
  await load(page ?? { name: "", params: {}, query: {}, hash: "" });
}
