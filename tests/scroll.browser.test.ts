import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp, event, query, scenario, store, when } from "../src/index.ts";
import { syncUrl, type ScrollOptions } from "../src/url.ts";
import { markHistory, returnToMark, roomInHistory } from "./history-limit.ts";

// Pages are named by their paths. Those starting with "slow" are on the screen only after Loaded.
const Root = store("root", { state: {} });
const Navigate = event<string>("Navigate");
const Loaded = event("Loaded");
const Lock = event("Lock");
const Leave = event("Leave");

type Flow = { start: {}; at: { page: string }; loading: { page: string }; locked: { page: string } };
const flow = scenario<Flow>("flow", Root, "start", {
  start: () => [when(Navigate).do(($, page) => $.to(page.startsWith("slow") ? "loading" : "at", { page }))],
  at: ({ page }) => [
    when(Navigate).do(($, next) => $.to(next.startsWith("slow") ? "loading" : "at", { page: next })),
    when(Lock).do(($) => $.to("locked", { page })),
  ],
  loading: ({ page }) => [when(Loaded).do(($) => $.to("at", { page }))],
  locked: () => [when(Navigate).do(($) => $.stay()), when(Leave).do(($) => $.to("at", { page: "a" }))],
});
const route = query(Root, (_, ask) => {
  const position = ask(flow);
  return position.step === "start" ? null : position.data.page;
});
const shown = query(Root, (_, ask) => (ask(flow).step === "loading" ? null : ask(route)));

let cleanup = () => {};

beforeEach(async () => {
  await roomInHistory(20);
  markHistory();
  sessionStorage.clear();
  document.body.innerHTML = `
    <main tabindex="-1" style="height: 9000px"><input /><h2 id="far" style="position: absolute; top: 4000px; margin: 0">Far</h2></main>
    <aside tabindex="-1"></aside>`;
  document.body.style.margin = "0";
  scrollTo(0, 0);
}, 15_000);
afterEach(async () => {
  cleanup();
  document.body.innerHTML = "";
  document.documentElement.style.scrollBehavior = "";
  await returnToMark();
});

/** Waits until what was scheduled for the next frame, and the scroll events from it, are over. */
const frames = async () => {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
};

async function setup(path: string, scroll: boolean | ScrollOptions<string> = true) {
  history.pushState(null, "", `/_t/${path}`);
  return connect(scroll);
}

async function connect(scroll: boolean | ScrollOptions<string> = true, hasHash = true) {
  const app = createApp({ root: Root, scenarios: [flow], historyLimit: 100 });
  const stop = syncUrl(app, {
    route,
    request: Navigate,
    parse: (url) => (url.pathname + url.search + (hasHash ? url.hash : "")).replace("/_t/", ""),
    format: (page) => `/_t/${page}`,
    scroll,
  });
  cleanup = () => (stop(), app.dispose());
  await frames();
  return app;
}

async function scrollBy(top: number) {
  scrollTo(0, top);
  await frames();
}

async function go(delta: number) {
  const moved = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
  history.go(delta);
  await moved;
  await frames();
}

type App = Awaited<ReturnType<typeof connect>>;
async function navigate(app: App, page: string) {
  app.emit(Navigate, page);
  await frames();
}

test("goes to the top of a new page, and to where the reader was on going back and forward", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  await navigate(app, "b");
  expect(scrollY).toBe(0);
  await scrollBy(700);
  await go(-1);
  expect(scrollY).toBe(1000);
  await go(1);
  expect(scrollY).toBe(700);
  await go(-1);
  await navigate(app, "c"); // Takes the place of b, whose position must not be used
  expect(scrollY).toBe(0);
});

test("goes back to the top of a page that was never scrolled", async () => {
  const app = await setup("a");
  await navigate(app, "b");
  await scrollBy(700);
  await go(-1);
  expect(scrollY).toBe(0);
});

test("stays when only the part after ? changes, but goes back to where the reader was", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  await navigate(app, "a?q=1");
  expect(scrollY).toBe(1000);
  await scrollBy(1500);
  await go(-1);
  expect(scrollY).toBe(1000);
});

test("goes to headings, on another page and on the same one, and to the top once # is removed", async () => {
  const app = await setup("a");
  await navigate(app, "b#far");
  expect(scrollY).toBe(4000);
  await navigate(app, "b");
  expect(scrollY).toBe(0);
  location.hash = "#far"; // As a link on the page does. The browser adds the entry
  await frames();
  expect(scrollY).toBe(4000);
  await go(-1);
  expect(scrollY).toBe(0);
  await navigate(app, "c#100%"); // Can't be decoded
  expect(scrollY).toBe(0);
  document.querySelector("#far")!.id = "見出し";
  await navigate(app, `d#${encodeURIComponent("見出し")}`); // As links give it
  expect(scrollY).toBe(4000);
});

test("after the part after # is changed in the address bar, declining to go back still finds the way", async () => {
  const app = await setup("a");
  location.hash = "#far"; // The browser adds the entry by itself
  await frames();
  await navigate(app, "b");
  await scrollBy(700);
  app.emit(Lock);
  for (const delta of [-1, -1, -2]) {
    await go(delta); // To a, which is declined
    await vi.waitFor(() => expect(location.pathname).toBe("/_t/b"));
    await frames();
    expect([app.ask(route), scrollY]).toEqual(["b", 700]);
  }
  app.emit(Leave);
  await vi.waitFor(() => expect(location.pathname).toBe("/_t/a"));
});

test("stays when the move is declined", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  await navigate(app, "b");
  await scrollBy(700);
  app.emit(Lock);
  history.back();
  await new Promise((resolve) => setTimeout(resolve, 200)); // The URL goes there and back
  expect([location.pathname, scrollY]).toEqual(["/_t/b", 700]);
  await scrollBy(800);
  expect(scrollY).toBe(800);
});

test("goes back to the position when a declined move is made after all", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  await navigate(app, "b");
  await scrollBy(700);
  app.emit(Lock);
  history.back();
  await new Promise((resolve) => setTimeout(resolve, 200));
  const moved = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
  app.emit(Leave); // The page changes at once, but the browser goes back a moment later
  await moved;
  await frames();
  expect([location.pathname, scrollY]).toEqual(["/_t/a", 1000]);
});

test("goes back from a heading even if the page doesn't include the part after #", async () => {
  history.pushState(null, "", "/_t/a");
  await connect(true, false);
  await scrollBy(300);
  location.hash = "#far";
  await frames();
  expect(scrollY).toBe(4000);
  await go(-1);
  expect(scrollY).toBe(300);
});

test("waits for a page that is loaded later", async () => {
  const app = await setup("a", { shown });
  await scrollBy(1000);
  await navigate(app, "slow");
  expect([location.pathname, scrollY]).toEqual(["/_t/slow", 1000]);
  await scrollBy(1100); // Still reading a, so this isn't a position in slow
  app.emit(Loaded);
  await frames();
  expect(scrollY).toBe(0);
  await go(-1);
  expect(scrollY).toBe(1000);
});

test("goes back to the position after reloading, and leaves the browser to it on other pages", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  await navigate(app, "b");
  await scrollBy(700);
  expect(history.scrollRestoration).toBe("manual");
  cleanup();
  expect(history.scrollRestoration).toBe("auto");
  scrollTo(0, 0);
  await connect();
  expect(scrollY).toBe(700);
  await go(-1);
  expect(scrollY).toBe(1000);
});

test("takes over scrolling again if the browser brings the page back whole from another site", async () => {
  const app = await setup("a");
  await scrollBy(1000);
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  expect(history.scrollRestoration).toBe("auto");
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  expect(history.scrollRestoration).toBe("manual");
  await navigate(app, "b");
  await go(-1);
  expect(scrollY).toBe(1000);
});

test("doesn't move while viewing the past, and comes back to where the reader was", async () => {
  const app = await setup("a");
  const { seq } = app.history.at(-1)!;
  await navigate(app, "b");
  await scrollBy(700);
  app.travel(seq);
  await frames();
  expect([app.ask(route), scrollY]).toEqual(["a", 700]);
  await scrollBy(100);
  app.returnToLive();
  await frames();
  expect(scrollY).toBe(700);

  // The page doesn't change on returning if the past being viewed is of the same page.
  const present = app.history.at(-1)!.seq;
  app.travel(seq);
  await frames();
  app.travel(present);
  await frames();
  app.returnToLive();
  await scrollBy(800);
  await go(-1);
  await go(1);
  expect(scrollY).toBe(800);
});

test("focuses the element on moving to another page, unless the focus is already inside", async () => {
  const app = await setup("a", { focus: "main" });
  const [main, input, aside] = ["main", "input", "aside"].map((name) => document.querySelector<HTMLElement>(name)!);
  expect(document.activeElement).toBe(document.body); // Not when the app starts
  await navigate(app, "b");
  expect(document.activeElement).toBe(main);
  aside!.focus({ preventScroll: true });
  await navigate(app, "b?q=1");
  expect(document.activeElement).toBe(aside);
  input!.focus();
  await navigate(app, "c");
  expect(document.activeElement).toBe(input);
});

test("moves to the top even if there is nothing to focus", async () => {
  const app = await setup("a", { focus: "#nothing" });
  await scrollBy(1000);
  await navigate(app, "b");
  expect([scrollY, document.activeElement]).toEqual([0, document.body]);
});

test("moves to another page at once even if scrolling is smooth", async () => {
  const app = await setup("a");
  await scrollBy(5000);
  document.documentElement.style.scrollBehavior = "smooth";
  await navigate(app, "b");
  expect(scrollY).toBe(0);
});

test("leaves scrolling alone unless asked to", async () => {
  const app = await setup("a", false);
  await scrollBy(1000);
  await navigate(app, "b");
  expect([scrollY, history.scrollRestoration]).toEqual([1000, "auto"]);
});
