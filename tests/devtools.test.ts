import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { build, createServer, preview, type InlineConfig, type Rolldown, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { telma, type TelmaOptions } from "../src/compiler/vite.ts";
import { createApp, store, type App } from "../src/index.ts";
import { record } from "./record.ts";

const ROOT = resolve(import.meta.dirname, "..");
let browser: Browser;
const cleanups: ((failed: boolean) => unknown)[] = [];

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
afterAll(() => browser.close());
afterEach(async ({ task }) => {
  const failed = task.result?.state === "fail";
  for (const clean of cleanups.splice(0).reverse()) await clean(failed);
});

const configOf = (root: string, options?: TelmaOptions, more?: InlineConfig): InlineConfig => ({
  configFile: false,
  root,
  mode: "development",
  logLevel: "silent",
  plugins: [telma(options)],
  ...more,
});

async function serve(config: InlineConfig): Promise<ViteDevServer> {
  // Other tests run dev servers at the same time, so don't share the cache.
  const cacheDir = join(ROOT, "node_modules/.vite/devtools-test");
  const server = await createServer({ ...config, cacheDir, server: { host: "127.0.0.1", port: 5290 } });
  cleanups.push(() => server.close());
  await server.listen();
  return server;
}

async function visit(server: ViteDevServer): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  cleanups.push(await record(context));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(server.resolvedUrls!.local[0]!);
  return { page, errors };
}

const panelOf = (page: Page) => page.frameLocator("telma-devtools iframe");

test(
  "the corner button opens the devtools, which show the flow diagram and can be closed",
  { timeout: 20_000 },
  async () => {
    const { page, errors } = await visit(await serve(configOf(`${ROOT}/examples/reauth`)));
    const button = page.getByRole("button", { name: "Devtools" });
    await button.click();
    const panel = panelOf(page);

    await panel.getByRole("button", { name: "checkout" }).click();
    await panel.locator(".diagram svg", { hasText: "ClearCart" }).waitFor();
    // Text in the diagram wraps, and the spaces at line ends disappear.
    const diagram = (await panel.locator(".diagram").textContent())!.replace(/\s/g, "");
    expect(diagram).toContain("lockcart");
    expect(diagram).toContain("payfailed[errorinstanceofSessionExpired]");
    await expect.poll(() => panel.locator(".location").textContent()).toContain("examples/reauth/scenario.ts:");

    // The buttons for choosing a scenario stay visible when a large diagram is scrolled.
    await page.setViewportSize({ width: 360, height: 900 });
    const { scrolled, left, top } = await panel.locator("nav").evaluate((nav) => {
      const flow = nav.closest(".flow")!;
      flow.scrollTo(9999, 9999);
      const area = flow.getBoundingClientRect();
      const { left, top } = nav.getBoundingClientRect();
      return { scrolled: Math.min(flow.scrollLeft, flow.scrollTop), left: left - area.left, top: top - area.top };
    });
    expect(scrolled).toBeGreaterThan(0);
    expect([left, top]).toEqual([16, 0]);

    await page.getByRole("button", { name: "Close" }).click();
    await page.locator("telma-devtools iframe").waitFor({ state: "detached" });
    expect(await page.evaluate(() => document.activeElement?.localName)).toBe("telma-devtools");

    // The chosen scenario is remembered.
    await button.click();
    await panel.locator("[aria-current=true]", { hasText: "checkout" }).waitFor();
    await page.getByRole("button", { name: "Close" }).click();
    await page.locator("telma-devtools iframe").waitFor({ state: "detached" });
    expect(errors).toEqual([]);
  },
);

test(
  "the diagram in another tab shows the current position, following actions and time travel",
  { timeout: 20_000 },
  async () => {
    const { page: app } = await visit(await serve(configOf(`${ROOT}/examples/reauth`)));
    await app.getByRole("button", { name: "Devtools" }).click();
    const popup = app.waitForEvent("popup");
    await app.getByRole("link", { name: "Open in a new tab" }).click();
    await app.getByRole("button", { name: "Close" }).click();
    const panel = await popup;
    panel.setDefaultTimeout(8000);
    // Even on a small screen, it scrolls until the current position is visible.
    await panel.setViewportSize({ width: 400, height: 300 });
    await panel.getByRole("button", { name: "checkout" }).click();

    const expectAt = async (status: string, step: string | null, past = false) => {
      await expect.poll(() => panel.getByRole("status").textContent(), { timeout: 5000 }).toBe(status);
      const marks = await panel.locator(".node.current").evaluateAll((nodes) =>
        nodes.map((node) => {
          const { top, bottom } = node.getBoundingClientRect();
          const visible = top >= 0 && bottom <= innerHeight;
          return [node.querySelector("text")!.textContent!.trim(), node.matches(".past"), visible];
        }),
      );
      expect(marks).toEqual(step === null ? [] : [[expect.stringMatching(`^${step}`), past, true]]);
    };
    // Background tabs render only once a second, and ordinary clicks become slow waiting for that.
    const press = (button: Locator) => button.evaluate((element: HTMLElement) => element.click());
    await expectAt("Current step: idle", "idle");
    await press(app.getByRole("button", { name: "Add an item" }));
    await press(app.getByRole("button", { name: "Buy" }));
    await expectAt("Current step: reauth", "reauth");
    expect(await panel.locator("nav").textContent()).toContain("login: asking");

    // A called scenario is shown too, but only while it is running.
    await panel.getByRole("button", { name: /^login/ }).click();
    await expectAt("Current step: asking", "asking");
    await press(app.getByRole("button", { name: "Cancel" }));
    await expectAt("Not running now", null);

    await panel.getByRole("button", { name: /^checkout/ }).click();
    await expectAt("Current step: idle", "idle");
    const past = panel.locator("aside li button", { hasText: "idle -> paying" });
    const seq = /#(\d+)/.exec((await past.textContent())!)![1];
    await press(past);
    await expectAt(`Step at history #${seq}: paying`, "paying", true);
    await press(panel.getByRole("button", { name: "Return to present" }));
    await expectAt("Current step: idle", "idle");

    // Running the same app in another tab doesn't mix the two up.
    const other = await app.context().newPage();
    await other.goto(app.url());
    await other.getByRole("button", { name: "Add an item" }).click();
    await other.getByRole("button", { name: "Buy" }).click();
    await other.locator("form").waitFor();
    await expectAt("Current step: idle", "idle");
    await other.close();

    await app.reload();
    await expectAt("Current step: idle", "idle");
    await app.close();
    await expectAt("Not connected to the app's page", null);
  },
);

/** A small app for trying the history and time travel. Values appear only on the page and in messages. */
function writeApp(options = ""): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "telma-devtools-")));
  cleanups.push(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, "main.ts"),
    `import { command, createApp, store } from "telmajs";
     const S = store("s", { state: { text: "" } });
     const Set = command("SetText", S, (s, text) => { s.text = text; });
     const make = (Root) => createApp({ root: Root${options} });
     const app = make(S);
     const input = document.querySelector("input");
     const show = () => { input.value = app.ask(S).text; };
     input.oninput = () => app.trySend(Set, input.value);
     app.onCommit(show);
     globalThis.app = app;
     globalThis.addSecond = () => { globalThis.second = make(store("second")); };`,
  );
  writeFileSync(
    join(dir, "index.html"),
    `<link rel="icon" href="data:," /><body style="margin:0"><input /><script type="module" src="/main.ts"></script></body>`,
  );
  return dir;
}
const ALIAS = { resolve: { alias: { telmajs: `${ROOT}/src/index.ts` } } };

test("the past can be shown from the history, then left or resumed from", { timeout: 20_000 }, async () => {
  const { page, errors } = await visit(await serve(configOf(writeApp(", historyLimit: 4"), {}, ALIAS)));
  const heard = page.evaluate(
    () =>
      new Promise<string>((done) => {
        const all: unknown[] = [];
        new BroadcastChannel("telma-devtools").onmessage = ({ data }) => {
          all.push(data);
          if (JSON.stringify(data).includes("#2 ")) done(JSON.stringify(all));
        };
      }),
  );
  await page.getByRole("button", { name: "Devtools" }).click();
  const panel = panelOf(page);
  const entries = panel.locator("aside li button");
  const input = page.locator("input");
  await panel.getByText("#0 start s").waitFor();
  // The history works even if there is no scenario to draw.
  await panel.getByText("No scenarios found").waitFor();
  await input.pressSequentially("QZ");
  await entries.first().filter({ hasText: "#2 send SetText" }).waitFor();
  expect(await heard).not.toMatch(/Q/);

  await entries.filter({ hasText: "#1 " }).click();
  await expect.poll(() => input.inputValue()).toBe("Q");
  expect(await panel.locator("aside [aria-current=true]").textContent()).toContain("#1 ");
  await page.getByText("Viewing the past: #1").waitFor();
  expect(await page.evaluate(() => document.body.inert)).toBe(true);
  await page.getByRole("button", { name: "Return to present" }).click();
  await expect.poll(() => input.inputValue()).toBe("QZ");
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  expect(await page.getByRole("button", { name: "Return to present" }).count()).toBe(0);
  expect(await panel.locator("aside [aria-current=true]").count()).toBe(0);

  await entries.filter({ hasText: "#1 " }).click();
  await panel.getByRole("button", { name: "Resume from here" }).click();
  await entries.first().filter({ hasText: "#3 resume #1" }).waitFor();
  expect(await input.inputValue()).toBe("Q");
  expect(await page.evaluate(() => document.body.inert)).toBe(false);

  // Entries over the limit disappear from the open panel too.
  await input.pressSequentially("xy");
  await entries.first().filter({ hasText: "#5 " }).waitFor();
  expect((await entries.allTextContents()).map((text) => text.slice(0, 2))).toEqual(["#5", "#4", "#3", "#2"]);

  // When the app shows the past by itself, it stays operable.
  await page.evaluate(() => (globalThis as any).app.travel(3));
  await panel.locator("aside [aria-current=true]", { hasText: "#3 " }).waitFor();
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await page.evaluate(() => (globalThis as any).app.returnToLive());

  // A second app's history gets its own list. Disposing it while showing the past makes the page operable again.
  await page.evaluate(() => (globalThis as any).addSecond());
  await panel.getByRole("heading", { name: "History: second" }).waitFor();
  await panel.getByText("#0 start second").click();
  await page.waitForFunction(() => document.body.inert);
  expect(await page.evaluate(() => (globalThis as any).app.viewing)).toBe(null);
  await page.evaluate(() => (globalThis as any).second.dispose());
  expect(await page.evaluate(() => document.body.inert)).toBe(false);
  await panel.getByRole("heading", { name: "History: second" }).waitFor({ state: "detached" });
  expect(errors).toEqual([]);
});

test("docks beside the app without covering it, and remembers the side and size", { timeout: 20_000 }, async () => {
  const { page } = await visit(await serve(configOf(writeApp(), {}, ALIAS)));
  await page.setViewportSize({ width: 1000, height: 800 });
  const dock = page.getByRole("region", { name: "Devtools" });
  const padding = () =>
    page.evaluate(() => {
      const { paddingBottom, paddingRight } = getComputedStyle(document.documentElement);
      return [paddingBottom, paddingRight];
    });
  await page.getByRole("button", { name: "Devtools" }).click();
  expect(await dock.boundingBox()).toEqual({ x: 0, y: 440, width: 1000, height: 360 });
  expect(await padding()).toEqual(["360px", "0px"]);

  await page.getByRole("button", { name: "Dock right" }).click();
  expect(await dock.boundingBox()).toEqual({ x: 550, y: 0, width: 450, height: 800 });
  // Passing over the iframe doesn't let go of it.
  await page.mouse.move(550, 400);
  await page.mouse.down();
  await page.mouse.move(800, 400, { steps: 3 });
  await page.mouse.move(700, 400, { steps: 3 });
  await page.mouse.up();
  await page.mouse.move(400, 400);
  expect(await padding()).toEqual(["0px", "300px"]);
  await page.getByRole("separator").press("ArrowLeft");
  expect(await padding()).toEqual(["0px", "350px"]);

  await page.reload();
  await panelOf(page).getByText("#0 start s").waitFor();
  expect(await padding()).toEqual(["0px", "350px"]);
  await page.getByRole("button", { name: "Close" }).click();
  expect(await padding()).toEqual(["0px", "0px"]);
});

test("using the history without setting a limit warns once during development", { timeout: 20_000 }, async () => {
  const warningsWith = async (options: string) => {
    const server = await serve(configOf(writeApp(options), {}, ALIAS));
    const { page } = await visit(server);
    const warnings: string[] = [];
    page.on("console", (message) => message.type() === "warning" && warnings.push(message.text()));
    // Using it from the devtools doesn't warn.
    await page.getByRole("button", { name: "Devtools" }).click();
    await panelOf(page).getByText("#0 start s").click();
    await page.getByRole("button", { name: "Return to present" }).click();
    expect(warnings).toEqual([]);
    const count = await page.evaluate(() => {
      const { app } = globalThis as any;
      app.travel(0);
      app.returnToLive();
      return app.history.length;
    });
    await server.close();
    return [count, warnings];
  };
  expect(await warningsWith("")).toEqual([1, [expect.stringContaining("historyLimit")]]);
  expect(await warningsWith(", historyLimit: 5")).toEqual([1, []]);
});

/** Inside Vitest NODE_ENV is test, which wouldn't count as production as it is. */
function asProduction(): void {
  vi.stubEnv("NODE_ENV", "production");
  cleanups.push(() => vi.unstubAllEnvs());
}

test("production builds keep history only when a limit is set", { timeout: 20_000 }, async () => {
  asProduction();
  const historyWith = async (options: string) => {
    const root = writeApp(options);
    const config = configOf(root, {}, { ...ALIAS, mode: "production", preview: { host: "127.0.0.1", port: 5291 } });
    await build(config);
    const server = await preview(config);
    cleanups.push(() => server.close());
    const page = await (await browser.newContext()).newPage();
    cleanups.push(() => page.context().close());
    await page.goto(server.resolvedUrls!.local[0]!);
    await page.locator("input").pressSequentially("ab");
    const result = await page.evaluate(() => {
      const { app } = globalThis as any;
      let error = "";
      try {
        app.travel(1);
      } catch (e) {
        error = (e as Error).message;
      }
      return { history: app.history.length, error, saved: app.snapshot().stores.s.text };
    });
    await server.close();
    return result;
  };
  expect(await historyWith("")).toEqual({
    history: 0,
    error: expect.stringContaining("historyLimit"),
    saved: "ab",
  });
  expect(await historyWith(", historyLimit: 2")).toEqual({ history: 2, error: "", saved: "ab" });
});

test("an app registers itself with the devtools, and is removed when disposed", () => {
  const attached = new Set<App>();
  globalThis.__TELMA_DEVTOOLS__ = (app) => {
    attached.add(app);
    return () => attached.delete(app);
  };
  cleanups.push(() => delete globalThis.__TELMA_DEVTOOLS__);
  const app = createApp({ root: store("root") });
  expect([...attached]).toEqual([app]);
  app.dispose();
  expect(attached.size).toBe(0);
});

test("changing the code while it is open gives a new diagram", { timeout: 20_000 }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "telma-devtools-")));
  cleanups.push(() => rmSync(dir, { recursive: true }));
  const write = (step: string, extra = "") =>
    writeFileSync(
      join(dir, "main.ts"),
      `import { event, scenario, store, when } from "telmajs";
       const go = event("Go");
       scenario("s", store("m"), "first", {
         first: () => [when(go).do(($) => $.to("${step}"))],
         ${step}: () => [${extra}],
       });`,
    );
  write("second");
  writeFileSync(join(dir, "index.html"), `<body><script type="module" src="/main.ts"></script></body>`);
  const server = await serve(
    configOf(dir, {}, { base: "/app/", resolve: { alias: { telmajs: `${ROOT}/src/index.ts` } } }),
  );
  const { page } = await visit(server);
  await page.getByRole("button", { name: "Devtools" }).click();
  const diagram = panelOf(page).locator(".diagram svg");
  await diagram.filter({ hasText: "second" }).waitFor();

  write("renamed", "when(go).do(($, to) => $.to(to))");
  await diagram.filter({ hasText: "renamed" }).waitFor();
  await panelOf(page).getByText("Unknown step to move to: to").waitFor();
});

test("nothing goes into production builds, and turning it off removes the button", { timeout: 20_000 }, async () => {
  const root = `${ROOT}/examples/articles`;
  asProduction();
  const { output } = (await build(
    configOf(root, {}, { mode: "production", build: { write: false } }),
  )) as Rolldown.RolldownOutput;
  for (const file of output) {
    expect(file.type === "chunk" ? file.code : String(file.source)).not.toMatch(/telma-devtools|mermaid/);
  }

  vi.unstubAllEnvs();

  const server = await serve(configOf(root, { devtools: false }));
  const url = server.resolvedUrls!.local[0]!;
  expect(await (await fetch(url)).text()).not.toContain("telma-devtools/button");
  expect(await (await fetch(`${url}__telma/flow.json`)).text()).not.toContain('"scenarios"');
});
