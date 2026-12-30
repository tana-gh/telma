// Routes: the pages and their URLs.
import { defineRoutes } from "telmajs/router";

export const routes = defineRoutes(
  { path: "/", children: { list: { path: "" }, edit: { path: "articles/:id" } } },
  // Where the app is placed on the site
  { base: import.meta.env.BASE_URL },
);
