import { createApp, replace } from "telmajs";
import { hydrate, serverState } from "telmajs/dom";
import { syncHead } from "telmajs/head";
import { loadPage, RouterView, syncRoutes } from "telmajs/router";
import { fetchArticles, saveArticle } from "../articles/api.ts";
import { App } from "../articles/state.ts";
import { head, router } from "../articles/router.tsx";

async function request(path: string, init: RequestInit) {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error("The request failed");
  return response.json();
}
/** This example has a real server, unlike the one it is made from. */
const services = [
  replace(fetchArticles, (_, signal) => request("/api/articles", { signal })),
  replace(saveArticle, (article, signal) =>
    request(`/api/articles/${article.id}`, { method: "PUT", body: JSON.stringify(article), signal }),
  ),
];

const app = createApp({ root: App, router, services, snapshot: serverState() });
// The HTML from the server has the whole page, so its view must be here before taking it over.
await loadPage(app);
hydrate(app, <RouterView />, document.getElementById("screen")!);
syncRoutes(app);
syncHead(app, head);
