// Checks what was built in dist/, in Chrome and by following every link. Build first: pnpm docs:check does both.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import pw, { type Browser, type BrowserContextOptions, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const BASE = "/telma/";

const files = readdirSync(dist, { recursive: true, encoding: "utf8" }).filter(
  // Demos are pages of the examples, not of the site.
  (name) => name.endsWith(".html") && !name.startsWith("demos"),
);

test("shows the licenses of the libraries in the site", () => {
  const text = readFileSync(join(dist, "licenses.txt"), "utf8");
  // Telma, Immer, MiniSearch, Mermaid, and what Mermaid contains.
  for (const holder of ["tana-gh", "Michel Weststrate", "Luca Ongaro", "Knut Sveidqvist", "Mike Bostock"])
    assert.match(text, new RegExp(`Copyright.*${holder}`));
  assert.match(text, /@braintree\/sanitize-url/);
  assert.match(text, /mermaid-ascii/);
});

describe("links", () => {
  const idsOf = (file: string) =>
    new Set([...readFileSync(join(dist, file), "utf8").matchAll(/ id="([^"]*)"/g)].map((m) => m[1]!));

  for (const file of files) {
    test(file, () => {
      const html = readFileSync(join(dist, file), "utf8");
      const links = [...html.matchAll(/<[^>]* (?:href|src)="([^"]*)"/g)].map((m) => m[1]!);
      assert.ok(links.length > 5);
      const broken = links.filter((link) => {
        const url = new URL(link, `http://site${BASE}${file}`);
        if (url.host !== "site") return false;
        if (!url.pathname.startsWith(BASE)) return true;
        const name = url.pathname.slice(BASE.length) || "index";
        const target = existsSync(join(dist, `${name}.html`)) ? `${name}.html` : name;
        if (!existsSync(join(dist, target))) return true;
        return url.hash !== "" && !idsOf(target).has(decodeURIComponent(url.hash.slice(1)));
      });
      assert.deepEqual(broken, []);
    });
    test(`${file} has no repeated IDs`, () => {
      const all = [...readFileSync(join(dist, file), "utf8").matchAll(/ id="([^"]*)"/g)].map((m) => m[1]!);
      assert.equal(new Set(all).size, all.length);
    });
  }
});

describe("in the browser", { concurrency: 4 }, () => {
  let server: PreviewServer;
  let browser: Browser;
  let origin: string;

  before(async () => {
    server = await preview({ configFile: join(root, "vite.config.ts"), logLevel: "error", preview: { port: 0 } });
    origin = `http://localhost:${(server.httpServer.address() as { port: number }).port}`;
    browser = await pw.chromium.launch({ channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
    await server?.close();
  });

  /** Runs in a new, empty browser, and fails if anything appears in the console. */
  async function visit(path: string, use: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...options });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(String(e)));
      page.on("console", (m) => {
        // Chrome itself reports the 404 of a page that isn't there.
        if (["error", "warning"].includes(m.type()) && !m.text().includes("404")) problems.push(m.text());
      });
      await page.goto(origin + BASE + path);
      if (options.javaScriptEnabled !== false) await started(page);
      await use(page);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  }
  /** The page has been taken over once the history entry is marked. */
  const started = (page: Page) => page.waitForFunction(() => history.state !== null);
  const scrollOf = (page: Page) => page.evaluate(() => Math.round(scrollY));
  const heading = (page: Page) => page.locator("article h1");
  const waitForScroll = (page: Page, y: number) =>
    page.waitForFunction((expected) => Math.abs(scrollY - expected) < 3, y);

  test("moves between pages without loading them again, and restores the scroll position", () =>
    visit("quick-start", async (page) => {
      await page.evaluate(() => Object.assign(window, { isSame: true }));
      await page.evaluate(() => scrollTo(0, 1200));
      await waitForScroll(page, 1200);
      await page.locator("#sidebar a[href$='/guide/scenarios']").click();
      await heading(page).filter({ hasText: "Scenarios" }).waitFor();
      await waitForScroll(page, 0);
      assert.equal(page.url(), `${origin}${BASE}guide/scenarios`);
      assert.equal(await page.title(), "Scenarios | Telma");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "content");

      await page.goBack();
      await heading(page).filter({ hasText: "Quick Start" }).waitFor();
      await waitForScroll(page, 1200);
      assert.equal(await page.title(), "Quick Start | Telma");
      await page.goForward();
      await heading(page).filter({ hasText: "Scenarios" }).waitFor();
      await waitForScroll(page, 0);
      assert.equal(await page.evaluate(() => "isSame" in window), true);
    }));

  test("goes to a heading, on the same page and on another", () =>
    visit("guide/scenarios", async (page) => {
      const topOf = (id: string) =>
        page.waitForFunction((id) => {
          const top = document.getElementById(id)?.getBoundingClientRect().top;
          return top !== undefined && top > 55 && top < 110;
        }, id);
      await page.locator(".outline").getByText("Wrapping several steps", { exact: true }).click();
      await topOf("wrapping-several-steps");
      assert.match(page.url(), /scenarios#wrapping-several-steps$/);
      await page.locator('.outline a[aria-current="location"]').filter({ hasText: "Wrapping several steps" }).waitFor();
      await page.goBack();
      await waitForScroll(page, 0);

      await page.locator('article a[href$="/guide/combining#keeping-a-store-for-each-item"]').first().click();
      await topOf("keeping-a-store-for-each-item");
      assert.match(page.url(), /combining#keeping-a-store-for-each-item$/);
    }));

  test("opening a link to a heading, and reloading, keep the position", () =>
    visit("guide/scenarios#errors", async (page) => {
      assert.ok((await scrollOf(page)) > 1000);
      await page.evaluate(() => scrollTo(0, 3000));
      await waitForScroll(page, 3000);
      // Chrome records the position a moment after scrolling, and going faster than that loses it.
      await page.waitForTimeout(300);
      await page.reload();
      await started(page);
      await waitForScroll(page, 3000);
    }));

  test("finds functions in the API reference, and sets them apart from each other", () =>
    visit("quick-start", async (page) => {
      await page.keyboard.press("/");
      await page.keyboard.type("storeEach");
      await page.locator("dialog a[href*='/api/state#']").first().click();
      await page.waitForURL("**/api/state#*");
      await page.locator("#storeeach").waitFor(); // The URL changes before the article is loaded
      const gaps = await page.$$eval("article h3:has(> code:first-child)", (all) =>
        all.map((h3) => [h3.previousElementSibling!.matches("h2, h2 + p"), getComputedStyle(h3).marginTop]),
      );
      const between = gaps.filter(([isFirst]) => !isFirst).map(([, margin]) => margin);
      assert.ok(between.length > 5);
      assert.deepEqual([...new Set(between)], ["54px"]);
    }));
  test("searches with the keyboard", () =>
    visit("quick-start", async (page) => {
      await page.keyboard.press("Control+k");
      await page.keyboard.type("in parallel");
      const options = page.getByRole("option");
      await options.first().waitFor();
      assert.match((await options.first().textContent())!, /parallel/);
      await page.keyboard.press("ArrowDown");
      assert.equal(await options.nth(1).getAttribute("aria-selected"), "true");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Enter");
      await heading(page).filter({ hasText: "Combining scenarios" }).waitFor();
      assert.match(page.url(), /combining#running-any-number-of-things-in-parallel$/);
      assert.equal(await page.locator("dialog").count(), 0);
      await page.waitForFunction(() => scrollY > 300);
    }));

  test("finds a function by its name, and explanations by other words", () =>
    visit("quick-start", async (page) => {
      await page.keyboard.press("Control+k");
      const first = page.getByRole("option").first().locator("strong");
      for (const name of ["goTo", "when", "run", "Show"]) {
        await page.getByRole("combobox").fill(name);
        await first.getByText(name, { exact: true }).waitFor();
      }
      await page.getByRole("combobox").fill("redirect");
      await first.getByText("Sending people elsewhere", { exact: true }).waitFor();
    }));

  test("the wheel scrolls the menu anywhere to the left of the article", () =>
    visit(
      "guide/scenarios",
      async (page) => {
        const menuScroll = () => page.locator("#sidebar").evaluate((menu) => menu.scrollTop);
        await page.mouse.move(20, 400);
        await page.mouse.wheel(0, 150);
        await page.waitForFunction(() => document.querySelector("#sidebar")!.scrollTop > 100);
        // Also at its end, the article stays.
        await page.mouse.wheel(0, 5000);
        await page.waitForTimeout(300);
        await page.mouse.wheel(0, 500);
        await page.waitForTimeout(300);
        assert.ok((await menuScroll()) > 100);
        assert.equal(await scrollOf(page), 0);
        await page.mouse.move(960, 400);
        await page.mouse.wheel(0, 300);
        await page.waitForFunction(() => scrollY > 200);
      },
      { viewport: { width: 1920, height: 700 } },
    ));

  test("no page sticks out on narrow screens", () =>
    visit(
      "",
      async (page) => {
        const wide: string[] = [];
        for (const file of files) {
          await page.goto(`${origin}${BASE}${file}`);
          if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))) wide.push(file);
        }
        assert.deepEqual(wide, []);
      },
      { viewport: { width: 320, height: 700 } },
    ));

  test("closes the search with Esc, and by clicking a result", () =>
    visit("guide/state", async (page) => {
      await page.getByRole("button", { name: "Search" }).click();
      await page.keyboard.type("zzzzzz");
      await page.getByText("Nothing was found.").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
      await page.keyboard.press("/");
      assert.equal(await page.locator("dialog input").inputValue(), "");
      await page.keyboard.type("time travel");
      await page.getByRole("option").first().click();
      await page.locator("dialog").waitFor({ state: "detached" });
      await page.waitForURL(/\/guide\/saving/); // Once the view of the page is loaded
    }));

  test("shows the logo for the theme, even before the script starts", async () => {
    const shownIn = (page: Page) =>
      page.locator("img.logo:visible").evaluateAll((images) =>
        (images as HTMLImageElement[]).map(({ src, naturalWidth }) => {
          return naturalWidth > 0 ? /horizontal-(light|dark)/.exec(src)![1] : "missing";
        }),
      );
    // Dark at first, whatever the system uses.
    for (const colorScheme of ["light", "dark"] as const) {
      for (const javaScriptEnabled of [true, false]) {
        await visit(
          "",
          async (page) => {
            assert.deepEqual(await shownIn(page), ["dark", "dark"]);
            assert.equal(await heading(page).getByRole("img", { name: "Telma" }).count(), 1);
            if (!javaScriptEnabled) return;
            await page.getByRole("button", { name: "Switch to the light theme" }).click();
            await page.waitForLoadState("networkidle");
            assert.deepEqual(await shownIn(page), ["light", "light"]);
          },
          { colorScheme, javaScriptEnabled },
        );
      }
    }
  });
  test("remembers the theme and the package manager", () =>
    visit("quick-start", async (page) => {
      const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
      const icon = () => page.locator(".theme-button svg:visible").getAttribute("class");
      assert.equal(await background(), "rgb(7, 37, 39)");
      assert.equal(await icon(), "in-dark");
      await page.getByRole("button", { name: "Switch to the light theme" }).click();
      assert.equal(await background(), "rgb(230, 246, 244)");
      assert.equal(await icon(), "in-light");
      await page.getByRole("button", { name: "pnpm", exact: true }).first().click();
      assert.equal(await page.getByText("npm install telmajs").first().isVisible(), false);
      assert.equal(await page.getByText("pnpm add telmajs").first().isVisible(), true);
      await page.reload();
      await page.getByRole("button", { name: "Switch to the dark theme" }).waitFor();
      assert.equal(await background(), "rgb(230, 246, 244)");
      await page.waitForFunction(() => document.querySelector('[aria-pressed="true"]')?.textContent === "pnpm");
    }));

  test("copies code", () =>
    visit(
      "quick-start",
      async (page) => {
        const block = page.locator(".code").filter({ hasText: "// vite.config.ts" });
        await block.hover();
        await block.getByRole("button").click();
        await block.getByText("Copied").waitFor();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(copied, /^\/\/ vite\.config\.ts\nimport \{ defineConfig \} from "vite";\n/);
        await block.getByText("Copy", { exact: true }).waitFor();
      },
      { permissions: ["clipboard-read", "clipboard-write"] },
    ));

  test("has a menu on narrow screens, and nothing sticks out", () =>
    visit(
      "",
      async (page) => {
        const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        assert.ok(await fits());
        assert.equal(await page.locator("#sidebar").isVisible(), false);
        await page.getByRole("button", { name: "Menu" }).click();
        await page.locator("#sidebar a[href$='/guide/scenarios']").click();
        await heading(page).filter({ hasText: "Scenarios" }).waitFor();
        assert.equal(await page.locator("#sidebar").isVisible(), false);
        assert.ok(await fits());
      },
      { viewport: { width: 390, height: 844 }, hasTouch: true },
    ));

  test("draws diagrams in the colors of the theme", () =>
    visit("guide/scenarios", async (page) => {
      const image = page.getByRole("img", { name: "The checkout scenario" }).filter({ visible: true });
      assert.match((await image.getAttribute("src"))!, /-dark\.svg$/);
      await image.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.images].some((i) => i.alt && i.complete && i.naturalWidth > 100));
      await page.getByRole("button", { name: "Switch to the light theme" }).click();
      assert.match((await image.getAttribute("src"))!, /-light\.svg$/);
    }));

  test("marks the step that an example is in", () =>
    visit("", async (page) => {
      const demo = page.frameLocator(".demo iframe");
      const current = (step: string) => page.locator(".step.current").filter({ hasText: new RegExp(`^\\s*${step}: `) });
      await page.locator(".demo").scrollIntoViewIfNeeded();
      await current("idle").waitFor();
      await demo.getByRole("button", { name: "Add an item" }).click();
      await demo.getByRole("button", { name: "Buy" }).click();
      await current("paying").waitFor();
      assert.equal(await page.locator(".step.current").count(), 1);
      await page.getByText("On CheckoutPressed, checkout: idle → paying").waitFor();
      await page.reload();
      await current("paying").waitFor();
      await current("done").waitFor();
    }));

  test("examples don't move the page or take the focus until they are used", () =>
    visit("examples/articles", async (page) => {
      const demo = page.frameLocator(".demo iframe");
      await demo.getByRole("link", { name: "Introduction" }).waitFor();
      assert.equal(await scrollOf(page), 0);
      assert.notEqual(await page.evaluate(() => document.activeElement!.tagName), "IFRAME");
      await demo.getByRole("link", { name: "Introduction" }).click();
      await demo.getByLabel("Title").waitFor();
      assert.equal(await page.frames()[1]!.evaluate(() => document.activeElement!.tagName), "INPUT");
    }));

  test("the back button works inside an example, and then leaves it", () =>
    visit("guide/state", async (page) => {
      const back = () => page.evaluate(() => history.back());
      await page.locator("#sidebar a[href$='/examples/articles']").click();
      const demo = page.frameLocator(".demo iframe");
      await demo.getByRole("link", { name: "Introduction" }).click();
      await demo.getByLabel("Title").fill("Changed");
      await back();
      await demo.getByRole("button", { name: "Discard" }).click();
      await demo.getByRole("link", { name: "Introduction" }).waitFor();
      assert.match(page.url(), /examples\/articles$/);
      await back();
      await heading(page).filter({ hasText: "State and messages" }).waitFor();
    }));

  test("an example on a page of its own keeps its URL and draft when reloaded", () =>
    visit("examples/articles", async (article) => {
      const opened = article.waitForEvent("popup");
      await article.getByRole("link", { name: "Open in a new tab" }).click();
      const page = await opened;
      page.setDefaultTimeout(5000);
      await page.getByRole("link", { name: "Pages and URLs" }).click();
      await page.getByLabel("Title").fill("Changed");
      assert.match(page.url(), /demos\/articles\/articles\/3$/);
      await page.reload();
      await page.getByLabel("Title").waitFor();
      assert.equal(await page.getByLabel("Title").inputValue(), "Changed");
    }));

  test("an example keeps its draft when the page is reloaded or left, until it is started over", () =>
    visit("examples/articles", async (page) => {
      const demo = page.frameLocator(".demo iframe");
      const title = demo.getByLabel("Title");
      await demo.getByRole("link", { name: "Introduction" }).click();
      await title.fill("Changed");
      const isKept = async () => {
        await title.waitFor();
        // Time for a dialog to appear, if it took this as leaving.
        await page.waitForTimeout(300);
        assert.equal(await title.inputValue(), "Changed");
        assert.equal(await demo.locator("dialog").count(), 0);
      };
      await page.reload();
      await isKept();
      await page.locator("#sidebar a[href$='/examples/board']").click();
      await demo.getByRole("button", { name: "Disconnect" }).waitFor();
      await page.locator("#sidebar a[href$='/examples/articles']").click();
      await isKept();
      await demo.getByRole("button", { name: "Start over" }).click();
      await demo.getByRole("link", { name: "Introduction" }).waitFor();
    }));

  test("examples have the devtools only on a page of their own", () =>
    visit("examples/checkout", async (page) => {
      const requests: string[] = [];
      page.context().on("request", (request) => requests.push(request.url()));
      const isLoaded = (name: string) => requests.some((url) => url.includes(name));
      await page.reload();
      await page.frameLocator(".demo iframe").getByRole("button", { name: "Add an item" }).waitFor();
      assert.equal(await page.frames()[1]!.locator("telma-devtools").count(), 0);
      assert.ok(!isLoaded("/button-"));

      const opened = page.waitForEvent("popup");
      await page.getByRole("link", { name: "Open in a new tab" }).click();
      const tab = await opened;
      tab.setDefaultTimeout(5000);
      const problems: string[] = [];
      tab.on("pageerror", (e) => problems.push(String(e)));
      await tab.getByRole("button", { name: "Add an item" }).click();
      await tab.getByRole("button", { name: "Buy" }).click();
      assert.ok(!isLoaded("mermaid"));
      await tab.getByRole("button", { name: "Devtools" }).click();
      const panel = tab.frameLocator("iframe[title=Devtools]");
      await panel.locator(".diagram .node.current").filter({ hasText: "paying" }).waitFor();
      await panel.getByText("examples/checkout/scenario.ts").waitFor();
      await panel.getByRole("button", { name: "emit AddPressed" }).click();
      await tab.getByText("Viewing the past").waitFor();
      await tab.getByRole("button", { name: "Buy" }).waitFor();
      assert.deepEqual(problems, []);
    }));

  test("logs in again in the middle of a payment", () =>
    visit("examples/reauth", async (page) => {
      const demo = page.frameLocator(".demo iframe");
      await demo.getByRole("button", { name: "Add an item" }).click();
      await demo.getByRole("button", { name: "Buy" }).click();
      await demo.locator("form input").fill("1234");
      assert.equal(await page.locator(".step.current").count(), 4);
      // The code is folded, and scrolls to where the example is.
      assert.ok(
        (await page
          .locator(".long pre")
          .first()
          .evaluate((pre) => pre.scrollTop)) > 300,
      );
      await demo.getByRole("button", { name: "Confirm" }).click();
      await demo.getByText("receipt").waitFor();
      await page.getByRole("button", { name: "Show all" }).first().click();
      assert.equal(await page.getByRole("button", { name: "Show all" }).count(), 1);
    }));

  test("notices when someone else changes the open card", () =>
    visit("examples/board", async (page) => {
      const demo = page.frameLocator(".demo iframe");
      await demo.getByRole("button", { name: "Someone rewrites it" }).click();
      await demo.locator(".card .title").first().click();
      await demo.getByLabel("Title").fill("Mine");
      await demo.getByRole("button", { name: "Keep editing mine" }).click();
      assert.equal(await demo.getByLabel("Title").inputValue(), "Mine");
    }));

  test("examples follow the theme", () =>
    visit("examples/checkout", async (page) => {
      const color = () => page.frames()[1]!.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      await page.frameLocator(".demo iframe").getByRole("button", { name: "Add an item" }).waitFor();
      assert.equal(await color(), "dark");
      await page.locator(".theme-button").click();
      assert.equal(await color(), "light");
      await page.reload();
      await page.frameLocator(".demo iframe").getByRole("button", { name: "Add an item" }).waitFor();
      assert.equal(await color(), "light");
      // In a tab of its own too.
      await page.goto(`${origin}${BASE}demos/checkout/`);
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "light");
    }));

  test("shows a page for addresses that don't exist", () =>
    visit("nowhere", async (page) => {
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      assert.equal(page.url(), `${origin}${BASE}nowhere`);
      await page.getByText("Go to the top page").click();
      await page.getByRole("heading", { name: "Telma", exact: true }).waitFor();
      assert.equal(page.url(), `${origin}${BASE}`);
    }));

  test("the addresses of the files themselves work too, and are tidied", async () => {
    for (const [file, title, address] of [
      [
        "guide/state.html#changing-state-with-commands",
        "State and messages",
        "guide/state#changing-state-with-commands",
      ],
      ["index.html", "Telma", ""],
    ] as const) {
      await visit(file, async (page) => {
        await page.waitForURL(origin + BASE + address);
        // Time for it to change to "Page not found", if the address isn't understood.
        await page.waitForTimeout(200);
        assert.equal(await page.getByRole("heading", { name: title, level: 1 }).count(), 1);
      });
    }
  });

  test("the back button closes the menu and the search", () =>
    visit(
      "quick-start",
      async (page) => {
        await page.getByRole("button", { name: "Menu" }).click();
        await page.locator("#sidebar a[href$='/guide/scenarios']").click();
        await heading(page).filter({ hasText: "Scenarios" }).waitFor();
        await page.getByRole("button", { name: "Menu" }).click();
        await page.getByRole("button", { name: "Search" }).click();
        await page.locator("dialog").waitFor();
        await page.goBack();
        await heading(page).filter({ hasText: "Quick Start" }).waitFor();
        await page.locator("dialog").waitFor({ state: "detached" });
        assert.equal(await page.locator("#sidebar").isVisible(), false);
      },
      { viewport: { width: 390, height: 844 } },
    ));

  test("says so when a page can't be loaded", () =>
    visit("quick-start", async (page) => {
      // Make the module fail in a way that doesn't appear in the console.
      await page.route(/scenarios\.md-.*\.js/, (route) =>
        route.fulfill({ contentType: "text/javascript", body: "throw new Error('broken')" }),
      );
      await page.locator("#sidebar a[href$='/guide/scenarios']").click();
      await page.getByRole("alert").waitFor();
      assert.equal(await heading(page).textContent(), "Quick Start");
      assert.match((await page.getByRole("link", { name: "Reload" }).getAttribute("href"))!, /\/guide\/scenarios$/);
    }));

  test("can be read without JavaScript", () =>
    visit(
      "guide/overview",
      async (page) => {
        assert.equal(await heading(page).textContent(), "Overview");
        assert.equal(await page.getByRole("button").filter({ visible: true }).count(), 0);
        await page.locator("#sidebar").getByText("Quick Start").click();
        await page.waitForURL(`${origin}${BASE}quick-start`);
        assert.equal(await heading(page).textContent(), "Quick Start");
      },
      { javaScriptEnabled: false },
    ));
});
