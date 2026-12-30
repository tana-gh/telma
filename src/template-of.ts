// Which HTML file a page is put into. Shared by the browser and what makes the pages.

/** The name of the `<meta>` that tells the browser about the templates. Only there if an app has several. */
export const TEMPLATES = "telma-templates";

/** What that `<meta>` holds. */
export interface TemplateInfo {
  /** The one this document was made from. */
  readonly own: string;
  /** All but index.html, by the path of the topmost page each is for, such as "/admin". */
  readonly all: readonly string[];
}

const split = (path: string): string[] => path.split("/").filter((part) => part !== "");

/** The template nearest to a URL, out of paths like "/admin". "" means index.html, which is for the rest. */
export function templateOf(pathname: string, all: readonly string[]): string {
  let parts = split(pathname);
  try {
    parts = parts.map(decodeURIComponent);
  } catch {
    return ""; // Not a valid encoding, so it is no page
  }
  // The address of a file, such as /admin.html
  if (parts.at(-1) === "index.html") parts.pop();
  else if (parts.length) parts.push(parts.pop()!.replace(/\.html$/, ""));
  let best: string[] = [];
  let found = "";
  for (const path of all) {
    const own = split(path);
    if (own.length > best.length && own.every((part, i) => part === parts[i])) [best, found] = [own, path];
  }
  return found;
}
