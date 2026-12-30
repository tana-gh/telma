// The licenses of the libraries in the files of the site, which ask to be shown wherever the libraries are copied.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Rolldown } from "vite";

const REPOSITORY = join(import.meta.dirname, "../..");
const LIBRARIES = ["immer", "minisearch", "mermaid"];

function directoryOf(library: string): string {
  const found = ["docs", "."]
    .map((directory) => join(REPOSITORY, directory, "node_modules", library))
    .find((directory) => existsSync(directory));
  if (!found) throw new Error(`${library} isn't installed`);
  return found;
}

const NOTICES = "THIRD_PARTY_NOTICES";

/** Mermaid is made of packages of its own, some of which list more libraries than Mermaid itself does. */
function noticesOfParts(): string[] {
  const directory = realpathSync(directoryOf("mermaid"));
  const { dependencies } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  return Object.keys(dependencies)
    .map((name) => join(directory, "..", name))
    .filter((part) => {
      if (!existsSync(part)) throw new Error(`Can't find ${part}, to read its licenses`);
      return existsSync(join(part, NOTICES));
    })
    .map((part) => readFileSync(join(part, NOTICES), "utf8").trim());
}

/** The text of licenses.txt. */
export function licenses(): string {
  const parts = [["Telma", REPOSITORY], ...LIBRARIES.map((library) => [library, directoryOf(library)])];
  return parts
    .map(([name, directory]) => {
      // Some libraries contain others, and list the licenses of those in a file of their own.
      const files = readdirSync(directory!).filter((file) => /^licen[sc]e/i.test(file) || file === NOTICES);
      if (!files.some((file) => /^licen/i.test(file))) throw new Error(`${name} has no license file`);
      const texts = files.sort().map((file) => readFileSync(join(directory!, file), "utf8").trim());
      if (name === "mermaid") texts.push(...noticesOfParts());
      return `${"=".repeat(80)}\n${name}\n${"=".repeat(80)}\n\n${texts.join("\n\n")}\n`;
    })
    .join("\n");
}

/** Notices when a library was added to the site, but not to LIBRARIES. */
export function checkLibraries(output: Rolldown.RolldownOutput["output"][number][]): void {
  for (const file of output) {
    if (file.type !== "chunk") continue;
    for (const id of file.moduleIds) {
      const library = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1];
      if (library && !LIBRARIES.includes(library))
        throw new Error(`Add ${library} to LIBRARIES in docs/scripts/licenses.ts, to show its license`);
    }
  }
}
