// Used in place of "telmajs" by the examples shown in frames. Tells the site around them where their scenarios are.
import { type App, type AppOptions, createApp as create } from "telmajs";
import type { DemoReport } from "./state.ts";

export * from "telmajs";

/** Both "checkout/login" and "board/saving[key]" are shown by the name of the scenario alone. */
const nameOf = (path: string) =>
  path
    .replace(/\[[^\]]*\]/g, "")
    .split("/")
    .at(-1)!;

function stepsOf(app: App): Record<string, string[]> {
  const steps: Record<string, string[]> = {};
  for (const [path, { step }] of Object.entries(app.snapshot().scenarios)) {
    const name = nameOf(path);
    // The router's own scenario isn't in the example's code.
    if (!name.startsWith("@")) (steps[name] ??= []).push(step);
  }
  return steps;
}

function lastMoveOf(app: App): string | null {
  const last = app.history.at(-1);
  if (!last?.moves.length) return null;
  const moves = last.moves.map(({ scenario, from, to }) => `${nameOf(scenario)}: ${from ? `${from} → ` : ""}${to}`);
  return `On ${last.cause.name}, ${moves.join(", ")}`;
}

/** The name of the example, such as "articles". Its saved state is under "telma-articles". */
const NAME = import.meta.env.BASE_URL.split("/").at(-2)!;
const URL_KEY = `telma-demo-url-${NAME}`;

/**
 * A frame starts from its first URL again when the page around it is reloaded, unlike a tab.
 * Without this, an example that restores its state would take that as a request to go to its top page.
 */
function restoreUrl(): void {
  const url = sessionStorage.getItem(URL_KEY);
  // "Start over" removes the saved state, and then the URL must not come back either.
  if (url && sessionStorage.getItem(`telma-${NAME}`)) history.replaceState(null, "", url);
}
if (parent !== window) restoreUrl();
// On a page of its own, the example comes with the devtools. They have to be there before the app is created.
else await import("../../src/devtools/client/button.ts");

/** Views focus elements when they appear, which would take the focus from the article being read. */
function waitForReader(): void {
  const focus = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "focus")!;
  const events = ["pointerdown", "keydown", "click"];
  const allow = () => {
    Object.defineProperty(HTMLElement.prototype, "focus", focus);
    for (const type of events) window.removeEventListener(type, allow, true);
  };
  HTMLElement.prototype.focus = () => {};
  for (const type of events) window.addEventListener(type, allow, true);
}

export function createApp(options: AppOptions): App {
  if (parent === window) return create(options);
  const app = create({ ...options, historyLimit: 1 });
  waitForReader();
  const report = () => {
    const message: DemoReport = { steps: stepsOf(app), moved: lastMoveOf(app), height: document.body.offsetHeight };
    parent.postMessage(message, location.origin);
  };
  app.onCommit(() => {
    report();
    // The URL is changed only after this.
    queueMicrotask(() => sessionStorage.setItem(URL_KEY, location.href));
  });
  new ResizeObserver(report).observe(document.body);
  // The site asks once it has started, as it may have missed what was sent before.
  window.addEventListener("message", (e) => e.source === parent && report());
  return app;
}
