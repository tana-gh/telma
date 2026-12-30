// Puts the code and the flow diagrams of the examples into articles, so that they never differ from what runs.
//
//   ::: source checkout/scenario.ts        The whole file. To leave out the top of it, write how the first line to
//   export const checkout               show begins.
//   :::
//
//   ::: flow checkout/checkout          The diagram of one scenario, and what it shows.
//   Paying for a cart
//   :::
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { codeFiles } from "../../src/devtools/files.ts";
import { analyze } from "../../src/devtools/flow.ts";
import { renderScenario } from "../../src/devtools/render.ts";
import { EXAMPLES } from "./demos.ts";

function sourceOf(path: string, start: string): string {
  const code = readFileSync(join(EXAMPLES, path), "utf8").trimEnd();
  const from = start ? `\n${code}`.indexOf(`\n${start}`) : 0;
  if (from < 0) throw new Error(`No line of examples/${path} begins with this: ${start}`);
  return `\`\`\`${extname(path).slice(1)} [example ${path}]\n${code.slice(from)}\n\`\`\``;
}

function flowOf(path: string, label: string): string {
  const [example, name] = path.split("/") as [string, string];
  const scenario = analyze(codeFiles(join(EXAMPLES, example))).scenarios.find((scenario) => scenario.name === name);
  const diagram = scenario && /^```mermaid\n([\s\S]*?)^```$/m.exec(renderScenario(scenario))?.[1];
  if (!diagram) throw new Error(`There is no scenario called ${name} in examples/${example}`);
  return `\`\`\`mermaid [${label}]\n${diagram}\`\`\``;
}

export const expandExamples = (article: string): string =>
  article.replace(/^::: (source|flow) (\S+)\n([\s\S]*?)^:::$/gm, (_, kind: string, path: string, text: string) =>
    (kind === "source" ? sourceOf : flowOf)(path, text.trim()),
  );
