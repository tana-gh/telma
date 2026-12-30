import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { extname, isAbsolute, join, resolve } from "node:path";
import { normalizePath, transformWithOxc, type HtmlTagDescriptor, type ViteDevServer } from "vite";
import { analyze } from "./flow.ts";
import { report } from "./render.ts";

/**
 * Code that runs in the browser. As virtual modules, it can be loaded wherever Telma is located,
 * regardless of which files Vite is configured to serve.
 */
const PREFIX = "virtual:telma-devtools/";
/** .ts when running from source, .js when built. */
const EXTENSION = extname(import.meta.filename);
/** Code used by both Telma itself and what runs in the browser. These can't import anything but types. */
const SHARED = [`format${EXTENSION}`, `runtime/paths${EXTENSION}`];
const TELMA = normalizePath(resolve(import.meta.dirname, ".."));

export function resolveClient(id: string, importer?: string): string | null {
  if (id.startsWith(PREFIX)) return `\0${id}`;
  // Imports between pieces of code that run in the browser.
  if (!importer?.startsWith(`\0${PREFIX}`)) return null;
  if (id.startsWith("./")) return `\0${PREFIX}${id.slice(2)}`;
  const shared = SHARED.find((name) => id === `../../${name}`);
  return shared ? `\0${PREFIX}${shared}` : null;
}

export async function loadClient(id: string): Promise<string | null> {
  if (!id.startsWith(`\0${PREFIX}`)) return null;
  const name = id.slice(PREFIX.length + 1);
  const file = join(import.meta.dirname, SHARED.includes(name) ? ".." : "client", name);
  // Vite doesn't transform TypeScript in virtual modules.
  return (await transformWithOxc(await readFile(file, "utf8"), file, { sourcemap: false })).code;
}

const urlOf = (base: string, name: string) => `${base}@id/__x00__${PREFIX}${name}`;

/** Code inserted into the page. Runs before the app, so that apps can register. */
const tagOf =
  (name: string) =>
  (base: string): HtmlTagDescriptor => ({
    tag: "script",
    attrs: { type: "module", src: urlOf(base, name) },
    injectTo: "head-prepend",
  });
/** The devtools button. */
export const buttonTag = tagOf(`button${EXTENSION}`);
/** Carries the state over a reload. */
export const hotTag = tagOf(`hot${EXTENSION}`);

/** Where the library that draws diagrams is, if the user installed it. Looked up each time, so no restart is needed after installing it. */
function findMermaid(root: string): string | null {
  for (const from of [join(root, "package.json"), import.meta.filename]) {
    try {
      return createRequire(from).resolve("mermaid/dist/mermaid.min.js");
    } catch {
      // Look in the next place.
    }
  }
  return null;
}

const panelHtml = (base: string, hasMermaid: boolean) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Telma: Devtools</title>
    <link rel="icon" href="data:," />
  </head>
  <body>
    ${hasMermaid ? `<script src="${base}__telma/mermaid.js"></script>` : ""}
    <script type="module" src="${urlOf(base, `panel${EXTENSION}`)}"></script>
  </body>
</html>
`;

/** The app code that browsers have loaded so far. */
function appFiles(server: ViteDevServer): string[] {
  return [...server.environments.client.moduleGraph.fileToModulesMap.keys()]
    .filter(
      (file) =>
        /\.[cm]?[jt]sx?$/.test(file) &&
        isAbsolute(file) &&
        !file.includes("/node_modules/") &&
        !file.startsWith(`${TELMA}/`) &&
        existsSync(file),
    )
    .sort();
}

/** Serves the devtools page and its data. The analysis runs each time it is opened. */
export function serveDevtools(server: ViteDevServer): void {
  const { base, root: appRoot } = server.config;
  const root = `${base}__telma/`;
  const reply = (res: ServerResponse, type: string, body: string, status = 200) => {
    res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
    res.end(body);
  };
  server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    switch (req.url?.replace(/[?#].*$/, "")) {
      case root:
        reply(res, "text/html", panelHtml(base, findMermaid(appRoot) !== null));
        return;
      case `${root}flow.json`:
        try {
          reply(res, "application/json", JSON.stringify(report(analyze(appFiles(server)))));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          reply(res, "application/json", JSON.stringify({ error: message }), 500);
        }
        return;
      case `${root}mermaid.js`: {
        const file = findMermaid(appRoot);
        if (!file) break;
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
        createReadStream(file).pipe(res);
        return;
      }
    }
    next();
  });
}
