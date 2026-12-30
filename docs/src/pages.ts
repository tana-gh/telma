// The articles, and the addresses of pages.
import { query } from "telmajs";
import { defineRoutes } from "telmajs/router";
import { pages } from "virtual:pages";
import { App } from "./state.ts";

export interface Heading {
  level: number;
  id: string;
  text: string;
}
export interface Page {
  /** Without the base, as in "/guide/state". The top page is "/". Also its name in routes. */
  path: string;
  title: string;
  description: string;
  headings: Heading[];
}
/** A part of an article under one heading. What is searched. */
export interface Section {
  path: string;
  hash: string;
  title: string;
  text: string;
}

export { pages };
export const pageAt = (path: string): Page | undefined => pages.find((page) => page.path === path);

export const routes = defineRoutes(
  { path: "/", children: Object.fromEntries(pages.map(({ path }) => [path, { path: path.slice(1) }])) },
  { base: import.meta.env.BASE_URL },
);

/** The article on the screen. null for unknown addresses. */
export const shown = query(App, (_, ask): Page | null => pageAt(ask(routes.current)?.name ?? "") ?? null);
