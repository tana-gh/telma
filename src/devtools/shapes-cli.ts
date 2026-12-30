import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { codeFiles, filesIn } from "./files.ts";
import { compareLock, EMPTY_LOCK, formatLock, readLock, type Lock } from "./shapes.ts";
import { readSaved } from "./saved.ts";

const LOCK = "telma.lock.json";

/** A record above or below directory. Above, looks only within the Git repository. */
function otherLock(directory: string): string | null {
  const [below] = filesIn(directory, (name) => name === LOCK);
  if (below) return below;
  for (let at = resolve(directory); !existsSync(join(at, ".git")) && dirname(at) !== at;) {
    at = dirname(at);
    if (existsSync(join(at, LOCK))) return relative(process.cwd(), join(at, LOCK));
  }
  return null;
}

/** Exit codes. 0: matches the record. 1: needs a fix or an update. 2: could not be checked. */
function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { update: { type: "boolean", short: "u" } },
  });
  const [directory] = positionals;
  if (positionals.length !== 1 || !existsSync(directory!) || !statSync(directory!).isDirectory()) {
    console.error("Usage: telma shapes <directory> [--update]");
    return 2;
  }

  const path = join(directory!, LOCK);
  let lock: Lock | null = null;
  if (existsSync(path)) {
    try {
      lock = readLock(readFileSync(path, "utf8"));
    } catch (error) {
      console.error(`Cannot read ${path}: ${(error as Error).message}`);
      return 2;
    }
  } else {
    const other = otherLock(directory!);
    if (other) {
      console.error(
        `${other} already exists. Each app has only one record, so specify ${dirname(other)}. ` +
          "To keep the record somewhere else, move that file first",
      );
      return 2;
    }
  }

  const saved = readSaved(codeFiles(directory!));
  for (const { location, text } of saved.notices) console.log(`Note: ${location} ${text}`);
  for (const { location, text } of saved.errors) console.error(`Error: ${location} ${text}`);
  if (saved.errors.length > 0) return 2;

  const { errors, changes, next } = compareLock(lock ?? EMPTY_LOCK, saved.definitions);
  for (const error of errors) console.error(`Error: ${error}`);
  if (errors.length > 0) {
    console.error(
      `\nIf the recorded shape was never published, restore ${path} to the published version and run this again`,
    );
    return 1;
  }
  for (const change of changes) console.log(change);

  const count = `Stores and scenarios: ${saved.definitions.length}`;
  if (lock && formatLock(lock) === formatLock(next)) {
    console.log(`${count}. All shapes match the record`);
    return 0;
  }
  if (!values.update) {
    console.error(`${path} ${lock ? "is out of date" : "does not exist"}. Run again with --update`);
    return 1;
  }
  writeFileSync(path, formatLock(next));
  console.log(`${count}. Recorded their shapes in ${path}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
