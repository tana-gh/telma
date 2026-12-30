import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createBuilder, createServer, preview, type InlineConfig } from "vite";
import { afterEach, describe, expect, test } from "vitest";
import { fillPage } from "../src/fill-page.ts";
import { devPages, telma } from "../src/compiler/vite.ts";

/** Inside the project, so that "telmajs" can be found. */
const root = join(import.meta.dirname, "..");
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const INDEX = `<!doctype html><html><head><!-- head --></head><body><div id="a"><!--- html ---></div><!--state--><script type="module" src="/client.tsx"></script></body></html>`;
const ENTRY = `
import { createServerApp } from "telmajs/server";
import { store } from "telmajs";
import { First } from "./first.tsx";
const App = store("app", { state: { name: "" } });
const names = ["", "items/1", "日本語"];
export const urls = () => names.map((name) => "/b/" + name);
export async function render(url: URL) {
  const path = url.pathname.slice(3);
  const name = names.find((name) => encodeURIComponent(name).replace("%2F", "/") === path) ?? path;
  if (name === "broken") throw new Error("it broke");
  const app = createServerApp({ root: App });
  if (name === "items/1") {
    const { Second } = await import("./second.tsx");
    return { ...app.finish(<Second />), head: "<title>second</title>" };
  }
  return { status: names.includes(name) ? 200 : 404, ...app.finish(<First />), head: "<title>" + name + "</title>" };
}`;
const FILES: Record<string, string> = {
  "index.html": INDEX,
  "client.tsx": `import "./first.tsx"; if (location.hash) import("./second.tsx"); else import("./third.tsx");`,
  "first.tsx": `import { view } from "telmajs/dom"; export const First = view(() => <p>first</p>);`,
  "shared.ts": `export const shared = (text: string) => "shared " + text;`,
  "third.tsx": `import { shared } from "./shared.ts"; console.log(shared("third"));`,
  "second.tsx": `import { shared } from "./shared.ts"; import "./second.css"; console.log(shared("second")); import { view } from "telmajs/dom"; export const Second = view(() => <p>second</p>);`,
  "second.css": "p { color: red }",
  "entry.tsx": ENTRY,
};

function project(changes: Record<string, string> = {}): { dir: string; config: InlineConfig } {
  const dir = mkdtempSync(join(root, "tmp-pages-"));
  cleanups.push(() => rmSync(dir, { recursive: true }));
  for (const [name, text] of Object.entries({ ...FILES, ...changes })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const config: InlineConfig = {
    root: dir,
    configFile: false,
    mode: "production",
    base: "/b/",
    logLevel: "silent",
    cacheDir: join(dir, "cache"),
    server: { port: 0, host: "127.0.0.1" },
    preview: { port: 0, host: "127.0.0.1" },
    plugins: [telma({ pages: "entry.tsx" })],
  };
  return { dir, config };
}
const build = async (config: InlineConfig) => (await createBuilder(config)).buildApp();
const get = (base: string, path: string) =>
  fetch(new URL(path, base), { headers: { accept: "text/html" }, redirect: "manual" });
const addressOf = (server: { httpServer: { address(): unknown } | null }) =>
  `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;

describe("vite build", () => {
  test("writes every page and 404.html, each loading early only what it shows", async () => {
    const { dir, config } = project();
    await build(config);
    const read = (name: string) => readFileSync(join(dir, "dist", name), "utf8");
    expect(read("index.html")).toMatch(/<p>first<\/p>.*<script type="application\/json" id="telma-state"/s);
    expect(read("日本語.html")).toContain("<title>日本語</title>");
    expect(read("404.html")).toContain("<title>404</title>");
    const links = (name: string) => read(name).match(/assets\/(second|shared)-[^"]*\.(js|css)/g) ?? [];
    expect([links("index.html").length, links("items/1.html").length]).toEqual([0, 3]);
    expect(existsSync(join(dir, "dist-server"))).toBe(false);
  });

  test("names every page that could not be made", async () => {
    const { config } = project({
      "entry.tsx": ENTRY.replace('"items/1", "日本語"]', '"items/1"]').replace(
        '"/b/" + name)',
        '"/b/" + name).concat("/b/broken", "/b/none", "/other", "/b/items%2F1")',
      ),
    });
    await expect(build(config)).rejects.toThrow(
      /\/b\/broken: it broke\n\/b\/none: its status is 404\n\/other: it isn't under the base, \/b\/\n\/b\/items%2F1: it becomes the same file as \/b\/items\/1/,
    );
  });

  test("without urls, leaves a function that makes the pages", async () => {
    const { dir, config } = project({ "entry.tsx": ENTRY.replace("export const urls", "const urls") });
    await build(config);
    expect(existsSync(join(dir, "dist/index.html"))).toBe(false);
    const { renderPage } = await import(pathToFileURL(join(dir, "dist-server/pages.js")).href);
    const { status, html } = await renderPage(new URL("http://localhost/b/items/1"));
    expect([status, html.includes("<p>second</p>")]).toEqual([200, true]);
  });

  test("building twice in one process uses the current code", async () => {
    const { dir, config } = project();
    await build(config);
    writeFileSync(join(dir, "first.tsx"), FILES["first.tsx"]!.replace("<p>first", "<p>changed"));
    await build({ ...config, plugins: [telma({ pages: "entry.tsx" })] });
    expect(readFileSync(join(dir, "dist/index.html"), "utf8")).toContain("<p>changed</p>");
  });
});

test.each(["files", "a function"])("vite preview shows what was built as %s", async (kind) => {
  const { config } = project(kind === "files" ? {} : { "entry.tsx": ENTRY.replace("export const urls", "const urls") });
  await build(config);
  const server = await preview(config);
  cleanups.push(() => server.close());
  const base = addressOf(server);
  const seen = await Promise.all(
    ["/b/", "/b/items/1", "/b/日本語", "/b/none", "/b/%", "/b/..%2f..%2fpackage", "/"].map(async (path) => {
      const response = await get(base, path);
      return [path, response.status, (await response.text()).match(/<p>\w+/)?.[0]];
    }),
  );
  expect(seen).toEqual([
    ["/b/", 200, "<p>first"],
    ["/b/items/1", 200, "<p>second"],
    ["/b/日本語", 200, "<p>first"],
    ["/b/none", 404, "<p>first"],
    ["/b/%", 404, "<p>first"],
    ["/b/..%2f..%2fpackage", 404, "<p>first"],
    ["/", 302, undefined],
  ]);
  const script = (await (await get(base, "/b/")).text()).match(/src="([^"]*\.js)"/)![1]!;
  expect((await fetch(base + script)).headers.get("content-type")).toContain("javascript");
});

test("vite serves pages made from the current code", async () => {
  const { dir, config } = project();
  const server = await createServer({ ...config, mode: "development" });
  cleanups.push(() => server.close());
  await server.listen();
  const base = addressOf(server);
  const first = await get(base, "/b/items/1");
  expect([first.status, await first.text()]).toEqual([200, expect.stringMatching(/@vite\/client.*<p>second<\/p>/s)]);
  expect((await get(base, "/b/none")).status).toBe(404);
  expect((await get(base, "/b/broken")).status).toBe(500);
  const other = await fetch(`${base}/b/none`, { headers: { accept: "application/json" } });
  expect(await other.text()).not.toContain("<p>"); // Only those who ask for a page get one
  expect((await get(base, "/b/second.tsx")).headers.get("content-type")).toContain("javascript");
  writeFileSync(join(dir, "first.tsx"), FILES["first.tsx"]!.replace("<p>first", "<p>changed"));
  await expect.poll(async () => (await get(base, "/b/")).text()).toContain("<p>changed</p>");
});

test("a file without render is pointed out, both when building and in development", async () => {
  const { config } = project({ "entry.tsx": ENTRY.replace("function render", "function rendr") });
  await expect(build(config)).rejects.toThrow("entry.tsx has to export a function named render");
  const server = await createServer({ ...config, mode: "development" });
  cleanups.push(() => server.close());
  await expect(devPages(server)(new URL("http://a/b/"))).rejects.toThrow("has to export a function named render");
});

describe("putting a page into index.html", () => {
  const made = { html: "<p>$&</p>", state: "<script></script>", head: "<title>a</title>" };
  test.each(["<!--X-->", "<!-- X -->", "<!--- X --->", "<!--\n  X\n-->", "<!----X---->"])("%j", (mark) => {
    const template = ["head", "html", "state"].map((name) => mark.replace("X", name)).join("|");
    expect(fillPage({ "": template }, "/", made).html).toBe("<title>a</title>|<p>$&</p>|<script></script>");
  });
  test("other comments stay", () => {
    const template = "<!-- headline --><!-- the head --><!--head--><!--html--><!--state-->";
    expect(fillPage({ "": template }, "/", made).html).toMatch(/^<!-- headline --><!-- the head --><title>/);
  });
  test("a missing place is an error", () => {
    expect(() => fillPage({ "": "<!--head--><!--html-->" }, "/", made)).toThrow("index.html has no <!--state-->");
  });
  test("can send the browser elsewhere", () => {
    const { status, headers, html } = fillPage({ "": "" }, "/", { status: 302, headers: { location: "/a" } });
    expect([status, headers.location, html]).toEqual([302, "/a", ""]);
  });
});
