import type { App } from "./app.ts";
import type { Source } from "./define/source.ts";

/** What goes in `<head>` for the current page. Write things that never change in the page's HTML instead. */
export interface Head {
  /** Always required, so that the title of the previous page never remains. */
  readonly title: string;
  /** The `<meta>` elements. */
  readonly meta?: readonly HeadMeta[] | undefined;
  /** The `<link>` elements. */
  readonly link?: readonly HeadLink[] | undefined;
}

/** Attribute names are the same as in HTML. Open Graph tags such as `og:title` use `property`. */
export type HeadMeta =
  | { readonly name: string; readonly content: string; readonly media?: string | undefined }
  | { readonly property: string; readonly content: string };

/** Attributes of a `<link>` element. Names are the same as in HTML. */
export interface HeadLink {
  readonly rel: string;
  readonly href: string;
  readonly hreflang?: string | undefined;
  readonly type?: string | undefined;
  readonly sizes?: string | undefined;
  readonly media?: string | undefined;
}

/** Marks the tags that Telma added, including on the server. Others are never touched. */
export const HEAD_MARK = "data-telma";

/** The tags other than `<title>`, as names and attributes. */
export function tagsOf({ meta = [], link = [] }: Head): [tag: "meta" | "link", attributes: [string, string][]][] {
  const attributesOf = (given: object) =>
    Object.entries(given).filter((pair): pair is [string, string] => pair[1] !== undefined);
  return [
    ...meta.map((given) => ["meta", attributesOf(given)] as ["meta", [string, string][]]),
    ...link.map((given) => ["link", attributesOf(given)] as ["link", [string, string][]]),
  ];
}

/**
 * Keeps `<title>`, `<meta>` and `<link>` in step with the state, and takes over those made by `telmajs/server`.
 * The returned function stops this, leaving the tags as they are.
 */
export function syncHead(app: App, head: Source<Head>): () => void {
  const watcher = app.watch(
    // Compare by contents, since the query makes a new object each time.
    (ask) => JSON.stringify(ask(head)),
    (json) => {
      const next: Head = JSON.parse(json);
      if (document.title !== next.title) document.title = next.title;
      const left = new Set(document.head.querySelectorAll(`[${HEAD_MARK}]`));
      for (const [tag, attributes] of tagsOf(next)) {
        const element = document.createElement(tag);
        for (const [name, value] of attributes) element.setAttribute(name, value);
        element.setAttribute(HEAD_MARK, "");
        const same = [...left].find((other) => other.isEqualNode(element));
        if (same) left.delete(same);
        else document.head.append(element);
      }
      for (const element of left) element.remove();
    },
  );
  return () => watcher.dispose();
}
