import { relative } from "node:path";
import type { Plugin } from "vite";
import { buttonTag, hotTag, loadClient, resolveClient, serveDevtools } from "../devtools/server.ts";
import { compile } from "./compile.ts";
import { CompileError } from "./error.ts";
import { pages as pagesPlugin } from "./pages.ts";

export { devPages, type RenderPage } from "./pages.ts";
export type { FilledPage, MadePage } from "../fill-page.ts";

/** What to pass to `telma()` in the Vite config. */
export interface TelmaOptions {
  /** Puts a devtools button in the corner of pages on the dev server, for viewing the history and the flow diagram. On by default. */
  devtools?: boolean;
  /**
   * On the dev server, applies changes to views in place, and carries the state over when other changes reload the page.
   * On by default.
   */
  hmr?: boolean;
  /**
   * The file that makes the pages on the server, from the root. It exports `render(url)`, which returns what `finish`
   * of `createServerApp` made. The dev server then answers with the HTML of the page. If the file also exports `urls`,
   * `vite build` makes each of those pages into a file. If not, it leaves `renderPage` for your server to call.
   *
   * `index.html` marks where the parts go with `<!-- head -->`, `<!-- html -->` and `<!-- state -->`. For pages that need
   * other HTML around them, put it in `templates/`: `templates/admin.html` is for `/admin` and the pages below it.
   */
  pages?: string;
}

/** Transforms the JSX in .tsx and .jsx files into Telma views. */
export function telma({ pages, ...options }: TelmaOptions = {}): Plugin[] {
  return [views(options, pages !== undefined), ...(pages === undefined ? [] : [pagesPlugin(pages)])];
}

function views({ devtools = true, hmr = true }: TelmaOptions, hasPages: boolean): Plugin {
  let base = "/";
  let root = "";
  let isBuild = false;
  return {
    name: "telma",
    enforce: "pre",
    transform: {
      filter: { id: { include: /\.[jt]sx(?:\?|$)/, exclude: /\/node_modules\// } },
      handler(code, id, options) {
        try {
          const result = compile(code, id.replace(/\?.*$/, ""), {
            hot: hmr && !options?.ssr,
            name:
              hasPages && isBuild && options?.ssr ? relative(root, id.replace(/\?.*$/, "")).replaceAll("\\", "/") : "",
          });
          return result && { code: result.code, map: result.map as any };
        } catch (error) {
          if (error instanceof CompileError) this.error(error.message, error.position);
          throw error;
        }
      },
    },

    // Only transformed code imports this, so Vite can't find it by scanning the app, and would reload the first page
    // it serves. Vite prepares only installed packages, so leave it alone when running from the source.
    config: () =>
      import.meta.dirname.includes("node_modules")
        ? { optimizeDeps: { include: ["telmajs/dom/internal"] } }
        : undefined,

    // ---- Devtools and replacement. Does nothing in production builds. ----

    configResolved(config) {
      ({ base, root } = config);
      isBuild = config.command === "build";
      // Don't put it on Vitest pages.
      if (config.command !== "serve" || config.mode === "test") devtools = hmr = false;
    },
    resolveId: (id, importer) => (devtools || hmr ? resolveClient(id, importer) : null),
    load: (id) => (devtools || hmr ? loadClient(id) : null),
    configureServer(server) {
      if (devtools) serveDevtools(server);
    },
    transformIndexHtml: () => [...(hmr ? [hotTag(base)] : []), ...(devtools ? [buttonTag(base)] : [])],
  };
}
