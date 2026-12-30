import { createApp } from "telmajs";
import { hydrate, serverState } from "telmajs/dom";
import { syncHead } from "telmajs/head";
import { loadPage, RouterView, syncRoutes } from "telmajs/router";
import { head, router } from "./router.ts";
import { PreferencesFound, scenarios, SearchRequested } from "./scenarios.ts";
import { PACKAGE_MANAGERS } from "./site.ts";
import { App, Preferences, THEMES } from "./state.ts";

const app = createApp({ root: App, scenarios, router, snapshot: serverState() });

// Take over the HTML only once the article on it can be drawn again.
await loadPage(app);
hydrate(app, <RouterView />, document.getElementById("site")!);

syncRoutes(app, { scroll: { focus: "#content" } });
syncHead(app, head);

// ---- Preferences ----

const KEY = "telma-docs";
try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  app.emit(PreferencesFound, {
    ...(THEMES.includes(saved.theme) && { theme: saved.theme }),
    ...(PACKAGE_MANAGERS.includes(saved.packageManager) && { packageManager: saved.packageManager }),
  });
} catch {
  // What was saved can't be read, so start with the defaults.
}
app.subscribe(Preferences, (preferences) => {
  document.documentElement.dataset.theme = preferences.theme;
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // The browser doesn't allow saving. The choice still works until the page is closed.
  }
});

// ---- Shortcuts ----

window.addEventListener("keydown", (e) => {
  const isTyping = (e.target as Element).closest("input, textarea, select, dialog");
  const isSearch = e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey);
  if (!isSearch && !(e.key === "/" && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey)) return;
  e.preventDefault();
  app.emit(SearchRequested);
});
