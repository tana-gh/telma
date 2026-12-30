import { describe, expect, test } from "vitest";
import { createApp, end, event, maybe, scenario, when, type End, type Snapshot } from "telmajs";
import { createRouter, goTo, preload } from "telmajs/router";
import { createServerApp } from "telmajs/server";
import { reload } from "./helpers.ts";
import { BASE, cleanUp, cleanUpHistory, show, path, title, status, click, until, pass } from "./pages.ts";
import {
  routes,
  Root,
  Tick,
  Save,
  Add,
  Layout,
  Home,
  About,
  List,
  Missing,
  gate,
  type Next,
  detail,
} from "./router-app.tsx";

cleanUpHistory();

describe("goTo", () => {
  type Going = { idle: { error?: string }; going: { to: Next }; there: {} };
  const Go = event<Next>("Go");
  const failed = (error: unknown) => (error as Error).message;
  /** Goes on after the move, as it runs on every page. */
  const guide = scenario<Going>("guide", Root, "idle", {
    idle: () => [when(Go).do(($, to) => $.to("going", { to }))],
    going: ({ to }) => [
      goTo(to, { ok: ($) => $.send(Add).to("there"), fail: ($, error) => $.to("idle", { error: failed(error) }) }),
      when(Save).do(($) => $.to("idle")),
    ],
    there: () => [when(Go).do(($, to) => $.to("going", { to }))],
  });
  /** Runs only on the pages of articles, and decides whether to leave them. */
  const guard = scenario<{ open: {}; going: {}; left: End }>("guard", Root, "open", {
    open: () => [when(Go).do(($) => $.to("going"))],
    going: () => [
      goTo(routes.to("home"), { ok: ($) => $.to("left"), fail: ($) => $.to("open") }),
      when(routes.NavigateRequested).do(($) => $.stay()),
    ],
    left: end,
  });

  function gated() {
    const gates = { home: gate(), about: gate(), detail: gate() };
    const router = () =>
      createRouter(routes, {
        view: Layout,
        scenarios: [guide],
        missing: Missing,
        children: {
          home: { view: () => gates.home.wait().then(() => Home) },
          about: { view: () => gates.about.wait().then(() => About) },
          articles: {
            children: {
              list: { view: List, scenarios: [guard] },
              detail: { view: () => gates.detail.wait().then(() => List) },
            },
          },
        },
      });
    return { ...gates, router };
  }

  /** On the list of articles, whose view is always there. */
  function begin(snapshot?: Snapshot) {
    const gates = gated();
    history.pushState(null, "", `${BASE}/articles`);
    const app = createApp({ root: Root, router: gates.router(), historyLimit: 100, ...(snapshot && { snapshot }) });
    show(app);
    const at = () => [path(), title(), app.ask(guide).step];
    return { app, at, ...gates };
  }

  test("moves together with ok once the view is loaded, and right away the next time", async () => {
    const { app, at, about } = begin();
    app.emit(Go, routes.to("about"));
    await pass();
    expect(at()).toEqual(["/articles", "List", "going"]);
    about.waiting[0]!.open();
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
    const entry = app.history.find(({ cause }) => cause.name === "goTo(about)")!;
    expect(entry.messages.map(({ name }) => name)).toEqual(["Navigate", "Add"]);
    expect(entry.moves).toContainEqual({ scenario: "@router/guide[]", from: "going", to: "there" });

    app.trySend(routes.Navigate, routes.to("articles.list"));
    app.emit(Go, routes.to("about"));
    expect(at()).toEqual(["/about", "About", "there"]);
    expect(about.waiting.length).toBe(1);
  });

  test("a scenario that ends with the move can end by itself", async () => {
    const { app, home } = begin();
    app.emit(Go, routes.to("about")); // guard goes home, and guide to about
    await until(() => expect(home.waiting.length).toBe(1));
    home.waiting[0]!.open();
    await until(() => expect([path(), app.ask(maybe(guard))]).toEqual(["/", null]));
  });

  test("a failure leaves the page as it is, and trying again loads again", async () => {
    const { app, at, about } = begin();
    app.emit(Go, routes.to("about"));
    await until(() => expect(about.waiting.length).toBe(1));
    about.waiting[0]!.fail(new Error("offline"));
    await until(() => expect(app.ask(guide)).toEqual({ step: "idle", data: { error: "offline" } }));
    expect([at()[0], status()]).toEqual(["/articles", ""]);
    app.emit(Go, routes.to("about"));
    await until(() => expect(about.waiting.length).toBe(2));
    about.waiting[1]!.open();
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
  });

  test("nothing happens after the step is left", async () => {
    const { app, at, about } = begin();
    app.emit(Go, routes.to("about"));
    await until(() => expect(about.waiting.length).toBe(1));
    app.emit(Save);
    about.waiting[0]!.open();
    await pass();
    expect(at()).toEqual(["/articles", "List", "idle"]);
  });

  test("loads again after a restore", async () => {
    const first = begin();
    first.app.emit(Go, routes.to("about"));
    const saved = reload(first.app.snapshot());
    cleanUp();
    const { at, about } = begin(saved);
    expect(at()).toEqual(["/articles", "List", "going"]);
    await until(() => expect(about.waiting.length).toBe(1));
    about.waiting[0]!.open();
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
  });

  test("a link followed after it goes first, even if its view takes longer", async () => {
    const { app, about, home } = begin();
    app.emit(Go, routes.to("about")); // guard goes home as well, and declines links
    app.trySend(routes.Navigate, detail("1")); // guard has ended
    await until(() => expect(about.waiting.length).toBe(1));
    click("#home");
    about.waiting[0]!.open();
    await pass();
    expect([path(), status(), app.ask(guide).step]).toEqual(["/articles/1", "loading", "going"]);
    home.waiting.forEach(({ open }) => open());
    // The link moves first, and then guide, which goes on running.
    await until(() => expect([path(), app.ask(guide).step]).toEqual(["/about", "there"]));
    const pages = app.history.flatMap(({ messages }) => messages.filter(({ name }) => name === "Navigate"));
    expect(pages.map(({ payload }) => (payload as Next).name).slice(-2)).toEqual(["home", "about"]);
  });

  test("goes on if the link followed after it fails to load", async () => {
    const { app, at, about, home } = begin();
    app.trySend(routes.Navigate, detail("1"));
    app.emit(Go, routes.to("about"));
    click("#home");
    about.waiting[0]!.open();
    await pass();
    expect(app.ask(guide).step).toBe("going");
    home.waiting[0]!.fail(new Error("offline"));
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
  });

  test("goes on if the scenario declines the link followed after it", async () => {
    const { app, at, about, detail } = begin();
    app.emit(Go, routes.to("about"));
    click("#one");
    about.waiting[0]!.open();
    await pass();
    expect([...at(), status()]).toEqual(["/articles", "List", "going", "loading"]);
    detail.waiting[0]!.open(); // guard declines
    await until(() => expect([...at(), status()]).toEqual(["/about", "About", "there", ""]));
  });

  test("a link followed before it gives way", async () => {
    const { app, at, about, home } = begin();
    app.trySend(routes.Navigate, detail("1"));
    click("#home");
    await until(() => expect(status()).toBe("loading"));
    app.emit(Go, routes.to("about"));
    about.waiting[0]!.open();
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
    home.waiting[0]!.open();
    await pass();
    expect([...at(), status()]).toEqual(["/about", "About", "there", ""]);
  });

  test("goes on in the background while viewing the past", async () => {
    const { app, at, about } = begin();
    const { seq } = app.history.at(-1)!;
    app.emit(Go, routes.to("about"));
    app.travel(seq);
    about.waiting[0]!.open();
    await pass();
    expect(at()).toEqual(["/articles", "List", "idle"]);
    app.returnToLive();
    await until(() => expect(at()).toEqual(["/about", "About", "there"]));
  });

  describe("preload", () => {
    const ahead = scenario<{ idle: {}; saving: {}; leaving: {}; there: {} }>("guide", Root, "idle", ({ during }) => ({
      idle: () => [when(Tick).do(($) => $.to("saving"))],
      ...during(() => [preload(routes.to("about"))], {
        saving: () => [when(Save).do(($) => $.to("leaving"))],
        leaving: () => [goTo(routes.to("about"), { ok: ($) => $.to("there"), fail: ($) => $.to("idle") })],
      }),
      there: () => [],
    }));
    function prepare(create: typeof createApp | typeof createServerApp = createApp) {
      const about = gate();
      const router = createRouter(routes, {
        scenarios: [ahead],
        missing: Missing,
        children: {
          home: { view: Home },
          about: { view: () => about.wait().then(() => About) },
          articles: { children: { list: { view: List }, detail: { view: List } } },
        },
      });
      const errors: unknown[] = [];
      const app = create({ root: Root, router, onError: (error) => errors.push(error) });
      const at = () => [app.ask(ahead).step, app.ask(routes.current)?.name];
      return { app, at, errors, waiting: about.waiting };
    }

    test("goTo moves right away if it is done, and otherwise waits for the same loading", async () => {
      const done = prepare();
      done.app.emit(Tick);
      done.waiting[0]!.open();
      await pass();
      expect(done.at()).toEqual(["saving", undefined]); // It doesn't move by itself
      done.app.emit(Save);
      expect(done.at()).toEqual(["there", "about"]);

      const late = prepare();
      late.app.emit(Tick);
      late.app.emit(Save);
      expect([late.at(), late.waiting.length]).toEqual([["leaving", undefined], 1]);
      late.waiting[0]!.open();
      await until(() => expect(late.at()).toEqual(["there", "about"]));
    });

    test("a failure does nothing, and goTo tries again", async () => {
      const { app, at, errors, waiting } = prepare();
      app.emit(Tick);
      waiting[0]!.fail(new Error("offline"));
      await pass();
      expect([at(), app.ask(routes.failed), errors]).toEqual([["saving", undefined], null, []]);
      app.emit(Save);
      expect(waiting.length).toBe(2);
      waiting[1]!.open();
      await until(() => expect(at()).toEqual(["there", "about"]));
    });

    test("does nothing on the server, and is reported without a router", () => {
      const { app, waiting } = prepare(createServerApp);
      app.emit(Tick);
      expect(waiting.length).toBe(0);
      const errors: unknown[] = [];
      const lost = scenario<{ a: {} }>("lost", Root, "a", { a: () => [preload(routes.to("home"))] });
      createApp({ root: Root, scenarios: [lost], onError: (error) => errors.push(error) }).dispose();
      expect(String(errors)).toContain('preload of "lost" needs a router');
    });
  });

  test("without a router it is reported, and works without a URL and on the server", async () => {
    const errors: unknown[] = [];
    const lost = scenario<{ a: {} }>("lost", Root, "a", {
      a: () => [goTo(routes.to("home"), { ok: ($) => $.to("a"), fail: ($) => $.to("a") })],
    });
    createApp({ root: Root, scenarios: [lost], onError: (error) => errors.push(error) }).dispose();
    expect(String(errors)).toContain('goTo of "lost" needs a router');

    const { router, about } = gated();
    for (const create of [createApp, createServerApp]) {
      const app = create({ root: Root, router: router() });
      app.emit(Go, routes.to("about"));
      about.waiting.splice(0).forEach(({ open }) => open());
      await until(() => expect([app.ask(guide).step, app.ask(routes.current)?.name]).toEqual(["there", "about"]));
    }
  });
});
