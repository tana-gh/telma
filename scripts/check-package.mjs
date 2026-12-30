// Installs the built package into apps elsewhere and checks that they work. Usage: pnpm check:package
// The code of the apps is that of docs/content/quick-start.md, once with pnpm and once with npm, and examples/starter
// as they are, and one written here that uses every entry of the package.
// To look at the apps afterwards, set KEEP=1. They are then kept, along with screenshots, and their place is shown.
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "telma-package-"));
const { devDependencies, exports: entries } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const run = async (cwd, command, ...args) => {
  try {
    const { stdout } = await promisify(execFile)(command, args, { cwd, timeout: 90_000 });
    return stdout;
  } catch (error) {
    throw new Error(`${command} ${args.join(" ")} failed\n${error.stdout}${error.stderr}`);
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** The examples in the Quick Start that have a file name on their first line. */
function writeApp(app) {
  const page = readFileSync(join(ROOT, "docs/content/quick-start.md"), "utf8");
  const files = [...page.matchAll(/```tsx?\n\/\/ (\S+)\n([^]*?)```/g)];
  assert(files.length === 7, `The Quick Start has ${files.length} examples`);
  mkdirSync(join(app, "src"), { recursive: true });
  for (const [, name, code] of files) {
    writeFileSync(join(app, name === "vite.config.ts" ? name : `src/${name}`), code);
  }
  writeFileSync(
    join(app, "index.html"),
    '<!doctype html><title>app</title><link rel="icon" href="data:," /><body><script type="module" src="/src/main.tsx"></script></body>\n',
  );
  writeFileSync(
    join(app, "src/entry-server.tsx"),
    `import { createServerApp } from "telmajs/server";
import { checkout } from "./checkout.ts";
import { AddPressed } from "./messages.ts";
import { App } from "./state.ts";
import { CartView } from "./view.tsx";

export function render() {
  const app = createServerApp({ root: App, scenarios: [checkout] });
  app.emit(AddPressed);
  return app.finish(<CartView />);
}
`,
  );
  // The config from create-vite, plus what the Quick Start says to add.
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "es2023",
        lib: ["ES2023", "DOM", "DOM.Iterable"],
        types: ["vite/client", "node"],
        module: "esnext",
        moduleResolution: "bundler",
        allowImportingTsExtensions: true,
        verbatimModuleSyntax: true,
        noEmit: true,
        strict: true,
        jsx: "preserve",
        jsxImportSource: "telmajs",
      },
      include: ["src", "vite.config.ts"],
    }),
  );
}

/** The list returned gains everything that goes wrong on the page from now on. */
function collectErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
  });
  return errors;
}

async function operate(page, url) {
  const errors = collectErrors(page);
  page.setDefaultTimeout(8000);
  await page.route("**/pay", (route) => route.fulfill({ json: { receipt: "r-1" } }));
  await page.goto(url);
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "Buy for $100" }).click();
  await page.getByText("Purchased (r-1)").waitFor();
  return errors;
}

async function checkApp(manager, tarball, browser) {
  const app = join(work, manager);
  mkdirSync(app);
  writeApp(app);
  const versions = Object.fromEntries(
    ["vite", "typescript", "@types/node"].map((name) => [name, devDependencies[name]]),
  );
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({
      name: "app",
      private: true,
      type: "module",
      dependencies: { telmajs: `file:${tarball}` },
      devDependencies: versions,
    }),
  );
  await run(app, manager, "install", ...(manager === "npm" ? ["--no-audit", "--no-fund"] : []));
  const bin = (name) => join(app, "node_modules/.bin", name);

  await run(app, bin("tsc"), "-p", ".");
  await run(app, bin("vite"), "build");
  await run(app, bin("vite"), "build", "--ssr", "src/entry-server.tsx", "--outDir", "dist-server");
  const checkPage = ({ html, state }) =>
    assert(
      /<li>.*\$.*100/.test(html) && state.includes('"price":100'),
      `Wrong HTML from the server\n${html}\n${state}`,
    );
  checkPage((await import(pathToFileURL(join(app, "dist-server/entry-server.js")).href)).render());
  const flow = await run(app, bin("telma"), "flow", "src");
  assert(flow.includes("lock cart") && flow.includes("pay succeeded"), `Wrong output from flow\n${flow}`);
  assert(/## Could not be read\n\nNone/.test(flow), `flow could not read some places\n${flow}`);
  await run(app, bin("telma"), "shapes", "src", "--update");
  assert((await run(app, bin("telma"), "shapes", "src")).includes("match the record"), "Wrong output from shapes");

  const vite = await import(pathToFileURL(createRequire(join(app, "package.json")).resolve("vite")).href);
  const options = {
    root: app,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    preview: { host: "127.0.0.1", port: 0 },
  };
  const urlOf = (server) => `http://127.0.0.1:${server.httpServer.address().port}/`;
  const preview = await vite.preview(options);
  const dev = await vite.createServer(options);
  const context = await browser.newContext();
  try {
    const built = await context.newPage();
    const builtErrors = await operate(built, urlOf(preview));
    assert(builtErrors.length === 0, `Errors in the production build: ${builtErrors.join("\n")}`);
    assert((await built.locator("telma-devtools").count()) === 0, "The production build contains the devtools");

    await dev.listen();
    checkPage((await dev.ssrLoadModule("/src/entry-server.tsx")).render());
    const page = await context.newPage();
    const errors = await operate(page, urlOf(dev));
    await page.getByRole("button", { name: "Devtools" }).click();
    const panel = page.frameLocator("telma-devtools iframe");
    // Until mermaid is installed, instructions are shown.
    await panel.getByText("npm install -D mermaid@13").waitFor();
    await panel.getByRole("status").getByText("done").waitFor();
    await panel.locator("aside li button", { hasText: "ok pay" }).waitFor();
    assert(!existsSync(join(app, "node_modules/mermaid")), "mermaid was installed automatically");

    // Changes to views apply in place, changes to scenarios by reloading, and both keep the state.
    const edit = (name, from, to) => {
      const file = join(app, "src", name);
      const code = readFileSync(file, "utf8");
      assert(code.includes(from), `${name} does not contain ${from}`);
      writeFileSync(file, code.replace(from, to));
    };
    await page.evaluate(() => (globalThis.marker = true));
    edit("view.tsx", "Purchased", "Bought");
    await page.getByText("Bought (r-1)").waitFor();
    assert(await page.evaluate(() => globalThis.marker), "A change to a view reloaded the page");
    edit("checkout.ts", "price: 100", "price: 200");
    await page.waitForFunction(() => !globalThis.marker);
    await page.getByText("Bought (r-1)").waitFor();

    // Once it is installed and the page is reopened, the diagram appears without restarting the dev server.
    await run(app, manager, manager === "npm" ? "install" : "add", "-D", `mermaid@${devDependencies.mermaid}`);
    await page.reload();
    await panel.locator(".diagram svg").waitFor();
    assert(errors.length === 0, `Errors on the dev server: ${errors.join("\n")}`);
  } finally {
    await context.close();
    await dev.close();
    await preview.close();
  }
  console.log(
    `${manager}: type check, build, HTML on the server, commands, dev server, diagram and replacement all work`,
  );
}

/** Uses examples/starter as its README says. */
async function checkStarter(tarball, browser) {
  const app = join(work, "starter");
  cpSync(join(ROOT, "examples/starter"), app, {
    recursive: true,
    filter: (path) => !/[\\/](node_modules|dist)$/.test(path),
  });
  const { devDependencies: wanted } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  for (const [name, range] of Object.entries(wanted)) {
    assert(
      range.replace("^", "") === devDependencies[name].replace("^", ""),
      `The version of ${name} differs from telma's`,
    );
  }
  await run(app, "npm", "install", "--no-audit", "--no-fund", tarball);
  const results = await Promise.all([
    run(app, "npm", "test"),
    run(app, "npm", "run", "build"),
    run(app, "npm", "run", "flow"),
    run(app, "npm", "run", "shapes", "--", "--update").then(() => run(app, "npm", "run", "shapes")),
  ]);
  assert(results[3].includes("match the record"), "Wrong output from shapes");
  const flow = readFileSync(join(app, "flow.md"), "utf8");
  assert(/## Could not be read\n\nNone/.test(flow), `flow could not read some places\n${flow}`);
  assert(/## Things to check\n\nNone/.test(flow), `flow found things to check\n${flow}`);

  const vite = await import(pathToFileURL(createRequire(join(app, "package.json")).resolve("vite")).href);
  const at = { host: "127.0.0.1", port: 0 };
  const options = { root: app, logLevel: "error", server: at, preview: at };
  const preview = await vite.preview(options);
  const dev = await vite.createServer(options);
  await dev.listen();
  try {
    await Promise.all(
      [preview, dev].map(async (server) => {
        const page = await browser.newPage();
        page.setDefaultTimeout(8000);
        const errors = collectErrors(page);
        let loads = 0;
        page.on("load", () => loads++);
        await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
        await page.waitForTimeout(1500);
        assert(loads === 1, "The page reloaded by itself on the first start"); // Vite does if it finds a dependency late
        await page.keyboard.type("Buy milk"); // It has the focus from the start
        await page.keyboard.press("Enter");
        await page.getByText("Saving").waitFor();
        await page.reload(); // Picks up where it left off, even while sending
        await page.getByText("Saving").waitFor();
        await page.getByRole("listitem").filter({ hasText: "Buy milk" }).waitFor();
        const input = page.getByRole("textbox");
        assert((await input.inputValue()) === "", "The draft is still there after saving");
        await input.fill("This will fail");
        await page.getByRole("button", { name: "Save" }).click();
        await page.getByRole("alert").waitFor();
        await page.reload();
        assert((await input.inputValue()) === "This will fail", "The draft that failed to save is gone");
        await page.getByRole("button", { name: "Delete" }).click();
        await page.getByRole("listitem").waitFor({ state: "detached" });
        const tools = await page.getByRole("button", { name: "Devtools" }).count();
        assert(tools === (server === dev ? 1 : 0), "The devtools should be present only on the dev server");
        assert(errors.length === 0, `Errors in the starter: ${errors.join("\n")}`);
        if (process.env.KEEP) await page.screenshot({ path: join(work, `starter-${tools}.png`) });
        await page.close();
      }),
    );
  } finally {
    await dev.close();
    await preview.close();
  }
  console.log("starter: tests, type check, build, commands and page all work");
}

/** Imports from every entry of the package, and uses those that the other apps don't, such as telmajs/router. */
async function checkEntries(tarball, browser) {
  const app = join(work, "entries");
  mkdirSync(join(app, "src"), { recursive: true });
  const write = (name, code) => writeFileSync(join(app, name), code);
  const names = Object.keys(entries).map((entry) => entry.replace(/^\./, "telmajs"));
  // Vite's own types need those of Node.js, so leave out telmajs/vite here. The starter checks its types.
  const inBrowser = names.filter((name) => name !== "telmajs/vite");
  write("src/every.ts", inBrowser.map((name, i) => `export * as entry${i} from "${name}";\n`).join(""));
  write("every.js", names.map((name) => `await import("${name}");\n`).join(""));
  write(
    "index.html",
    '<!doctype html><link rel="icon" href="data:," /><script type="module" src="/src/main.tsx"></script>',
  );
  write("vite.config.ts", 'import { telma } from "telmajs/vite";\nexport default { plugins: [telma()] };\n');
  write("src/item.tsx", 'import { view } from "telmajs/dom";\nexport default view(() => <h1>Item</h1>);\n');
  write(
    "src/main.tsx",
    `import { createApp, query, store } from "telmajs";
import { mount, view } from "telmajs/dom";
import { syncHead } from "telmajs/head";
import { createRouter, defineRoutes, RouterView, syncRoutes } from "telmajs/router";

const routes = defineRoutes({ path: "/", children: { list: { path: "" }, item: { path: "items/:id" } } });
const App = store("app", { state: {} });
const router = createRouter(routes, {
  missing: view(() => <p>Not found</p>),
  children: {
    list: { view: view(() => <a href={routes.url("item", { id: "7" })}>Open</a>) },
    item: { view: () => import("./item.tsx") },
  },
});
const app = createApp({ root: App, router });
syncRoutes(app);
syncHead(app, query(App, (_, ask) => ({ title: ask(routes.current)?.name ?? "" })));
mount(app, <RouterView />, document.body);
`,
  );
  // Also checks the types of the package itself, and that they don't need those of Node.js.
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "es2024",
        lib: ["es2024", "dom", "dom.iterable"],
        types: ["vite/client"],
        module: "esnext",
        moduleResolution: "bundler",
        allowImportingTsExtensions: true,
        noEmit: true,
        strict: true,
        skipLibCheck: false,
        jsx: "preserve",
        jsxImportSource: "telmajs",
      },
      include: ["src"],
    }),
  );
  const { vite, typescript } = devDependencies;
  write("package.json", JSON.stringify({ private: true, type: "module", devDependencies: { vite, typescript } }));
  await run(app, "npm", "install", "--no-audit", "--no-fund", tarball);
  const bin = (name) => join(app, "node_modules/.bin", name);
  await Promise.all([run(app, bin("tsc")), run(app, "node", "every.js"), run(app, bin("vite"), "build")]);

  const { preview } = await import(pathToFileURL(createRequire(join(app, "package.json")).resolve("vite")).href);
  const server = await preview({ root: app, logLevel: "error", preview: { host: "127.0.0.1", port: 0 } });
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(8000);
    const errors = collectErrors(page);
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
    await page.getByRole("link", { name: "Open" }).click();
    await page.getByRole("heading", { name: "Item" }).waitFor();
    assert(new URL(page.url()).pathname === "/items/7", `Wrong URL after moving: ${page.url()}`);
    assert((await page.title()) === "item", `Wrong title after moving: ${await page.title()}`);
    assert(errors.length === 0, `Errors with the router: ${errors.join("\n")}`);
  } finally {
    await page.close();
    await server.close();
  }
  await checkPages(app, write, () => run(app, bin("vite"), "build"));
  console.log(`entries: all ${names.length} can be imported, and the router and pages made into files work`);
}

/** Has the same app made into files, with other HTML for some pages. */
async function checkPages(app, write, build) {
  const html = (name) => `<!doctype html><head><!-- head --></head><body class="${name}"><!-- html --></body>`;
  write("index.html", html("rest"));
  mkdirSync(join(app, "templates"));
  write("templates/items.html", html("items"));
  write(
    "vite.config.ts",
    'import { telma } from "telmajs/vite";\nexport default { plugins: [telma({ pages: "src/server.tsx" })] };\n',
  );
  write(
    "src/server.tsx",
    `import { store } from "telmajs";
import { view } from "telmajs/dom";
import { createServerApp } from "telmajs/server";

const App = store("app", { state: {} });
const Page = view(() => <h1>Made</h1>);
export const urls = () => ["/", "/items/7"];
export const render = ({ pathname }: URL) => {
  const { html } = createServerApp({ root: App }).finish(<Page />);
  return { html, head: "<title>" + pathname + "</title>", status: pathname === "/404" ? 404 : 200 };
};
`,
  );
  await build();
  for (const [file, name, path] of [
    ["index.html", "rest", "/"],
    ["items/7.html", "items", "/items/7"],
    ["404.html", "rest", "/404"],
  ]) {
    const made = readFileSync(join(app, "dist", file), "utf8");
    const isRight = made.includes(`<title>${path}</title>`) && made.includes(`class="${name}"><h1>Made</h1>`);
    assert(isRight, `Wrong page in ${file}\n${made}`);
  }
}

let browser;
try {
  await run(ROOT, "pnpm", "pack", "--pack-destination", work);
  const tarball = join(
    work,
    readdirSync(work).find((name) => name.endsWith(".tgz")),
  );
  browser = await chromium.launch({ channel: "chrome" });
  const results = await Promise.allSettled([
    ...["npm", "pnpm"].map((name) => checkApp(name, tarball, browser)),
    checkStarter(tarball, browser),
    checkEntries(tarball, browser),
  ]);
  for (const { reason } of results.filter((r) => r.status === "rejected")) {
    console.error(reason);
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  if (process.env.KEEP) console.log(work);
  else rmSync(work, { recursive: true, force: true });
}
