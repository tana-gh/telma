import { setRouter, startOnServer, type App, type AppOptions } from "./app.ts";
import type { Service } from "./define/service.ts";
import type { Source } from "./define/source.ts";
import { serve, STATE_ID } from "./dom/mount.ts";
import type { Rendered } from "./dom/types.ts";
import { IS_DEV } from "./env.ts";
import { HEAD_MARK, tagsOf, type Head } from "./head.ts";
import { escape } from "./html.ts";
import { pagesOf } from "./router/create.ts";
import { htmlOf, serverDocument } from "./server-dom.ts";

/** The same as for `createApp`. No history is kept on the server. */
export type ServerAppOptions = Omit<AppOptions, "historyLimit">;

/** An app for one request. */
export interface ServerApp extends Pick<App, "ask" | "emit" | "trySend"> {
  /**
   * Waits until what is read satisfies `test`. Returns `false` if the time in milliseconds runs out first.
   * Even then the page can be sent as it is, since the browser carries on from there.
   * Rejects if `source` cannot be read, and returns `false` if the app ends first.
   */
  readonly until: <T>(source: Source<T>, test: (value: T) => boolean, options: { timeout: number }) => Promise<boolean>;
  /** Makes the HTML and the state to send, and ends the app. */
  readonly finish: {
    /** Without tags for `<head>`. */
    (view: Rendered): ServerPage;
    /** Also makes the tags for `<head>`, from what is passed to `syncHead` in the browser. */
    (view: Rendered, options: { head: Source<Head> }): ServerPage & { readonly head: string };
  };
  /** Ends the app without making HTML, for example when the request was canceled. */
  readonly dispose: () => void;
}

/** What `finish` returns. Where to put each in the page is up to you. */
export interface ServerPage {
  /** Put this in the element passed to `hydrate`. */
  readonly html: string;
  /**
   * A `<script>` element that holds the state. Put it before the script that starts the app.
   * It contains all the state except secret values, and anyone who receives the page can read it.
   */
  readonly state: string;
  /** The files whose views are in the page, if built with `pages` of `telma()`, which has browsers load them early. */
  readonly files: readonly string[];
  /** The path of the page shown, which differs from the one opened if `redirect` led elsewhere. For `telma({ pages })`. */
  readonly path: string | undefined;
}

function headHtml(head: Head): string {
  const tags = tagsOf(head).map(([tag, attributes]) => {
    const written = attributes.map(([name, value]) => ` ${name}="${escape(value)}"`).join("");
    return `<${tag}${written} ${HEAD_MARK}>`;
  });
  return [`<title>${escape(head.title)}</title>`, ...tags].join("");
}

/** Vite's dev server sets this. IS_DEV alone isn't enough, since an installed Telma is loaded without going through Vite. */
const isDev = () =>
  IS_DEV || (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env?.NODE_ENV === "development";

/** Those already warned about. Kept here because an app is created for each request. */
const warned = new WeakSet<Service<any>>();

function warnLeft(service: Service<any>): void {
  if (!isDev() || warned.has(service)) return;
  warned.add(service);
  console.warn(
    `The service "${service.name}" doesn't run on the server, so the step that uses it waits for the browser. ` +
      "Pass replace(...) to createServerApp as services, or give the service onServer",
  );
}

function pathIn(app: Pick<App, "ask">, router: AppOptions["router"]): string | undefined {
  if (!router) return undefined;
  const { routes } = pagesOf(router);
  const page = app.ask(routes.current);
  return page ? new URL(routes.format(page), "http://localhost").pathname : undefined;
}

/**
 * Creates an app for making HTML on the server. Create one for each request.
 * Runs scenarios as in the browser, except that `listen` isn't connected, `preload` does nothing, `elapsed` and
 * `reached` never hold, and a `run` with a service starts only if the service is replaced or has `onServer: "run"`.
 */
export function createServerApp(options: ServerAppOptions): ServerApp {
  // By default an error in one request must not stop the whole server.
  const app = startOnServer({ onError: (error) => console.error(error), ...options }, warnLeft);
  /** Ends each until that is still waiting. */
  const waiting = new Set<() => void>();
  const dispose = () => {
    app.dispose();
    for (const giveUp of waiting) giveUp();
  };
  const { router } = options;
  const server: ServerApp = {
    ask: app.ask,
    emit: app.emit,
    trySend: app.trySend,
    until(source, test, { timeout }) {
      return new Promise((resolve, reject) => {
        if (test(app.ask(source))) {
          resolve(true);
          return;
        }
        const end = (finish: () => void) => {
          clearTimeout(timer);
          stop();
          waiting.delete(giveUp);
          finish();
        };
        const giveUp = () => end(() => resolve(false));
        const timer = setTimeout(giveUp, timeout);
        waiting.add(giveUp);
        // With subscribe, an error while reading source would go to onError, and this would go on waiting.
        const stop = app.onCommit(() => {
          try {
            if (test(app.ask(source))) end(() => resolve(true));
          } catch (error) {
            end(() => reject(error));
          }
        });
      });
    },
    finish(view: Rendered, options?: { head: Source<Head> }) {
      try {
        const head = options ? headHtml(app.ask(options.head)) : "";
        const files = new Set<string>();
        const html = htmlOf(serve(app, view, serverDocument, files));
        // "<" could end the <script> element.
        const json = JSON.stringify(app.snapshot()).replaceAll("<", "\\u003c");
        const state = `<script type="application/json" id="${STATE_ID}">${json}</script>`;
        return { html, state, head, files: [...files], path: pathIn(app, router) };
      } finally {
        dispose();
      }
    },
    dispose,
  };
  if (options.router) setRouter(server, options.router);
  return server;
}
