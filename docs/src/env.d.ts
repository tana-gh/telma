// Made by scripts/articles.ts.
declare module "virtual:pages" {
  export const pages: import("./pages.ts").Page[];
  export const loaders: Record<string, () => Promise<{ default: () => import("telmajs/dom").Rendered }>>;
}

declare module "virtual:sections" {
  const sections: import("./pages.ts").Section[];
  export default sections;
}
