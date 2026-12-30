// Draws the Mermaid diagrams in the articles as SVG files, in Chrome. Run it after changing a diagram: pnpm docs:diagrams
// The files are kept in Git, so building the site doesn't need Chrome and readers don't have to load Mermaid.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expandExamples } from "./examples.ts";

export const DIAGRAMS = join(import.meta.dirname, "../public/diagrams");
const CONTENT = join(import.meta.dirname, "../content");

/** The colors of the site, from style.css. */
const LIGHT = {
  primaryColor: "#bfe5e1",
  primaryBorderColor: "#0a5f65",
  primaryTextColor: "#0c2a2d",
  lineColor: "#36575a",
  textColor: "#0c2a2d",
  clusterBkg: "#d5eeeb",
  clusterBorder: "#7fbab5",
  edgeLabelBackground: "#e6f6f4",
};
const DARK: typeof LIGHT = {
  primaryColor: "#13474a",
  primaryBorderColor: "#4fb9b4",
  primaryTextColor: "#dcf1ef",
  lineColor: "#a3c6c4",
  textColor: "#dcf1ef",
  clusterBkg: "#0d3336",
  clusterBorder: "#2f6b6f",
  edgeLabelBackground: "#072527",
};

/** The files for the light and the dark theme. */
export const fileNamesOf = (label: string): [light: string, dark: string] => {
  const name = label.toLowerCase().replace(/[^a-z\d]+/g, "-");
  return [`${name}-light.svg`, `${name}-dark.svg`];
};
/** Written at the end of each file, to notice when the diagram has changed since. */
export const markOf = (code: string): string =>
  `<!-- ${createHash("sha256").update(code.trim()).digest("hex").slice(0, 16)} -->\n`;

async function drawAll(): Promise<void> {
  const diagrams = readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md"))
    .flatMap((file) => [
      ...expandExamples(readFileSync(join(CONTENT, file), "utf8")).matchAll(/^```mermaid \[(.+)\]\n([\s\S]*?)^```$/gm),
    ])
    .map(([, label, code]) => ({ label: label!, code: code! }));

  // Only needed here, and not when the site imports this file.
  const { default: pw } = await import("playwright");
  const browser = await pw.chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve("mermaid/dist/mermaid.min.js") });
    rmSync(DIAGRAMS, { recursive: true, force: true });
    mkdirSync(DIAGRAMS, { recursive: true });
    for (const { label, code } of diagrams) {
      for (const [index, file] of fileNamesOf(label).entries()) {
        const svg = await page.evaluate(
          async ([code, themeVariables]) => {
            const { mermaid } = globalThis as unknown as {
              mermaid: {
                initialize(config: object): void;
                render(id: string, code: string): Promise<{ svg: string }>;
              };
            };
            mermaid.initialize({
              startOnLoad: false,
              theme: "base",
              themeVariables,
              // As plain SVG text, since an image can't contain HTML in every browser.
              htmlLabels: false,
              flowchart: { htmlLabels: false, useMaxWidth: false },
              // A font of the same width everywhere, so that labels fit their boxes on other computers too.
              fontFamily: "Arial, Helvetica, sans-serif",
            });
            return (await mermaid.render("diagram", code)).svg;
          },
          [code, index ? DARK : LIGHT] as const,
        );
        writeFileSync(join(DIAGRAMS, file), `${svg}${markOf(code)}`);
      }
    }
    console.log(`Drew ${diagrams.length} diagrams in docs/public/diagrams/`);
  } finally {
    await browser.close();
  }
}

if (import.meta.main) await drawAll();
