import { type Dirent, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Every file in a directory and those inside it that test accepts, sorted. Leaves out what is installed, built or hidden.
 * `globSync` could do this, but only from Node.js 22.14 can it be told what to leave out in this way.
 */
export function filesIn(directory: string, test: (name: string) => boolean): string[] {
  const isIncluded = ({ name }: Dirent) => !name.startsWith(".") && name !== "node_modules" && name !== "dist";
  return readdirSync(directory, { withFileTypes: true })
    .filter(isIncluded)
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return filesIn(path, test);
      return test(entry.name) ? [path] : [];
    })
    .sort();
}

const CODE = /\.[tj]sx?$/;
const NOT_CODE = /\.d\.ts$|\.test\./;

/** If path is a directory, returns every code file in it, except tests. */
export const codeFiles = (path: string): string[] =>
  statSync(path).isDirectory() ? filesIn(path, (name) => CODE.test(name) && !NOT_CODE.test(name)) : [path];
