// Builds the examples as pages of their own under demos/, which the articles show in frames.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, posix } from "node:path";
import { build, type Plugin, type Rolldown } from "vite";
import { telma } from "telmajs/vite";
import { codeFiles } from "../../src/devtools/files.ts";
import { analyze } from "../../src/devtools/flow.ts";
import { report } from "../../src/devtools/render.ts";
import { SOURCE } from "./api.ts";
import { checkLibraries, licenses } from "./licenses.ts";

export const EXAMPLES = join(import.meta.dirname, "../../examples");
export const DEMOS = ["checkout", "reauth", "articles", "board"];

/** Pages other than the top one that a demo can be at, since a static host needs a file for each. */
const PAGES: Record<string, string[]> = { articles: ["articles/1", "articles/2", "articles/3"] };

/**
 * Uses the theme of the site, also in a tab of its own.
 * Before anything is drawn, so that the page doesn't flash in the wrong theme.
 */
const THEME = `{
  let theme = parent.document.documentElement.dataset.theme;
  try {
    if (parent === window) theme = JSON.parse(localStorage.getItem("telma-docs")).theme;
  } catch {}
  document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
}`;

/** Lets the site know where the scenarios are, without changing the examples. */
const reporter = (): Plugin => ({
  name: "demo-reporter",
  enforce: "pre",
  resolveId(id, importer) {
    if (id !== "telmajs" || !importer?.startsWith(EXAMPLES)) return null;
    return join(import.meta.dirname, "../src/demo-reporter.ts");
  },
  transformIndexHtml: () => [{ tag: "script", children: THEME, injectTo: "head" }],
});

type Files = Map<string, string | Uint8Array>;

const PANEL = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Telma: Devtools</title>
    <link rel="icon" href="data:," />
  </head>
  <body>
    <script src="../../mermaid.js"></script>
    <script type="module" src="panel.js"></script>
  </body>
</html>
`;

/** What the dev server would provide for the devtools, made in advance. */
async function buildPanel(root: string): Promise<Files> {
  const built = (await build({
    configFile: false,
    root,
    logLevel: "warn",
    build: { write: false, rolldownOptions: { input: join(SOURCE, "devtools/client/panel.ts") } },
  })) as Rolldown.RolldownOutput;
  checkLibraries(built.output);
  const { output } = built;
  if (output.length !== 1) throw new Error("The devtools page must be a single file");
  const { scenarios, ...rest } = report(analyze(codeFiles(root)));
  // Paths are relative to where this runs, but readers know the repository.
  const located = scenarios.map((s) => ({ ...s, location: s.location.replace(/^.*(?=examples\/)/, "") }));
  return new Map([
    ["__telma/index.html", PANEL],
    ["__telma/panel.js", output[0].code],
    ["__telma/flow.json", JSON.stringify({ ...rest, scenarios: located })],
  ]);
}

/** Draws the diagrams in the devtools. Large, but loaded only when they are opened. Shared by all demos. */
export const readMermaid = (): Uint8Array =>
  readFileSync(createRequire(import.meta.url).resolve("mermaid/dist/mermaid.min.js"));

/** The files of one demo, with their names in its directory. */
export async function buildDemo(name: string, base: string): Promise<Files> {
  const root = join(EXAMPLES, name);
  const built = (await build({
    configFile: false,
    root,
    base: `${base}demos/${name}/`,
    logLevel: "warn",
    plugins: [reporter(), telma()],
    build: { write: false },
  })) as Rolldown.RolldownOutput;
  checkLibraries(built.output);
  const files = new Map(built.output.map((file) => [file.fileName, file.type === "chunk" ? file.code : file.source]));
  for (const page of PAGES[name] ?? []) files.set(`${page}.html`, files.get("index.html")!);
  for (const [file, content] of await buildPanel(root)) files.set(file, content);
  return files;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

/** Serves the demos on the dev server, building each when it is first shown. */
export function demos(): Plugin {
  return {
    name: "demos",
    configureServer(server) {
      const { base } = server.config;
      const built = new Map<string, ReturnType<typeof buildDemo>>();
      server.watcher.add(EXAMPLES);
      server.watcher.on("all", (_, file) => {
        if (!file.startsWith(EXAMPLES) && !file.startsWith(SOURCE)) return;
        built.clear();
        server.ws.send({ type: "full-reload" });
      });
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(`http://localhost${request.originalUrl}`);
        if (pathname === `${base}demos/mermaid.js`) {
          return void response.writeHead(200, { "content-type": TYPES[".js"] }).end(readMermaid());
        }
        if (pathname === `${base}licenses.txt`) {
          return void response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(licenses());
        }
        const [, name, path] = /^demos\/(\w+)\/(.*)$/.exec(pathname.slice(base.length)) ?? [];
        if (!name || !DEMOS.includes(name)) return next();
        if (!built.has(name)) built.set(name, buildDemo(name, base));
        built.get(name)!.then((files) => {
          const file = [path!, `${path}.html`, `${path}index.html`, "index.html"].find((file) => files.has(file))!;
          response.writeHead(200, { "content-type": TYPES[posix.extname(file)] ?? "application/octet-stream" });
          response.end(files.get(file));
        }, next);
      });
    },
  };
}
