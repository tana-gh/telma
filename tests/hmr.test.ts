import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, parseSync } from "vite";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { compile } from "../src/compiler/compile.ts";
import { telma } from "../src/compiler/vite.ts";
import { record } from "./record.ts";

const SRC = resolve(import.meta.dirname, "../src");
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

const STATE = `
import { command, event, scenario, store, when } from "telmajs";
export const Data = store("data", { state: { n: 0 } });
export const Add = command("Add", Data, (s) => { s.n += 1; });
export const Go = event("Go");
export const AddPressed = event("AddPressed");
const add = when(AddPressed).do(($) => $.sendOrSkip(Add));
export const flow = scenario("flow", Data, "idle", {
  idle: () => [add, when(Go).do(($) => $.to("busy", { at: 7 }))],
  busy: () => [add],
});`;
const VIEW = `
import { view } from "telmajs/dom";
import { AddPressed, Data, flow } from "./state.ts";
const Count = view(({ ask, emit }) => <button id="add" onClick={() => emit(AddPressed)}>{ask(Data).n}x</button>);
export const Main = view(({ ask }) => <section><Count /><i>{ask(flow).step}</i></section>);`;
const PAGE = `
import { view } from "telmajs/dom";
import { Main } from "./view.tsx";
export const Page = view(() => <main><input id="free" /><Main /><p>after</p></main>);`;
const ENTRY = `
import { createApp } from "telmajs";
import { mount } from "telmajs/dom";
import { Page } from "./page.tsx";
import { Data, flow, Go } from "./state.ts";
const app = createApp({ root: Data, scenarios: [flow] });
mount(app, <Page />, document.body);
window.go = () => app.emit(Go);`;

async function open(
  files: Record<string, string> = {},
): Promise<{ page: Page; write: (name: string, code: string) => Promise<void>; errors: string[] }> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "telma-hmr-")));
  cleanups.push(() => rmSync(dir, { recursive: true }));
  const put = (name: string, code: string) => writeFileSync(join(dir, name), code);
  /** File watching can miss a change that follows right after another. */
  const write = async (name: string, code: string) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    put(name, code);
  };
  put("state.ts", STATE);
  put("view.tsx", VIEW);
  put("page.tsx", PAGE);
  put("main.tsx", ENTRY);
  for (const [name, code] of Object.entries(files)) put(name, code);
  put("index.html", `<body><script type="module" src="/main.tsx"></script></body>`);
  const server = await createServer({
    configFile: false,
    root: dir,
    logLevel: "silent",
    plugins: [telma()],
    resolve: {
      alias: [
        { find: /^telmajs$/, replacement: `${SRC}/index.ts` },
        { find: /^telmajs\/dom$/, replacement: `${SRC}/dom.ts` },
        { find: /^telmajs\/dom\/internal$/, replacement: `${SRC}/dom/internal.ts` },
      ],
    },
    server: { host: "127.0.0.1", port: 5390 },
  });
  cleanups.push(() => server.close());
  await server.listen();
  const context = await browser.newContext();
  cleanups.push(await record(context));
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // Except for the 404 caused by the missing icon.
    if (message.type() === "error" && !message.text().startsWith("Failed to load")) errors.push(message.text());
  });
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.locator("#add").click();
  await page.locator("#add").click();
  await page.evaluate("go(); window.same = true");
  await page.locator("i", { hasText: "busy" }).waitFor();
  return { page, write, errors };
}

test("a change to a view redraws only that view and leaves the rest alone", { timeout: 20_000 }, async () => {
  const { page, write, errors } = await open();
  await page.locator("#free").fill("typing");
  await write("view.tsx", VIEW.replace("}x<", "} times<"));
  await page.locator("#add", { hasText: "2 times" }).waitFor();
  await page.locator("#add").click(); // Works with the new definition too, and doesn't run twice
  await page.locator("#add", { hasText: "3 times" }).waitFor();
  expect(await page.locator("main").textContent()).toBe("3 timesbusyafter");

  await write(
    "view.tsx",
    VIEW.replace("}x<", "} taps<").replace("=> <button", "=> count() ?? <button") +
      "\nfunction count() { window.drawn = (window.drawn ?? 0) + 1; }",
  );
  await page.locator("#add", { hasText: "3 taps" }).waitFor();
  expect(await page.evaluate("window.drawn")).toBe(1);
  expect(await page.locator("#add").count()).toBe(1);
  expect(await page.locator("#free").inputValue()).toBe("typing");
  expect(await page.evaluate("window.same")).toBe(true);
  expect(errors).toEqual([]);
});

test("after a syntax or runtime error, fixing it picks up where it left off", { timeout: 20_000 }, async () => {
  const { page, write } = await open();
  await write("view.tsx", VIEW.replace("<Count />", "<Count"));
  await page.locator("vite-error-overlay").waitFor();
  await write(
    "view.tsx",
    VIEW.replace("=> <section>", "=> fail() ?? <section>") + "\nfunction fail() { throw new Error('x'); }",
  );
  await page.locator("section").waitFor({ state: "detached" });
  await write("view.tsx", VIEW.replace("<section>", "<section class='fixed'>"));
  await page.locator(".fixed #add", { hasText: "2x" }).waitFor();
  expect(await page.evaluate("window.same")).toBe(true);
});

test("changes to stores and scenarios reload the page and carry the state over", { timeout: 20_000 }, async () => {
  const { page, write } = await open();
  await write("state.ts", STATE.replace("+= 1", "+= 10"));
  await page.waitForFunction("window.same === undefined && document.querySelector('#add')");
  expect(await page.locator("main").innerText()).toContain("2x");
  expect(await page.locator("i").innerText()).toBe("busy");
  await page.locator("#add").click();
  await page.locator("#add", { hasText: "12x" }).waitFor();

  // Even if broken code once kept the app from starting, fixing it carries the state over.
  await write("state.ts", `${STATE} (`);
  await page.locator("#add").waitFor({ state: "detached" });
  await page.locator("vite-error-overlay").waitFor();
  await write("state.ts", STATE);
  await page.locator("#add", { hasText: "12x" }).waitFor();

  // If it can't be carried over, starts from the beginning.
  await write("state.ts", STATE.replaceAll("busy", "working"));
  await page.locator("i", { hasText: "idle" }).waitFor();
  await page.locator("#add").click();

  // Reloading by hand doesn't carry it over.
  await page.reload();
  await page.locator("#add", { hasText: "0x" }).waitFor();
});

test("the flow diagram in another tab is updated when a view changes", { timeout: 20_000 }, async () => {
  const { page, write } = await open();
  const panel = await page.context().newPage();
  panel.setDefaultTimeout(6000);
  await panel.goto(new URL("/__telma/", page.url()).href);
  const unsent = panel.locator("li", { hasText: /Add.*is never sent/ });
  await panel.locator(".diagram svg").waitFor();
  expect(await unsent.count()).toBe(0);
  await write("view.tsx", VIEW.replace("emit(AddPressed)", "0"));
  await unsent.first().waitFor();
});

test("a view without a name, exported by default, is replaced in place too", { timeout: 20_000 }, async () => {
  const view = VIEW.replace("export const Main = ", "export default ");
  const { page, write, errors } = await open({ "view.tsx": view, "page.tsx": PAGE.replace("{ Main }", "Main") });
  await page.locator("#free").fill("typing");
  // Once that view itself, and once another one in the same file.
  await write("view.tsx", view.replace("<section>", "<section class='new'>"));
  await page.locator(".new #add", { hasText: "2x" }).waitFor();
  await write("view.tsx", view.replace("}x<", "} times<"));
  await page.locator("section:not(.new) #add", { hasText: "2 times" }).waitFor();
  expect(await page.locator("#free").inputValue()).toBe("typing");
  expect(await page.evaluate("window.same")).toBe(true);
  expect(errors).toEqual([]);
});

test("reloads when the name of an exported view changes", { timeout: 20_000 }, async () => {
  const { page, write } = await open();
  await write("page.tsx", PAGE.replaceAll("Main", "Top"));
  await write("view.tsx", VIEW.replace("Main", "Top").replace("}x<", "} taps<"));
  await page.locator("#add", { hasText: "2 taps" }).waitFor();
});

test.each([
  ["creates a store", `import { store } from "telmajs"; const S = store("s"); export const V = view(() => <p />);`],
  ["does something on load", `export const V = view(() => <p />); start();`],
  ["exports something else by default", `const V = view(() => <p />); export default [V];`],
  ["also exports something other than views", `export const V = view(() => <p />); export const size = 3;`],
])("a file that %s is not replaced in place", (_, code) => {
  const source = `import { view } from "telmajs/dom";\n${code}`;
  expect(compile(source, "a.tsx", { hot: true })!.code).not.toContain("import.meta.hot");
});

test("the code for replacement is added only in development", () => {
  const source = `import { view } from "telmajs/dom";
type P = {}; const A = view<P>(() => <p />); const size = 3; export const B = view(() => <A />); export type { P };`;
  expect(compile(source, "a.tsx", { hot: true })!.code).toContain('.hot(import.meta.hot, { A, B }, ["B"]);');
  expect(compile(source, "a.tsx")!.code).not.toContain("import.meta.hot");
});

test("a file with nothing but a view without a name is replaced in place", () => {
  const source = `import { view } from "telmajs/dom";\nexport default view(() => <p />);`;
  expect(compile(source, "a.tsx", { hot: true })!.code).toContain(
    '.hot(import.meta.hot, { default: _telma_default }, ["default"]);',
  );
});

test("only a view exported without a name is given one, wherever it is in the file", () => {
  const source = `import { view } from "telmajs/dom";
const A = view(() => <p />);
export default view(() => <A />);
const B = view(() => <i />);`;
  const { code } = compile(source, "a.tsx", { hot: true })!;
  expect(code).toContain("const _telma_default = view(");
  expect(code).toContain("export { _telma_default as default };");
  expect(code).toContain('.hot(import.meta.hot, { A, B, default: _telma_default }, ["default"]);');
  expect(code).not.toContain("export default");
  expect(parseSync("a.js", code).errors).toEqual([]);
  expect(compile(source, "a.tsx")!.code).toContain("export default view(");
});
