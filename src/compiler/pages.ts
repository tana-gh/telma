// Making pages on the server, in development and when building.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { ServerResponse } from "node:http";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin, PreviewServer, ResolvedConfig, Rolldown, ViteDevServer } from "vite";
import { type Assets, type FilledPage, fillPage, type MadePage, type Templates } from "../fill-page.ts";
import { templateOf } from "../template-of.ts";

/** Makes the page for a URL. What follows the URL is passed on to `render`. */
export type RenderPage = (url: URL, ...rest: any[]) => Promise<FilledPage>;

interface Entry {
  render(url: URL, ...rest: unknown[]): MadePage | Promise<MadePage>;
  urls?: () => readonly string[] | Promise<readonly string[]>;
}

const VIRTUAL = "virtual:telma-pages";
const NAME = "telma:pages";
const slashed = (path: string) => path.replaceAll("\\", "/");

/** The name of the file for a URL, in the way static hosts look for them. */
function fileOf(pathname: string, base: string): string {
  const name = decodeURIComponent(pathname.slice(base.length));
  if (/(^|[\\/])\.\.([\\/]|$)/.test(name)) throw new Error("the path leads out of the directory");
  return name === "" || name.endsWith("/") ? `${name}index.html` : `${name}.html`;
}

const noRender = (entry: string) =>
  `${entry} has to export a function named render, which makes the page for a URL. It is given to telma() as pages`;

const FOLDER = "templates";

/** The HTML files of an app, from the root, by the path of the topmost page each is for. That of index.html is "". */
function templatesIn(root: string, base: string): Record<string, string> {
  const folder = join(root, FOLDER);
  const names = existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: "utf8" }) : [];
  const files = names.map(slashed).filter((name) => name.endsWith(".html"));
  return {
    "": "index.html",
    ...Object.fromEntries(files.map((name) => [base + name.slice(0, -".html".length), `${FOLDER}/${name}`])),
  };
}

const send = (response: ServerResponse, { status, headers, html }: Omit<FilledPage, "template">) =>
  void response.writeHead(status, headers).end(html);

/**
 * For a dev server of your own with Vite in middleware mode: makes the page for a URL from the current code.
 * In production, import `renderPage` from what `vite build` made.
 */
export function devPages(server: ViteDevServer): RenderPage {
  const plugin = server.config.plugins.find(({ name }) => name === NAME);
  if (!plugin) throw new Error("Give the file that makes the pages to telma() in the Vite config, as pages");
  const { entry } = plugin.api as { entry: string };
  return async (url, ...rest) => {
    const { root } = server.config;
    try {
      const { render } = (await server.ssrLoadModule(resolve(root, entry))) as Partial<Entry>;
      if (typeof render !== "function") throw new Error(noRender(entry));
      const made = await render(url, ...rest);
      const files = templatesIn(root, server.config.base);
      const own = templateOf(made.path ?? url.pathname, Object.keys(files));
      const template = readFileSync(join(root, files[own]!), "utf8");
      const html = await server.transformIndexHtml(url.pathname + url.search, template);
      return fillPage({ ...files, [own]: html }, url.pathname, made);
    } catch (error) {
      if (error instanceof Error) server.ssrFixStacktrace(error);
      throw error;
    }
  };
}

/** Also removes the directories that it leaves empty. */
function removeFile(out: string, file: string): void {
  rmSync(join(out, file));
  for (let at = dirname(file); at !== "."; at = dirname(at)) {
    if (readdirSync(join(out, at)).length) return;
    rmdirSync(join(out, at));
  }
}

/** Answers in the way of GitHub Pages, or with the function that was built if there is one. */
function previewPages(server: PreviewServer): void {
  const { base } = server.config;
  const out = resolve(server.config.root, server.config.build.outDir);
  const built = `${out}-server/pages.js`;
  server.middlewares.use((request, response, next) => {
    const url = new URL(`http://${request.headers.host}${request.url}`);
    const { pathname } = url;
    if (pathname === "/" && base !== "/") return void response.writeHead(302, { location: base }).end();
    const page = (file: string, status: number) => {
      const html = readFileSync(file, "utf8");
      send(response, { status, headers: { "content-type": "text/html; charset=utf-8" }, html });
    };
    const isUnder = pathname.startsWith(base);
    try {
      const name = isUnder ? decodeURIComponent(pathname.slice(base.length)) : "";
      const file = isUnder ? join(out, fileOf(pathname, base)) : "";
      if (file && existsSync(file)) return page(file, 200);
      if (name && !name.endsWith("/") && existsSync(join(out, name))) return next();
    } catch {
      // It can't be the address of a file.
    }
    if (existsSync(built)) {
      import(pathToFileURL(built).href)
        .then(({ renderPage }: { renderPage: RenderPage }) => renderPage(url))
        .then((made) => send(response, made), next);
      return;
    }
    const missing = join(out, "404.html");
    if (existsSync(missing)) page(missing, 404);
    else next();
  });
}

/** entry is the file that exports `render`, from the root. */
export function pages(entry: string): Plugin {
  let config: ResolvedConfig;
  let templates: Templates = {};
  let assets: Assets = {};
  const outOf = (name: string) => resolve(config.root, config.environments[name]!.build.outDir);

  /** What to load early for each file with views. */
  function assetsOf(bundle: Rolldown.OutputBundle): Assets {
    const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
    const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
    const filesOf = (chunk: Rolldown.OutputChunk, found = new Set<string>()): Set<string> => {
      if (found.has(chunk.fileName)) return found;
      found.add(chunk.fileName);
      for (const css of chunk.viteMetadata?.importedCss ?? []) found.add(css);
      for (const name of chunk.imports) if (byName.has(name)) filesOf(byName.get(name)!, found);
      return found;
    };
    return Object.fromEntries(
      chunks.flatMap((chunk) => {
        const files = [...filesOf(chunk)].map((file) => config.base + file);
        return chunk.moduleIds.map((id) => [slashed(relative(config.root, id)), files]);
      }),
    );
  }

  async function writePages({ renderPage, urls }: { renderPage: RenderPage; urls: Entry["urls"] }): Promise<void> {
    const { base } = config;
    const out = outOf("client");
    const problems: string[] = [];
    const used = new Set<string>([""]);
    const written = new Map<string, string>();
    const write = async (path: string, expected: number) => {
      try {
        const url = new URL(path, "http://localhost");
        if (!url.pathname.startsWith(base)) throw new Error(`it isn't under the base, ${base}`);
        if (/(^|\/)index$/.test(url.pathname)) {
          throw new Error(
            `static hosts show the same file for ${url.pathname.slice(0, -"index".length)}. Use that URL, or serve the pages yourself`,
          );
        }
        const file = join(out, fileOf(url.pathname, base));
        const other = written.get(file);
        if (other !== undefined) throw new Error(`it becomes the same file as ${other}`);
        written.set(file, path);
        const { status, html, template } = await renderPage(url);
        used.add(template);
        if (status !== expected) throw new Error(`its status is ${status}`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, html);
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message : error}`);
      }
    };
    const all = new Set(await urls!());
    for (const path of all) await write(path, 200);
    // Static hosts show this for addresses without a file.
    if (!all.has(`${base}404`)) await write(`${base}404`, 404);
    if (problems.length) throw new Error(`Could not make these pages:\n${problems.join("\n")}`);
    const files = templatesIn(config.root, base);
    for (const path of Object.keys(templates)) {
      if (!used.has(path))
        config.logger.warn(`No page uses ${files[path]}, which is for ${path} and the pages below it`);
    }
    config.logger.info(`Made ${all.size} pages in ${slashed(relative(process.cwd(), out)) || "."}/`);
  }

  return {
    name: NAME,
    api: { entry },
    // The server's part needs what was read while building the browser's part.
    sharedDuringBuild: true,
    config(user, { command, mode }) {
      // Vitest has its own pages.
      if (command === "serve") return mode === "test" ? undefined : { appType: "custom" };
      const outDir = user.build?.outDir ?? "dist";
      const root = resolve(user.root ?? ".");
      const input = Object.values(templatesIn(root, "/")).map((file) => join(root, file));
      return {
        appType: "custom",
        builder: {},
        environments: {
          client: { build: { outDir, rolldownOptions: { input } } },
          ssr: {
            build: {
              outDir: `${outDir}-server`,
              emptyOutDir: true,
              copyPublicDir: false,
              ssr: true,
              rolldownOptions: { input: { pages: VIRTUAL }, output: { entryFileNames: "[name].js" } },
            },
          },
        },
      };
    },
    configResolved(resolved) {
      config = resolved;
    },
    resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : null),
    load(id) {
      if (id !== `\0${VIRTUAL}`) return null;
      return `import * as entry from ${JSON.stringify(slashed(resolve(config.root, entry)))};
import { fillPage } from "telmajs/server/internal";
const templates = ${JSON.stringify(templates)};
const assets = ${JSON.stringify(assets)};
// Copied, as the bundler warns about reading what a file may not export.
const { render, urls } = { ...entry };
if (typeof render !== "function") throw new Error(${JSON.stringify(noRender(entry))});
export { urls };
export const renderPage = async (url, ...rest) => fillPage(templates, url.pathname, await render(url, ...rest), assets);`;
    },
    // The browser's part is built first, since the server's part contains the names of its files.
    writeBundle: {
      order: "post",
      handler(_, bundle) {
        if (this.environment.name !== "client") return;
        assets = assetsOf(bundle);
        const out = outOf("client");
        const files = Object.entries(templatesIn(config.root, config.base));
        templates = Object.fromEntries(files.map(([path, file]) => [path, readFileSync(join(out, file), "utf8")]));
        // They have no contents yet, so they must not be served as they are.
        for (const [, file] of files) removeFile(out, file);
      },
    },
    buildApp: {
      order: "post",
      async handler(builder) {
        const { client, ssr } = builder.environments;
        if (!client!.isBuilt) await builder.build(client!);
        if (!ssr!.isBuilt) await builder.build(ssr!);
        const directory = outOf("ssr");
        // Under a name of its own, so that a second build in the same process doesn't get the first one's code.
        const own = `${directory}-${Date.now()}`;
        renameSync(directory, own);
        let built: Parameters<typeof writePages>[0] | undefined;
        try {
          built = await import(pathToFileURL(join(own, "pages.js")).href);
          if (built!.urls) await writePages(built!);
        } finally {
          if (built?.urls) rmSync(own, { recursive: true });
          else renameSync(own, directory);
        }
      },
    },
    configureServer(server) {
      if (server.config.mode === "test") return;
      // Vite reloads every page only for the index.html at the root.
      const folder = join(server.config.root, FOLDER);
      server.watcher.on("all", (_, file) => {
        if (file.endsWith(".html") && !relative(folder, file).startsWith("..")) server.ws.send({ type: "full-reload" });
      });
      // With a server of its own, the app calls devPages itself.
      if (server.config.server.middlewareMode) return;
      const render = devPages(server);
      return () => {
        server.middlewares.use((request, response, next) => {
          if (!/^(GET|HEAD)$/.test(request.method!) || !request.headers.accept?.includes("text/html")) return next();
          // In a relative URL, "//" at the start would be the name of a host.
          render(new URL(`http://${request.headers.host}${request.originalUrl}`)).then(
            (page) => send(response, page),
            next,
          );
        });
      };
    },
    configurePreviewServer: previewPages,
  };
}
