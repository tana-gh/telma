/** Carries the app's state over to the next page when a code change reloads it. */
import type { App, Snapshot } from "../../app.ts";

/** Storage used only during a reload. Not used when the user reloads the page. */
const KEY = "telma-hot";
type Saved = Record<string, Snapshot>;

const saved: Saved = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
sessionStorage.removeItem(KEY);

const apps = new Map<App, string>();
const counts = new Map<string, number>();
let reloading = 0;

globalThis.__TELMA_HOT__ = (root) => {
  // If a page has several apps of the same name, match them in the order they were created.
  const count = counts.get(root) ?? 0;
  counts.set(root, count + 1);
  const key = `${root}#${count}`;
  const snapshot = saved[key];
  delete saved[key];
  return {
    snapshot,
    track(app) {
      apps.set(app, key);
      return () => apps.delete(app);
    },
  };
};

import.meta.hot?.on("vite:beforeFullReload", () => {
  reloading = Date.now();
});
window.addEventListener("pagehide", () => {
  if (Date.now() - reloading > 3000) return;
  // If a mistake in the code kept the app from being created, pass on what was received as is.
  const next: Saved = { ...saved };
  for (const [app, key] of apps) next[key] = app.snapshot();
  sessionStorage.setItem(KEY, JSON.stringify(next));
});
