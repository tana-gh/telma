import { existsSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { codeFiles } from "./files.ts";
import { analyze } from "./flow.ts";
import { render } from "./render.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string", short: "o" } },
});
if (positionals.length === 0) {
  console.error("Usage: telma flow <file or directory>... [--out output.md]");
  process.exit(1);
}

const missing = positionals.filter((path) => !existsSync(path));
if (missing.length > 0) {
  console.error(`Not found: ${missing.join(", ")}`);
  process.exit(1);
}

const files = positionals.flatMap(codeFiles);
const text = render(analyze(files));
if (values.out) writeFileSync(values.out, text);
else process.stdout.write(text);
