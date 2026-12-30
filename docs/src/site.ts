// What is the same on every page.
export const SITE_URL = "https://tana-gh.github.io/telma/";
export const REPOSITORY = "https://github.com/tana-gh/telma";

export const PACKAGE_MANAGERS = ["npm", "pnpm"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

/** The order of the pages, in the sidebar and in the links to the previous and next page. */
export const NAVIGATION: { title: string; paths: string[] }[] = [
  { title: "Getting started", paths: ["/guide/why", "/quick-start", "/guide/overview"] },
  { title: "The parts of an app", paths: ["/guide/state", "/guide/scenarios", "/guide/locks", "/guide/combining"] },
  { title: "Views", paths: ["/guide/views", "/guide/inputs", "/guide/components", "/guide/elements"] },
  {
    title: "Around the app",
    paths: ["/guide/routing", "/guide/pages", "/guide/saving", "/guide/migration", "/guide/ssr"],
  },
  { title: "While developing", paths: ["/guide/testing", "/guide/devtools", "/guide/flow"] },
  { title: "Examples", paths: ["/examples/checkout", "/examples/reauth", "/examples/articles", "/examples/board"] },
  {
    title: "API reference",
    paths: ["/api/app", "/api/state", "/api/scenarios", "/api/steps", "/api/views", "/api/surroundings"],
  },
  { title: "Good to know", paths: ["/guide/performance", "/guide/glossary"] },
];
