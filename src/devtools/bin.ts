#!/usr/bin/env node
export {};

const commands: Record<string, () => Promise<unknown>> = {
  flow: () => import("./cli.ts"),
  shapes: () => import("./shapes-cli.ts"),
};
/** The version needed when a package that users install themselves is missing or too old to load. */
function missingPackage(error: unknown): string | undefined {
  const { code, message } = error as NodeJS.ErrnoException;
  if (code !== "ERR_MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") return undefined;
  // The part saying where it was imported from isn't checked.
  const what = message.replace(/ imported from [^]*$/, "");
  if (/\btypescript\b/.test(what)) return "typescript@7";
  return /\bvite\b/.test(what) ? "vite@8" : undefined;
}

const [name] = process.argv.splice(2, 1);
const command = Object.hasOwn(commands, name ?? "") ? commands[name!] : undefined;
if (command) {
  try {
    await command();
  } catch (error) {
    const missing = missingPackage(error);
    if (!missing) throw error;
    console.error(`telma ${name} needs ${missing}. Add it to your dev dependencies`);
    process.exitCode = 2;
  }
} else {
  console.error(
    "Usage:\n" +
      "  telma flow <file or directory>... [--out output.md]  Print the flow diagrams and the list of effects\n" +
      "  telma shapes <directory> [--update]                  Check how the shapes of saved data have changed",
  );
  process.exitCode = 2;
}
