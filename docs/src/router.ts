// Which view each page shows, and what search engines are told about it.
import { query } from "telmajs";
import type { Head } from "telmajs/head";
import { createRouter } from "telmajs/router";
import { loaders } from "virtual:pages";
import touchIcon from "../../assets/logo/apple-touch-icon.png?no-inline";
import oldFavicon from "../../assets/logo/favicon.ico?no-inline";
import favicon from "../../assets/logo/favicon.svg?no-inline";
import { pages, routes, shown } from "./pages.ts";
import { SITE_URL } from "./site.ts";
import { App } from "./state.ts";
import { articlePageOf, Layout, Missing } from "./view.tsx";

export const router = createRouter(routes, {
  view: Layout,
  missing: Missing,
  children: Object.fromEntries(
    pages.map((page) => [
      page.path,
      { view: () => loaders[page.path]!().then(({ default: Article }) => articlePageOf(page, Article)) },
    ]),
  ),
});

const ICONS = [
  // For browsers that can't show SVG. Without sizes, some of the others would choose it too.
  { rel: "icon", href: oldFavicon, sizes: "32x32" },
  { rel: "icon", href: favicon, type: "image/svg+xml" },
  // For the home screen of phones.
  { rel: "apple-touch-icon", href: touchIcon },
];

export const head = query(App, (_, ask): Head => {
  const page = ask(shown);
  if (!page) {
    return { title: "Page not found | Telma", meta: [{ name: "robots", content: "noindex" }], link: ICONS };
  }
  const title = page.path === "/" ? "Telma: a web UI library for long flows" : `${page.title} | Telma`;
  const url = new URL(routes.url(page.path), SITE_URL).href;
  return {
    title,
    meta: [
      { name: "description", content: page.description },
      { property: "og:title", content: title },
      { property: "og:description", content: page.description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: url },
    ],
    link: [...ICONS, { rel: "canonical", href: url }],
  };
});
