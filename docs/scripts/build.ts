// Makes dist/, ready to be put on a static host such as GitHub Pages. Telma makes the pages, and this adds the rest.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuilder } from "vite";
import { NAVIGATION, SITE_URL } from "../src/site.ts";
import { checkApi } from "./api.ts";
import { buildDemo, DEMOS, readMermaid } from "./demos.ts";
import { checkLibraries, licenses } from "./licenses.ts";

const root = join(import.meta.dirname, "..");
const out = join(root, "dist");

const articles = readdirSync(join(root, "content/api")).map((file) => {
  return readFileSync(join(root, "content/api", file), "utf8");
});
const problems = checkApi(articles);
if (problems.length) throw new Error(`The API reference doesn't match what can be imported:\n${problems.join("\n")}`);

const paths = ["/", ...NAVIGATION.flatMap(({ paths }) => paths)];
const unlisted = readdirSync(join(root, "content"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".md") && file !== "index.md")
  .map((file) => `/${file.slice(0, -3).replaceAll("\\", "/")}`)
  .filter((path) => !paths.includes(path));
if (unlisted.length) throw new Error(`Add to NAVIGATION in src/site.ts: ${unlisted.join(", ")}`);

const builder = await createBuilder({
  configFile: join(root, "vite.config.ts"),
  logLevel: "warn",
  plugins: [
    {
      name: "check-libraries",
      generateBundle(_, bundle) {
        if (this.environment.name === "client") checkLibraries(Object.values(bundle));
      },
    },
  ],
});
await builder.buildApp();

for (const name of DEMOS) {
  for (const [file, content] of await buildDemo(name, new URL(SITE_URL).pathname)) {
    const path = join(out, "demos", name, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}
writeFileSync(join(out, "demos/mermaid.js"), readMermaid());
writeFileSync(join(out, "licenses.txt"), licenses());

const urls = paths.map((path) => `<url><loc>${SITE_URL}${path.slice(1)}</loc></url>`);
writeFileSync(
  join(out, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>\n`,
);
// Tells GitHub Pages to serve the files as they are.
writeFileSync(join(out, ".nojekyll"), "");
console.log(`Made ${paths.length} pages in docs/dist/`);
