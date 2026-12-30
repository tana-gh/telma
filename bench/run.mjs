// Measures a production build in Google Chrome. With a commit, also measures that version and compares the two.
// Usage: pnpm bench [commit]. The commit must have everything that the benchmark uses, such as telmajs/router.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GROUPS = [
  ["table", 1000],
  ["table", 5000],
  ["scenarios", 1000],
  ["server", 1000],
  ["router", 1000],
];
const ROUNDS = 4;
/** Smaller differences than this also appear between two runs of the same version. */
const NOTABLE = 1.25;

const commit = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), "telma-bench-"));
const servers = [];
let browser;

/** Builds the benchmark in root, which has a version of Telma, and returns the URL it is served from. */
async function serve(root, name) {
  const options = {
    configFile: join(root, "vite.config.ts"),
    root: join(root, "bench"),
    logLevel: "error",
    build: { outDir: join(dir, "out", name), emptyOutDir: true },
    // With these, Chrome gives times in steps of 5 microseconds instead of 100.
    preview: {
      port: 0,
      host: "127.0.0.1",
      headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    },
  };
  await build(options);
  const server = await preview(options);
  servers.push(server);
  return `http://127.0.0.1:${server.httpServer.address().port}/`;
}

/** Puts the Telma of a commit in a directory of its own, with the benchmark as it is now. */
function checkOut(commit) {
  const root = join(dir, "before");
  mkdirSync(root);
  const files = ["src", "package.json", "vite.config.ts"];
  const archive = execFileSync("git", ["archive", commit, ...files], { cwd: ROOT, maxBuffer: 1 << 28 });
  execFileSync("tar", ["-x", "-C", root], { input: archive });
  cpSync(join(ROOT, "bench"), join(root, "bench"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  return root;
}

async function run(url, group, count) {
  const page = await browser.newPage();
  await page.goto(url);
  const times = await page.evaluate(([g, c]) => globalThis.runBench(g, c), [group, count]);
  await page.close();
  return times;
}

const median = (times) => times.toSorted((a, b) => a - b)[times.length >> 1];
const show = (ms) => Number(ms.toFixed(ms < 0.1 ? 4 : 2));

try {
  const urls = { now: await serve(ROOT, "now") };
  if (commit) urls.before = await serve(checkOut(commit), "before");
  browser = await chromium.launch({ channel: "chrome" });

  for (const [group, count] of GROUPS) {
    const results = {};
    for (let round = 0; round < ROUNDS; round++) {
      // Take turns, so that anything else the computer is doing affects both.
      const names = Object.keys(urls);
      for (const name of round % 2 ? names.reverse() : names) {
        for (const [work, times] of Object.entries(await run(urls[name], group, count))) {
          ((results[work] ??= {})[name] ??= []).push(...times);
        }
      }
    }
    const rows = Object.entries(results).map(([work, { now, before }]) => {
      const row = { "median (ms)": show(median(now)), "fastest (ms)": show(Math.min(...now)) };
      if (!before) return [work, row];
      // Only when both agree, since either alone varies.
      const ratios = [median(now) / median(before), Math.min(...now) / Math.min(...before)];
      const verdict = ratios.every((r) => r > NOTABLE)
        ? "slower"
        : ratios.every((r) => r < 1 / NOTABLE)
          ? "faster"
          : "";
      const was = { "before: median": show(median(before)), "before: fastest": show(Math.min(...before)) };
      return [work, { ...row, ...was, ratio: show(ratios[0]), verdict }];
    });
    console.log(`\n${group}, ${count.toLocaleString("en")} ${group === "scenarios" ? "scenarios" : "rows"}`);
    console.table(Object.fromEntries(rows));
  }
} finally {
  await browser?.close();
  for (const server of servers) server.httpServer.close();
  rmSync(dir, { recursive: true, force: true });
}
