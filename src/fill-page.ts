// Putting what was made on the server into the page. For what telma({ pages }) builds, as telmajs/server/internal. Not for use in apps.
import { escape } from "./html.ts";
import { type TemplateInfo, templateOf, TEMPLATES } from "./template-of.ts";
import type { ServerPage } from "./server.ts";

/** What `render` in the file given to `pages` of `telma()` returns. */
export interface MadePage extends Partial<ServerPage> {
  /** 200 if omitted. */
  readonly status?: number;
  /** The tags for `<head>`. */
  readonly head?: string;
  /** Such as `location`, to send the browser elsewhere. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** A whole page, ready to be sent. */
export interface FilledPage {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly html: string;
  /** The path of the topmost page that the template is for. "" for index.html. */
  readonly template: string;
}

/** What to load early for each file with views, by its path from the root. The template may already load some of it. */
export type Assets = Readonly<Record<string, readonly string[]>>;

/** Also matches with spaces or more hyphens, as in `<!-- head -->` and `<!--- head --->`. */
const MARK = /<!---*\s*(head|html|state)\s*-*-->/g;

/** The contents of HTML files, by the path of the topmost page each is for. That of index.html is "". */
export type Templates = Readonly<Record<string, string>>;

export function fillPage(templates: Templates, pathname: string, made: MadePage, assets: Assets = {}): FilledPage {
  const all = Object.keys(templates).filter((path) => path !== "");
  const own = templateOf(made.path ?? pathname, all);
  const template = templates[own]!;
  const { status = 200, headers = {}, html, state, head, files = [] } = made;
  const loaded = [...new Set(files.flatMap((file) => assets[file] ?? []))]
    .filter((file) => !template.includes(`"${file}"`))
    .map((file) =>
      file.endsWith(".css")
        ? `<link rel="stylesheet" crossorigin href="${escape(file)}">`
        : `<link rel="modulepreload" crossorigin href="${escape(file)}">`,
    );
  if (all.length) {
    const info: TemplateInfo = { own, all };
    loaded.push(`<meta name="${TEMPLATES}" content="${escape(JSON.stringify(info))}">`);
  }
  const sent = { "content-type": "text/html; charset=utf-8", ...headers };
  // Nothing to show, as when the browser is sent elsewhere.
  if (html === undefined) return { status, headers: sent, html: "", template: own };
  const parts: Record<string, string | undefined> = { head: head && head + loaded.join(""), html, state };
  const missing = new Set(Object.keys(parts).filter((name) => parts[name] !== undefined));
  const filled = template.replace(MARK, (_, name: string) => {
    missing.delete(name);
    return parts[name] ?? "";
  });
  const [first] = missing;
  if (first)
    throw new Error(
      `${own ? `The template for ${own}` : "index.html"} has no <!--${first}-->, which is where to put ${WHAT[first]}`,
    );
  return {
    status,
    headers: sent,
    template: own,
    html: head ? filled : filled.replace("</head>", () => `${loaded.join("")}</head>`),
  };
}

const WHAT: Record<string, string> = {
  head: "the tags for <head>",
  html: "the HTML of the view",
  state: "the state. Write it before the script that starts the app",
};
