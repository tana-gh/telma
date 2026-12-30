import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { command, createApp, event, query, scenario, store, when } from "../src/index.ts";
import { syncUrl } from "../src/url.ts";
import { randomFrom, reload } from "./helpers.ts";
import { markHistory, returnToMark, roomInHistory } from "./history-limit.ts";

// A small app whose pages are single words. While dirty, it asks before moving.
const Guard = store("guard", { state: { dirty: false } });
const SetDirty = command("SetDirty", Guard, (s, dirty: boolean) => {
  s.dirty = dirty;
});
const Navigate = event<string>("Navigate");
const Discard = event("Discard");
const Keep = event("Keep");

type Flow = { start: {}; at: { page: string }; confirming: { page: string; next: string } };
const flow = scenario<Flow>("flow", Guard, "start", {
  start: () => [when(Navigate).do(($, page) => $.to("at", { page }))],
  at: ({ page }) => [
    when(Navigate).do(($, next) => {
      if (next === page) return $.stay();
      if (next === "login") return $.to("at", { page: "home" }); // Sent to another page
      return $.ask(Guard).dirty ? $.to("confirming", { page, next }) : $.to("at", { page: next });
    }),
  ],
  confirming: ({ page, next }) => [
    when(Discard).do(($) =>
      $.trySend(SetDirty, false)
        .to("at", { page: next })
        .locked(($) => $.stay()),
    ),
    when(Keep).do(($) => $.to("at", { page })),
    when(Navigate).do(($, next) => $.to("confirming", { page, next })),
  ],
});
const route = query(Guard, (_, ask) => {
  const position = ask(flow);
  return position.step === "start" ? null : position.data.page;
});

const original = location.href;
let base = 0;
let cleanup = () => {};

/** Moves through the history that the browser hasn't finished yet. It reports the end of each with popstate. */
let moving = 0;
// oxlint-disable-next-line typescript/unbound-method -- only to put it back
const go = history.go;
history.go = (delta) => (moving++, go.call(history, delta));
history.back = () => history.go(-1);
history.forward = () => history.go(1);
// Comes before syncUrl's listener, which may start another move.
window.addEventListener("popstate", () => moving--);
/** Waits until the browser has finished moving and what follows has settled. */
const settle = () => vi.waitUntil(() => moving === 0, { interval: 5, timeout: 3000 });
const page = () => location.pathname.replace("/_t/", "");

function setup(path: string, historyLimit?: number) {
  history.pushState(null, "", `/_t/${path}`);
  base = history.length;
  return connect(undefined, historyLimit);
}

/** By default no history is kept, as in production builds. */
function connect(snapshot?: Parameters<typeof createApp>[0]["snapshot"], historyLimit = 0) {
  const app = createApp({ root: Guard, scenarios: [flow], historyLimit, ...(snapshot && { snapshot }) });
  const stop = syncUrl(app, {
    route,
    request: Navigate,
    parse: (url) => url.pathname.replace("/_t/", ""),
    format: (name) => `/_t/${name}`,
  });
  cleanup = () => (stop(), app.dispose());
  return app;
}

beforeEach(async () => {
  await roomInHistory(20);
  markHistory();
  history.pushState(null, "", original);
}, 15_000);
afterEach(async () => {
  cleanup();
  await settle();
  await returnToMark();
});

test("starts on the page of the opened URL, changes the URL on moving, and follows back and forward", async () => {
  const app = setup("a");
  expect(app.ask(route)).toBe("a");
  app.emit(Navigate, "b");
  app.emit(Navigate, "c");
  expect(page()).toBe("c");
  history.go(-2);
  await settle();
  expect([page(), app.ask(route)]).toEqual(["a", "a"]);
  history.forward();
  await settle();
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
  expect(history.length).toBe(base + 2);
});

test("declining to go back restores the URL, and choosing to discard goes back without adding to the history", async () => {
  const app = setup("a");
  app.emit(Navigate, "b");
  app.trySend(SetDirty, true);
  history.back();
  await settle();
  expect([page(), app.ask(flow).step]).toEqual(["b", "confirming"]);
  app.emit(Discard);
  await settle();
  expect([page(), app.ask(route)]).toEqual(["a", "a"]);
  expect(history.length).toBe(base + 1);
  history.forward(); // The forward entries are still there too
  await settle();
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
});

test("choosing to discard while the URL is being restored still settles on the right page and URL", async () => {
  const app = setup("a");
  app.emit(Navigate, "b");
  app.trySend(SetDirty, true);
  const discarded = new Promise<void>((resolve) => {
    // Runs right after syncUrl declined, before the move back has finished.
    window.addEventListener("popstate", () => (app.emit(Discard), resolve()), { once: true });
  });
  history.back();
  await discarded;
  await settle();
  expect([page(), app.ask(route)]).toEqual(["a", "a"]);
  expect(history.length).toBe(base + 1);
  history.forward();
  await settle();
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
});

test("moving to another page while the URL is being restored keeps the original page in the history", async () => {
  const app = setup("a");
  app.emit(Navigate, "b");
  app.trySend(SetDirty, true);
  const moved = new Promise<void>((resolve) => {
    const move = () => {
      app.emit(Keep);
      app.trySend(SetDirty, false);
      app.emit(Navigate, "c");
      resolve();
    };
    window.addEventListener("popstate", move, { once: true });
  });
  history.back();
  await moved;
  await settle();
  expect([page(), app.ask(route)]).toEqual(["c", "c"]);
  history.back();
  await settle();
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
});

test("going to the same page by a link after declining counts as a new move", async () => {
  const app = setup("a");
  app.emit(Navigate, "b");
  app.trySend(SetDirty, true);
  history.back();
  await settle();
  app.emit(Keep);
  app.trySend(SetDirty, false);
  app.emit(Navigate, "a");
  await settle();
  expect(page()).toBe("a");
  history.back();
  await settle();
  expect(page()).toBe("b");
});

test("when sent to a page other than the one requested, the URL becomes that page's", async () => {
  const app = setup("login2");
  history.replaceState({ telma: 0 }, "", "/_t/login");
  app.emit(Navigate, "b");
  history.back();
  await settle();
  expect([page(), app.ask(route)]).toEqual(["home", "home"]);
});

test("viewing the past does not affect the browser history, and going back is declined meanwhile", async () => {
  const app = setup("a", 10);
  app.emit(Navigate, "b");
  app.travel(1);
  expect(app.ask(route)).toBe("a");
  expect(page()).toBe("b");
  history.back();
  await settle();
  expect(page()).toBe("b");
  app.returnToLive();
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
  app.travel(1);
  app.resumeHere();
  expect(page()).toBe("a");
});

test("after a reload, continues numbering and follows back and forward", async () => {
  const app = setup("a");
  app.emit(Navigate, "b");
  const saved = reload(app.snapshot());
  cleanup();
  const restored = connect(saved);
  restored.trySend(SetDirty, true);
  history.back();
  await settle();
  expect(page()).toBe("b");
  restored.emit(Discard);
  await settle();
  expect(page()).toBe("a");
});

test("ordinary links become requests to move, while other tabs and other sites are left to the browser", async () => {
  const app = setup("a");
  const holder = document.createElement("div");
  document.body.append(holder);
  const click = (attributes: string, init: MouseEventInit = {}) => {
    holder.innerHTML = `<a ${attributes}><b>Link</b></a>`;
    let intercepted = false;
    const watch = (event: Event) => {
      intercepted = event.defaultPrevented;
      event.preventDefault(); // Keep the test page from navigating away
    };
    window.addEventListener("click", watch, { once: true });
    holder.querySelector("b")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    return intercepted;
  };
  expect(click(`href="/_t/b"`)).toBe(true);
  expect([page(), app.ask(route)]).toEqual(["b", "b"]);
  expect(history.length).toBe(base + 1);
  for (const [attributes, init] of [
    [`href="/_t/c"`, { ctrlKey: true }],
    [`href="/_t/c"`, { metaKey: true }],
    [`href="/_t/c"`, { shiftKey: true }],
    [`href="/_t/c"`, { altKey: true }],
    [`href="/_t/c"`, { button: 1 }],
    [`href="/_t/c" target="_blank"`],
    [`href="/_t/c" download`],
    [`href="/_t/c" rel="external"`],
    [`href="https://example.com/_t/c"`],
    [`href="#x"`],
    [``],
  ] as [string, MouseEventInit?][]) {
    expect(click(attributes, init), attributes).toBe(false);
  }
  const cancel = (event: Event) => event.preventDefault();
  holder.addEventListener("click", cancel); // By the app itself
  click(`href="/_t/c"`);
  holder.removeEventListener("click", cancel);
  expect(app.ask(route)).toBe("b");
  holder.innerHTML = `<svg><a href="/_t/a"><text>A link in a drawing</text></a></svg>`;
  holder.querySelector("text")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(page()).toBe("a");
  click(`href="/_t/b"`);
  app.trySend(SetDirty, true);
  click(`href="/_t/c"`);
  expect([page(), app.ask(flow).step]).toEqual(["b", "confirming"]);
  holder.remove();
});

test("does not rewrite a URL that stands for the same page", () => {
  setup("a?x=1");
  expect(location.search).toBe("?x=1");
});

test("a page whose URL isn't encoded is added to the history only once", async () => {
  const app = setup("a");
  app.emit(Navigate, "日本 語");
  expect([history.length, page()]).toEqual([base + 1, encodeURIComponent("日本 語")]);
  app.trySend(SetDirty, true);
  app.trySend(SetDirty, false);
  expect(history.length).toBe(base + 1);
  history.back();
  await settle();
  expect(app.ask(route)).toBe("a");
});

test("matches a model of the history even when acting in random order", { timeout: 20_000 }, async () => {
  await roomInHistory(80);
  const app = setup("p0");
  let entries = ["p0"];
  let at = 0;
  const random = randomFrom(7);
  for (let i = 0; i < 60; i++) {
    const dirty = random(3) === 0;
    app.trySend(SetDirty, dirty);
    const delta = random(2) === 0 ? 0 : random(entries.length) - at;
    const next = delta === 0 ? `p${random(4)}` : entries[at + delta]!;
    if (next === entries[at] && delta === 0) continue;
    if (delta === 0) app.emit(Navigate, next);
    else {
      history.go(delta);
      await settle();
    }
    let moved = true;
    if (app.ask(flow).step === "confirming") {
      expect(page(), `${i}: confirming`).toBe(entries[at]);
      moved = random(2) === 0;
      app.emit(moved ? Discard : Keep);
      await settle();
    }
    if (moved && delta === 0) {
      entries = [...entries.slice(0, at + 1), next];
      at += 1;
    } else if (moved) at += delta;
    expect([page(), app.ask(route)], `Round ${i}`).toEqual([entries[at], entries[at]]);
    expect(history.length, `${i}: history length`).toBe(Math.min(50, base + entries.length - 1));
  }
});
