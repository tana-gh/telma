import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium, firefox, webkit, type Browser } from "playwright";
import { createBuilder, createLogger, createServer, preview, type InlineConfig } from "vite";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { defineRoutes } from "telmajs/router";
import { createTable } from "../src/router/table.ts";
import { telma } from "../src/compiler/vite.ts";
import { templateOf } from "../src/template-of.ts";

const html = (name: string) =>
  `<!doctype html><html><head><!-- head --></head><body class="${name}"><b id="shell">${name}</b><div id="a"><!-- html --></div><!-- state --><script type="module" src="/client.tsx"></script></body></html>`;
const FILES: Record<string, string> = {
  "index.html": html("public"),
  "templates/admin.html": html("admin"),
  "templates/unused.html": html("unused"),
  "app.tsx": `
import { command, end, event, own, scenario, store, when, bind } from "telmajs";
import { view } from "telmajs/dom";
import { createRouter, defineRoutes, goTo, RouterView } from "telmajs/router";
export const routes = defineRoutes({ path: "/", children: { home: { path: "" }, about: { path: "about" }, draft: { path: "draft" },
  old: { path: "old" }, later: { path: "later" }, admin: { path: "admin", children: { top: { path: "" }, users: { path: "users" } } } } }, { base: import.meta.env.BASE_URL });
export const Draft = store("draft", { state: { text: "" } });
export const App = store("app", { state: {} });
const Go = event("Go"), Send = event("Send"), Leave = event("Leave");
const moving = scenario("moving", App, "on", { on: () => [
  when(Send).do(($) => $.sendOrSkip(routes.Navigate, routes.to("admin.users"))), when(Go).do(($) => $.to("going"))],
  going: () => [goTo(routes.to("admin.users"), { ok: ($) => $.to("on"), fail: ($) => $.to("on") })] });
const editing = scenario("editing", App, "on", ({ during }) => during(() => [own(Draft, { text: "typed" })], {
  on: () => [when(routes.NavigateRequested).do(($, next) => $.to("asking", { next }))],
  asking: ({ next }) => [when(Leave).do(($) => $.sendOrSkip(routes.Navigate, next))] }));
const Layout = view(({ emit }) => <main>
  <a id="home" href={routes.url("home")}>home</a><a id="about" href={routes.url("about")}>about</a><a id="todraft" href={routes.url("draft")}>d</a>
  <a id="admin" href={routes.url("admin.top")}>admin</a><a id="users" href={routes.url("admin.users")}>users</a><a id="old" href={routes.url("old")}>old</a>
  <button id="send" onClick={() => emit(Send)}>s</button><button id="go" onClick={() => emit(Go)}>g</button><button id="leave" onClick={() => emit(Leave)}>l</button>
  <RouterView /></main>);
const Text = (text: string) => view(() => <h1>{text}</h1>);
const DraftView = view(({ ask }) => <h1>{ask(Draft).text}</h1>);
export const router = createRouter(routes, { view: Layout, scenarios: [moving], missing: Text("missing"), children: {
  home: { view: Text("home") }, about: { view: Text("about") }, draft: { view: DraftView, scenarios: [editing] },
  old: { view: Text("old"), redirect: () => routes.to("admin.top") },
  later: { view: Text("later"), redirect: () => (globalThis.document ? routes.to("admin.top") : null) },
  admin: { children: { top: { view: Text("admin top") }, users: { view: () => import("./users.tsx") } } } } });`,
  "users.tsx": `import { view } from "telmajs/dom"; export default view(() => <h1>users</h1>);`,
  "client.tsx": `import { createApp } from "telmajs"; import { hydrate, serverState } from "telmajs/dom"; import { loadPage, RouterView, syncRoutes } from "telmajs/router"; import { App, router, routes } from "./app.tsx";
const app = createApp({ root: App, router, snapshot: location.search ? undefined : serverState(), onError: (e) => { console.error(e); } }); await loadPage(app); hydrate(app, <RouterView />, document.getElementById("a")!); syncRoutes(app); Object.assign(window, { go: (name) => app.trySend(routes.Navigate, routes.to(name)) }); document.body.dataset.ready = "yes";`,
  "entry.tsx": `import { createServerApp } from "telmajs/server"; import { loadPage, RouterView } from "telmajs/router"; import { App, router, routes } from "./app.tsx";
export const urls = () => router.urls();
export async function render(url: URL) { const app = createServerApp({ root: App, router }); app.emit(routes.NavigateRequested, routes.parse(url)); await loadPage(app);
  return { status: app.ask(routes.current)?.name === "missing" ? 404 : 200, ...app.finish(<RouterView />), head: "<title>t</title>" }; }`,
};

/** pnpm test:browsers sets the others. */
const names = (process.env.BROWSERS ?? "chrome").split(",");

const made: string[] = [];
const warnings: string[] = [];
function project(changes: Record<string, string> = {}): { dir: string; config: InlineConfig } {
  const dir = mkdtempSync(join(import.meta.dirname, "../tmp-pages-"));
  made.push(dir);
  for (const [name, text] of Object.entries({ ...FILES, ...changes })) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const customLogger = { ...createLogger("silent"), warn: (text: string) => void warnings.push(text) };
  const at = { port: 0, host: "127.0.0.1" };
  return {
    dir,
    config: {
      root: dir,
      configFile: false,
      mode: "production",
      base: "/b/",
      customLogger,
      cacheDir: join(dir, "cache"),
      server: at,
      preview: at,
      plugins: [telma({ pages: "entry.tsx" })],
    },
  };
}
const build = async (config: InlineConfig) => (await createBuilder(config)).buildApp();
afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true })));

test.each([
  ["/b/", ""],
  ["/b/admin", "/b/admin"],
  ["/b/admin/", "/b/admin"],
  ["/b/admin/users", "/b/admin"],
  ["/b/admin/x/y", "/b/admin/x"],
  ["/b/administrator", ""],
  ["/b/admin.html", "/b/admin"],
  ["/b/index", "/b/index"],
  ["/b/index.html", ""],
  ["/b/%", ""],
  ["/b/%E6%97%A5", "/b/日"],
])("the template for %s is %j", (url, expected) => {
  const all = ["/b/admin", "/b/admin/x", "/b/index", "/b/日"];
  expect([templateOf(url, all), templateOf(url, all.toReversed())]).toEqual([expected, expected]);
});

test("addresses of files lead to their pages, unless a page has that URL itself", () => {
  const parseWith = (children: any) => {
    const routes = defineRoutes({ path: "/", children }, { base: "/b/" });
    return (url: string) => {
      const { name, params } = routes.parse(url) as any;
      return [name, ...Object.values(params)].join(" ");
    };
  };
  const plain = parseWith({
    home: { path: "" },
    about: { path: "about" },
    list: { path: "docs" },
    one: { path: "docs/:id" },
  });
  const urls = [
    "/b/index.html",
    "/b/index",
    "/b/about.html",
    "/b/about/index.html",
    "/b/none.html",
    "/b/docs.html",
    "/b/docs/a.html",
    "/b/docs/index",
  ];
  expect(urls.map(plain)).toEqual([
    "home",
    "home",
    "about",
    "about",
    "missing /b/none.html",
    "list",
    "one a.html",
    "one index",
  ]);
  const own = parseWith({ home: { path: "" }, index: { path: "index" } });
  expect(["/b/", "/b/index", "/b/index.html"].map(own)).toEqual(["home", "index", "home"]);
  const { tidy } = createTable({ path: "/", children: { about: { path: "about" } } }, { base: "/b/" });
  const tidied = ["/b/about.html", "/b/about", "/c/about.html"].map((path) => tidy(new URL(path, "http://a")));
  expect(tidied).toEqual(["/b/about", null, null]);
});

test("can be built in any mode", async () => {
  const { dir, config } = project();
  await build({ ...config, mode: "test" });
  warnings.length = 0;
  expect(readFileSync(join(dir, "dist/admin.html"), "utf8")).toContain("<h1>admin top</h1>");
});

test("a page at /index can't become a file", async () => {
  const { config } = project({
    "entry.tsx": FILES["entry.tsx"]!.replace("router.urls()", '["/b/", "/b/index", "/b/admin/index"]'),
  });
  await expect(build(config)).rejects.toThrow(
    /\/b\/index: static hosts show the same file for \/b\/\..*\n\/b\/admin\/index: static/s,
  );
});

describe.each(["built", "development"])("%s", (kind) => {
  let base: string;
  let close: () => Promise<void>;
  let dir: string;
  beforeAll(async () => {
    const { dir: at, config } = project();
    dir = at;
    let server;
    if (kind === "built") {
      await build(config);
      server = await preview(config);
    } else {
      server = await createServer({ ...config, mode: "development" });
      await server.listen();
    }
    close = () => server.close();
    base = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/b`;
  }, 30_000);
  afterAll(() => close());

  if (kind === "built")
    test("each page is in its template, and unused ones are pointed out", () => {
      const shell = (name: string) => readFileSync(join(dir, "dist", name), "utf8").match(/class="(\w+)"/)![1];
      expect(["index.html", "about.html", "admin.html", "admin/users.html", "old.html", "404.html"].map(shell)).toEqual(
        ["public", "public", "admin", "admin", "admin", "public"],
      );
      expect(existsSync(join(dir, "dist/templates"))).toBe(false);
      expect(warnings.filter((w) => w.includes("templates/"))).toEqual([
        "No page uses templates/unused.html, which is for /b/unused and the pages below it",
      ]);
    });

  describe.each(names)("%s", (name) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await (name === "chrome"
        ? chromium.launch({ channel: "chrome" })
        : { firefox, webkit }[name]!.launch());
    }, 30_000);
    afterAll(() => browser.close());

    test("moves keep each page in its template", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(e.message));
      page.on("console", (m) => {
        if (/error|warning/.test(m.type()) && !/favicon|404/.test(m.text() + m.location().url)) problems.push(m.text());
      });
      // Records a page drawn in the wrong template, even for a moment
      await page.addInitScript(() => {
        new MutationObserver(() => {
          const h1 = document.querySelector("h1")?.textContent ?? "",
            shell = document.querySelector("#shell")?.textContent;
          if (h1 && shell && /admin|users/.test(h1) !== (shell === "admin")) console.error(`"${h1}" in ${shell}`);
        }).observe(document, { subtree: true, childList: true, characterData: true });
      });
      const at = async (path: string, shell: string, title: string) => {
        await page.locator("body[data-ready]").waitFor();
        await expect
          .poll(
            async () =>
              [new URL(page.url()).pathname, await page.textContent("#shell"), await page.textContent("h1")].join(" "),
            { timeout: 8000 },
          )
          .toBe(`/b${path} ${shell} ${title}`);
        await page.locator("body[data-ready]").waitFor();
      };
      const isKept = () => page.evaluate(() => (window as any).kept === true);
      const keep = () => page.evaluate(() => void ((window as any).kept = true));

      await page.goto(`${base}/index.html`);
      await at("/", "public", "home");
      await keep();
      await page.click("#about");
      await at("/about", "public", "about");
      expect(await isKept()).toBe(true);
      await page.click("#users");
      await at("/admin/users", "admin", "users");
      expect(await isKept()).toBe(false);
      await keep();
      await page.click("#admin");
      await at("/admin", "admin", "admin top");
      expect(await isKept()).toBe(true);
      await page.goBack();
      await at("/admin/users", "admin", "users");
      await page.goBack();
      await at("/about", "public", "about");
      await page.goBack();
      await at("/", "public", "home");
      await page.goForward();
      await at("/about", "public", "about");
      await page.goForward();
      await at("/admin/users", "admin", "users");
      await page.click("#home");
      await at("/", "public", "home");
      await page.click("#send");
      await at("/admin/users", "admin", "users");
      await page.goBack();
      await at("/", "public", "home");
      await page.click("#go");
      await at("/admin/users", "admin", "users");
      await page.click("#home");
      await at("/", "public", "home");
      await page.click("#old");
      await at("/admin", "admin", "admin top");
      await page.goBack();
      await at("/", "public", "home");
      // A scenario is asked first, and what it owned is gone while the document loads
      await page.click("#todraft");
      await at("/draft", "public", "typed");
      await page.click("#admin");
      await page.waitForTimeout(100);
      await at("/draft", "public", "typed");
      await page.click("#leave");
      await at("/admin", "admin", "admin top");
      await page.goBack();
      await at("/draft", "public", "typed");
      await page.goto(`${base}/old`);
      await at("/admin", "admin", "admin top");
      expect(problems.filter((text) => !/historyLimit/.test(text))).toEqual([]);
      await page.close();
    }, 45_000);

    test("if the app goes elsewhere while the other template loads, that page is shown", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const go = (name: string, later?: string) =>
        page.evaluate(
          ([name, later]) => {
            const { go } = window as unknown as { go: (name: string) => void };
            document.body.removeAttribute("data-ready");
            if (later) setTimeout(go, 100, later);
            go(name!);
          },
          [name, later],
        );
      const at = async (path: string, title: string) => {
        await page.locator("body[data-ready]").waitFor();
        expect([new URL(page.url()).pathname, await page.textContent("h1")]).toEqual([`/b${path}`, title]);
      };
      let isStopped = false;
      await page.route("**/admin", async (route) => {
        if (isStopped) return route.fulfill({ status: 204 });
        await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue().catch(() => {}); // No longer wanted
      });
      await page.goto(`${base}/`);
      await at("/", "home");
      await go("admin.top", "about");
      await at("/about", "about");
      await go("admin.top", "about"); // Back to where it is
      await at("/about", "about");
      isStopped = true;
      await go("admin.top");
      await page.waitForTimeout(200);
      await go("home");
      await at("/", "home");
      await page.close();
    }, 30_000);

    test("a page that sends people on from the browser, and one that isn't found", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const h1 = page.locator("h1");
      await page.goto(`${base}/`);
      await page.goto(`${base}/later?fresh`); // Doesn't use the state from the server
      await expect.poll(() => page.locator("#shell").textContent()).toBe("admin");
      expect([new URL(page.url()).pathname, await h1.textContent()]).toEqual(["/b/admin", "admin top"]);
      await page.goBack();
      expect(new URL(page.url()).pathname).toBe("/b/"); // It replaced /later
      // A static host answers with 404.html, which is in index.html
      await page.goto(`${base}/admin/none`);
      await page.locator("body[data-ready]").waitFor();
      expect(await h1.textContent()).toBe("missing");
      await page.hover("#users");
      await page.waitForTimeout(150);
      await page.click("#about");
      await expect.poll(() => h1.textContent()).toBe("about");
      await page.close();
    }, 30_000);

    test("if loading the other template is stopped, links still lead out, and coming back shows the URL's page", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const h1 = page.locator("h1");
      const start = async () => {
        await page.goto(`${base}/`);
        await page.locator("body[data-ready]").waitFor();
      };
      // page.click would wait for the loading that is held up below.
      const clickUsers = () =>
        page.evaluate(() => void setTimeout(() => document.querySelector<HTMLElement>("#users")!.click()));
      let asked = 0;
      let release = () => {};
      await page.route("**/admin/users", async (route) => {
        asked++;
        await new Promise<void>((resolve) => (release = resolve));
        await route.fulfill({ status: 204 }); // The browser then stays where it is
      });
      await start();
      // The state changes while loading, which must not start the loading over. Chrome can't be told to click by then.
      await page.evaluate(() => {
        const click = () => document.querySelector<HTMLElement>("#send")!.click();
        document.addEventListener("click", () => setTimeout(click, 200), { once: true });
      });
      await clickUsers();
      await expect.poll(() => asked).toBe(1);
      await page.waitForTimeout(400);
      expect(asked).toBe(1);
      release();
      await page.waitForTimeout(100);
      expect(await h1.textContent()).toBe("home");
      await page.click("#about");
      await expect.poll(() => h1.textContent()).toBe("about");

      await start();
      await clickUsers();
      await expect.poll(() => asked).toBe(2);
      release();
      await page.waitForTimeout(100);
      await page.evaluate(() => {
        document.body.dataset.old = "yes";
        dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      await page.locator("body[data-ready]:not([data-old])").waitFor();
      expect(await h1.textContent()).toBe("home");
      await page.close();
    }, 30_000);
  });
});

test("changing a template reloads the pages during development", async () => {
  const { dir, config } = project();
  const server = await createServer({ ...config, mode: "development" });
  const send = vi.spyOn(server.ws, "send");
  try {
    await server.listen();
    let count = 0;
    const change = () => {
      writeFileSync(join(dir, "templates/admin.html"), html(`changed${count++}`)); // It may not be watching yet
      return send.mock.calls.map(([payload]) => payload);
    };
    await expect.poll(change, { interval: 200, timeout: 4000 }).toContainEqual({ type: "full-reload" });
  } finally {
    await server.close();
  }
});
