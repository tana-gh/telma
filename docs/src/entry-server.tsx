import { loadPage, RouterView } from "telmajs/router";
import { createServerApp } from "telmajs/server";
import type { MadePage } from "telmajs/vite";
import { routes, shown } from "./pages.ts";
import { head, router } from "./router.ts";
import { scenarios } from "./scenarios.ts";
import { App } from "./state.ts";

export const urls = () => router.urls();

export async function render(url: URL): Promise<MadePage> {
  const app = createServerApp({ root: App, scenarios, router });
  app.emit(routes.NavigateRequested, routes.parse(url));
  await loadPage(app);
  return { status: app.ask(shown) ? 200 : 404, ...app.finish(<RouterView />, { head }) };
}
