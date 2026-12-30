// Searching the articles, inside the browser.
import type MiniSearch from "minisearch";
import { pageAt, routes, type Section } from "./pages.ts";

export interface Found {
  id: string;
  url: string;
  title: string;
  /** The page it is in, unless the result is the page itself. */
  page: string | null;
  excerpt: string;
}

/** Can't be kept in the state. Never changes once it is loaded. */
let loaded: { index: MiniSearch; sections: Section[] } | null = null;

export async function loadSearch(): Promise<void> {
  if (loaded) return;
  const [{ default: Search }, { default: sections }] = await Promise.all([
    import("minisearch"),
    import("virtual:sections"),
  ]);
  const index = new Search({
    fields: ["title", "text"],
    searchOptions: {
      prefix: true,
      fuzzy: (term) => (term.length > 3 ? 0.2 : false),
      boost: { title: 3 },
      combineWith: "AND",
      // What has the word itself comes before what only has one like it.
      weights: { prefix: 0.1, fuzzy: 0.05 },
      // The pages that explain something come before its definition. The name of a function still finds that first.
      boostDocument: (id) => {
        const { path } = sections[id as number]!;
        return path === "/guide/glossary" ? 0.4 : path.startsWith("/api/") ? 0.7 : 1;
      },
    },
  });
  index.addAll(sections.map(({ title, text }, id) => ({ id, title, text })));
  loaded = { index, sections };
}

const EXCERPT = 120;

/** The part of the text around the first word found. */
function excerptOf(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((i) => i >= 0));
  if (at < EXCERPT / 2 || at === Infinity) return text.slice(0, EXCERPT) + (text.length > EXCERPT ? "…" : "");
  const from = text.indexOf(" ", at - EXCERPT / 3) + 1;
  const start = from > at ? at : from;
  return `…${text.slice(start, start + EXCERPT)}${text.length > start + EXCERPT ? "…" : ""}`;
}

export function find(text: string): Found[] {
  if (!loaded || !text.trim()) return [];
  const { index, sections } = loaded;
  return index
    .search(text)
    .slice(0, 12)
    .map(({ id, terms }) => {
      const { path, hash, title, text: body } = sections[id as number]!;
      const page = pageAt(path)!.title;
      return {
        id: `result-${id}`,
        url: routes.url(path, {}, { hash }),
        title,
        page: hash ? page : null,
        excerpt: excerptOf(body, terms),
      };
    });
}
