// Router: which view each page shows, and which scenarios run there.
import { maybe, query } from "telmajs";
import type { Head } from "telmajs/head";
import { createRouter } from "telmajs/router";
import { routes } from "./routes.ts";
import { editing, fetching } from "./scenario.ts";
import { App } from "./state.ts";
import { LayoutView, NotFoundView } from "./view.tsx";

export const router = createRouter(routes, {
  view: LayoutView,
  scenarios: [fetching],
  missing: () => <NotFoundView>Page not found</NotFoundView>,
  children: {
    // Each of these files is loaded when its page is first needed.
    list: { view: () => import("./list.tsx") },
    edit: { view: () => import("./edit.tsx"), scenarios: [editing] },
  },
});

/** The title and so on of the current page. */
export const head = query(App, (_, ask): Head => {
  const titled = (title: string) => ({ title: `${title} - Telma articles` });
  const { step } = ask(fetching);
  if (step !== "ready") return titled(step === "loading" ? "Loading…" : "Could not load");
  if (ask(routes.current)?.name === "list") {
    return { ...titled("All articles"), meta: [{ name: "description", content: "Articles about Telma" }] };
  }
  const position = ask(maybe(editing));
  return titled(position && "original" in position.data ? `Editing “${position.data.original.title}”` : "Not found");
});
