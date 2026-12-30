// Lets the site import the articles in content/, a list of them, and what to search.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { expandApi, SOURCE } from "./api.ts";
import { EXAMPLES } from "./demos.ts";
import { expandExamples } from "./examples.ts";
import { type Article, convert } from "./markdown.ts";

const CONTENT = join(import.meta.dirname, "../content");
/** So that the Telma plugin compiles it like any other view. */
const SUFFIX = ".tsx";

export function articles(): Plugin {
  let base = "/";

  const fileOf = (name: string) => join(CONTENT, `${name}.md`);
  const read = (name: string): Article => {
    try {
      return convert(
        expandExamples(expandApi(readFileSync(fileOf(name), "utf8"))),
        name === "index" ? "/" : `/${name}`,
        base,
      );
    } catch (error) {
      throw new Error(`content/${name}.md: ${(error as Error).message}`, { cause: error });
    }
  };
  const names = () =>
    readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".md"))
      .map((file) => file.slice(0, -3).replaceAll("\\", "/"));

  return {
    name: "articles",
    enforce: "pre",
    configResolved(config) {
      base = config.base;
    },
    resolveId(id) {
      if (id === "virtual:pages" || id === "virtual:sections") return `\0${id}`;
      return id.startsWith(CONTENT) && id.endsWith(`.md${SUFFIX}`) ? id : null;
    },
    load(id) {
      if (id === "\0virtual:pages") {
        const all = names().map((name) => ({ name, page: read(name).page }));
        const loaders = all.map(({ name, page }) => {
          return `${JSON.stringify(page.path)}: () => import(${JSON.stringify(fileOf(name) + SUFFIX)})`;
        });
        return [
          `export const pages = ${JSON.stringify(all.map(({ page }) => page))};`,
          `export const loaders = { ${loaders.join(", ")} };`,
        ].join("\n");
      }
      if (id === "\0virtual:sections") {
        return `export default ${JSON.stringify(names().flatMap((name) => read(name).sections))};`;
      }
      if (!id.startsWith(CONTENT) || !id.endsWith(`.md${SUFFIX}`)) return null;
      return read(id.slice(CONTENT.length + 1, -`.md${SUFFIX}`.length)).code;
    },
    configureServer(server) {
      server.watcher.on("all", (_, file) => {
        if (![CONTENT, SOURCE, EXAMPLES].some((directory) => file.startsWith(directory))) return;
        // A change to one article can also change the list of pages and the search, so make everything again.
        for (const environment of Object.values(server.environments)) environment.moduleGraph.invalidateAll();
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}
