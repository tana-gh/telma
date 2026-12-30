import { spawn, type ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { render } from "../examples/ssr/entry-server.tsx";
import { record } from "./record.ts";

/** Runs the SSR example as it is, in both ways. */
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
afterAll(() => browser.close());
const cleanups: ((failed: boolean) => unknown)[] = [];
afterEach(async ({ task }) => {
  const failed = task.result?.state === "fail";
  for (const clean of cleanups.splice(0)) await clean(failed);
});

test("if the articles can't be read, says so with the status of an error", async () => {
  const { status, html } = await render(new URL("http://localhost/"), () => Promise.reject(new Error()));
  expect(status).toBe(500);
  expect(html).toContain("Could not load");
});

describe.each([
  ["development", []],
  ["production", ["--production"]],
] as const)("%s", (name, args) => {
  let server: ChildProcess;
  let base: string;
  beforeAll(async () => {
    // Vitest's own settings would make Telma think it is running in a test.
    const { VITEST, NODE_ENV, MODE, DEV, PROD, SSR, ...env } = process.env;
    server = spawn(process.execPath, ["examples/ssr/server.ts", ...args], { env: { ...env, PORT: "0" } });
    let output = "";
    base = await new Promise((resolve, reject) => {
      const read = (chunk: Buffer) => {
        output += chunk;
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) resolve(url);
      };
      server.stdout!.on("data", read);
      server.stderr!.on("data", read);
      server.on("exit", () => reject(new Error(output)));
    });
  }, 20_000);
  afterAll(() => void server.kill());

  async function open(path: string, setup?: (page: Page) => Promise<unknown>, javaScriptEnabled = true) {
    const context = await browser.newContext({ javaScriptEnabled });
    cleanups.push(await record(context));
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const problems: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => /error|warning/.test(message.type()) && problems.push(message.text()));
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await setup?.(page);
    await page.goto(base + path, { waitUntil: setup ? "commit" : "load" });
    return { page, problems, requests };
  }

  test("the page can be read without JavaScript, with the right status", async () => {
    const { page } = await open("/articles/1", undefined, false);
    expect(await page.locator("h1").textContent()).toBe("Editing “Introduction”");
    expect(await page.getByLabel("Body").inputValue()).toBe("This is an introduction to Telma.");
    const statuses = ["/", "/articles/9", "/nowhere", "//nowhere"].map(
      async (path) => (await fetch(base + path)).status,
    );
    expect(await Promise.all(statuses)).toEqual([200, 404, 404, 404]);
  });

  test("the title and other tags are in the HTML, and follow the page without being doubled", async () => {
    const html = await (await fetch(`${base}/articles/1`)).text();
    expect(html.match(/<title>.*?<\/title>/g)).toEqual(["<title>Editing “Introduction” - Telma articles</title>"]);
    const { page, problems } = await open("/");
    const descriptions = page.locator('meta[name="description"]');
    expect([await page.title(), await descriptions.count()]).toEqual(["All articles - Telma articles", 1]);
    await page.waitForFunction(() => history.state?.telma !== undefined);
    expect(await descriptions.count()).toBe(1);
    await page.getByRole("link", { name: "Pages and URLs" }).click();
    await page.getByLabel("Title").waitFor(); // The page's view is loaded first
    expect([await page.title(), await descriptions.count()]).toEqual(["Editing “Pages and URLs” - Telma articles", 0]);
    expect(problems).toEqual([]);
  });

  test("takes over without fetching again, keeps what was typed before startup, and works from there", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { page, problems, requests } = await open("/articles/2", (page) =>
      page.route(/entry-client|\/assets\/.*\.js/, async (route) => (await held, route.continue())),
    );
    const title = page.getByLabel("Title");
    await title.fill("Typed early");
    const element = await title.elementHandle();
    release();
    await page.waitForFunction(() => history.state?.telma !== undefined);
    expect(await title.evaluate((now, before) => now === before, element)).toBe(true);
    await page.getByRole("link", { name: "Back to list" }).click();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("link", { name: "Typed early" }).waitFor();
    expect(new URL(page.url()).pathname).toBe("/");
    expect(requests.filter((path) => path.startsWith("/api/"))).toEqual(["/api/articles/2"]);
    await page.reload();
    await page.getByRole("link", { name: "Typed early" }).waitFor();
    expect(problems).toEqual([]);
    expect(await page.locator("telma-devtools").count()).toBe(name === "development" ? 1 : 0);
  });
});
