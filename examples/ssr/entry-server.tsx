import { maybe, replace } from "telmajs";
import { loadPage, RouterView } from "telmajs/router";
import { createServerApp } from "telmajs/server";
import type { MadePage } from "telmajs/vite";
import { fetchArticles } from "../articles/api.ts";
import type { Article } from "../articles/types.ts";
import { editing, fetching } from "../articles/scenario.ts";
import { App } from "../articles/state.ts";
import { head, router } from "../articles/router.tsx";
import { routes } from "../articles/routes.ts";

/** Makes the page for a URL. The data is read directly instead of through a request. */
export async function render(url: URL, readArticles: () => Promise<Article[]>): Promise<MadePage> {
  const app = createServerApp({ root: App, router, services: [replace(fetchArticles, readArticles)] });
  app.emit(routes.NavigateRequested, routes.parse(url));
  await loadPage(app);
  // If the articles take too long, send "Loading…" and let the browser fetch them.
  await app.until(fetching, ({ step }) => step !== "loading", { timeout: 1000 });
  const isFound = app.ask(routes.current)?.name !== "missing" && app.ask(maybe(editing))?.step !== "missing";
  const status = app.ask(fetching).step === "failed" ? 500 : isFound ? 200 : 404;
  return { status, ...app.finish(<RouterView />, { head }) };
}
