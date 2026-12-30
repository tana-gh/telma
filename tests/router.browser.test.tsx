import { describe, expect, test, vi } from "vitest";
import { bind, createApp, maybe, query, scenario, when, type Snapshot } from "telmajs";
import { hydrate, mount, serverState, view } from "telmajs/dom";
import { createRouter, defineRoutes, loadPage, RouterView, syncRoutes, type SyncRoutesOptions } from "telmajs/router";
import { createServerApp } from "telmajs/server";
import { pickFrom, reload } from "./helpers.ts";
import {
  BASE,
  cleanups,
  cleanUp,
  cleanUpHistory,
  show,
  path,
  title,
  status,
  click,
  until,
  arrive,
  pass,
} from "./pages.ts";
import {
  routes,
  Count,
  Root,
  Draft,
  Tick,
  Save,
  Discard,
  Keep,
  session,
  reading,
  editing,
  Home,
  About,
  List,
  Detail,
  Missing,
  gate,
  routerWith,
  detail,
  tree,
} from "./router-app.tsx";

cleanUpHistory();

const type = (text: string) => {
  const input = document.querySelector("input")!;
  input.value = text;
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
};

function start(
  at: string | null,
  { wait, snapshot, options }: { wait?: () => Promise<void>; snapshot?: Snapshot; options?: SyncRoutesOptions } = {},
) {
  if (at !== null) history.pushState(null, "", BASE + at);
  const router = routerWith(wait);
  const app = createApp({ root: Root, router, historyLimit: 100, ...(snapshot && { snapshot }) });
  show(app, options);
  const events = () =>
    app.history.flatMap(({ messages }) => messages.map(({ name }) => name)).filter((name) => /^Navig.*d$/.test(name));
  return { app, router, events };
}

/** An app without a page to show, as in tests of scenarios. */
function startAlone(snapshot?: Snapshot) {
  const app = createApp({ root: Root, router: routerWith(), historyLimit: 100, ...(snapshot && { snapshot }) });
  cleanups.push(() => app.dispose());
  const at = () => {
    const page = app.ask(routes.current);
    return page && routes.format(page).slice(BASE.length);
  };
  return { app, at };
}

describe("pages and URLs", () => {
  test("convert to each other", () => {
    for (const [url, page] of [
      ["/", { name: "home", params: {} }],
      ["/articles", { name: "articles.list", params: {} }],
      ["/articles/a%2Fb%20c?q=x+y&r=1#top", { name: "articles.detail", params: { id: "a/b c" }, hash: "top" }],
      ["/no/such/page?q=1", { name: "missing", params: { path: `${BASE}/no/such/page` }, query: { q: "1" } }],
      ["/articles/100%", { name: "missing" }],
      ["/about#%E6%97%A5", { name: "about", hash: "日" }],
    ] as const) {
      const parsed = routes.parse(new URL(BASE + url, "http://a"));
      expect(parsed).toMatchObject(page);
      expect(routes.format(parsed)).toBe(BASE + url);
    }
    expect(routes.parse(new URL(`${BASE}/about/`, "http://a")).name).toBe("about");
    expect(routes.parse(new URL("http://a/_types")).name).toBe("missing");
    expect(routes.url("articles.detail", { id: "1" }, { query: { a: "b" }, hash: "c" })).toBe(
      `${BASE}/articles/1?a=b#c`,
    );
  });

  test("can be put after #", () => {
    const { url, parse, format } = defineRoutes(tree, { base: "/app/", mode: "hash" });
    const made = url("articles.detail", { id: "a/b" }, { query: { q: "x" }, hash: "top" });
    expect(made).toBe("/app/#/articles/a%2Fb?q=x#top");
    expect(parse(new URL(made, "http://a"))).toEqual({
      name: "articles.detail",
      params: { id: "a/b" },
      query: { q: "x" },
      hash: "top",
    });
    expect(parse(new URL("http://a/app/")).name).toBe("home");
    expect(format(parse(new URL("http://a/app/#/x/y")))).toBe("/app/#/x/y");
  });

  test("fixed words come before params, whichever is written first", () => {
    const { parse } = defineRoutes({
      path: "/",
      children: { any: { path: ":a/:b" }, first: { path: "x/:b" }, second: { path: ":a/y" }, both: { path: "x/y" } },
    });
    const names = ["/1/2", "/x/2", "/1/y", "/x/y"].map((url) => parse(new URL(url, "http://a")).name);
    expect(names).toEqual(["any", "first", "second", "both"]);
    // Shorter and longer paths in between make no difference.
    const mixed = defineRoutes({
      path: "/",
      children: { any: { path: ":slug" }, top: { path: "" }, long: { path: "x/y" }, about: { path: "about" } },
    });
    expect(["/", "/about", "/other"].map((url) => mixed.parse(url).name)).toEqual(["top", "about", "any"]);
  });

  test("the page of a URL is the same in whatever order many are written", () => {
    const pick = pickFrom(7);
    const words = ["a", "b", ":"];
    for (let round = 0; round < 300; round++) {
      const paths = new Set<string>();
      for (let i = 0; i < 7; i++) {
        const segments = Array.from({ length: pick([0, 1, 1, 2, 2, 3]) }, (_, at) =>
          pick(words).replace(":", `:p${at}`),
        );
        paths.add(segments.join("/"));
      }
      const pagesIn = (order: string[]) => {
        const children = Object.fromEntries(order.map((path) => [`at ${path}`, { path }]));
        const { parse } = defineRoutes({ path: "/", children });
        return ["/a", "/b", "/c", "/a/b", "/b/a", "/c/a", "/a/a/b", "/c/b/a"].map((url) => parse(url).name);
      };
      const order = [...paths];
      expect(pagesIn(order), order.join(", ")).toEqual(pagesIn(order.toSorted()));
    }
  });

  test("a URL starting with // stays on the site", () => {
    const { parse, format } = defineRoutes({ path: "/", children: { home: { path: "" } } });
    const page = parse(new URL("http://a//example.com/x?q=1"));
    expect([page.name, format(page)]).toEqual(["missing", "/example.com/x?q=1"]);
  });

  test("mistakes in the tree and in params are errors", () => {
    expect(() => defineRoutes({ path: "/", children: { a: { path: ":x" }, b: { path: ":y" } } })).toThrow(
      /"a" and "b" have the same URL/,
    );
    expect(() => defineRoutes({ path: "/", children: { a: { path: ":x/b/:x" } } })).toThrow(/same param twice/);
    expect(() => defineRoutes({ path: "/", children: { "a.b": { path: "" } } })).toThrow(/cannot be empty or contain/);
    expect(() => defineRoutes({ path: "/", children: { missing: { path: "" } } })).toThrow(/choose another/);
    for (const id of ["", ".", ".."]) expect(() => routes.url("articles.detail", { id })).toThrow(/cannot be used/);
    expect(() =>
      createRouter(routes, {
        missing: Missing,
        scenarios: [session],
        children: {
          home: { view: Home, scenarios: [session] },
          about: { view: About },
          articles: { children: { list: { view: List }, detail: { view: Detail } } },
        },
      }),
    ).toThrow(/"session" is listed twice/);
    const plain = createApp({ root: Root });
    expect(() => syncRoutes(plain)).toThrow(/needs a router/);
  });
});

describe("scenarios of pages", () => {
  test("run only on their pages, start anew when a param changes, and go on when only ? or # does", () => {
    const { app, at } = startAlone();
    expect(app.ask(session).step).toBe("on"); // Even before the first page
    expect(app.ask(maybe(reading))).toBeNull();

    app.emit(routes.NavigateRequested, detail("1"));
    expect([at(), app.ask(Draft).text]).toEqual(["/articles/1", "Text of 1"]);
    app.input(bind(Draft, "text"), "Changed");
    app.emit(routes.NavigateRequested, routes.to("articles.detail", { id: "1" }, { query: { q: "1" }, hash: "x" }));
    expect([at(), app.ask(Draft).text]).toEqual(["/articles/1?q=1#x", "Changed"]);

    app.emit(Save); // reading is away for a moment, and then moves
    expect([at(), app.ask(maybe(reading)), app.ask(maybe(editing)), app.ask(maybe(Draft))]).toEqual([
      "/",
      null,
      null,
      null,
    ]);

    app.emit(routes.NavigateRequested, detail("1"));
    app.emit(routes.NavigateRequested, detail("2"));
    expect(app.ask(Draft).text).toBe("Text of 2");
    app.trySend(routes.Navigate, routes.to("articles.list"));
    expect([app.ask(reading).step, app.ask(maybe(editing))]).toEqual(["on", null]);
  });

  test("those that would end decide whether to move", () => {
    const { app, at } = startAlone();
    app.emit(routes.NavigateRequested, detail("1"));
    app.input(bind(Draft, "text"), "Changed");
    app.emit(routes.NavigateRequested, detail("2"));
    expect([at(), app.ask(editing).step]).toEqual(["/articles/1", "confirming"]);
    app.emit(Keep);
    app.emit(routes.NavigateRequested, routes.to("home"));
    app.emit(Discard);
    expect([at(), app.ask(maybe(editing))]).toEqual(["/", null]);

    app.emit(routes.NavigateRequested, detail("1"));
    app.emit(Tick);
    app.emit(routes.NavigateRequested, routes.to("home"));
    expect(at()).toBe("/articles/1"); // question, called by editing, declined
    app.emit(Keep);
    app.emit(routes.NavigateRequested, routes.to("home"));
    expect(at()).toBe("/");
  });

  test("restoring and time travel include the page", () => {
    const { app } = startAlone();
    app.emit(routes.NavigateRequested, detail("1"));
    app.input(bind(Draft, "text"), "Changed");
    const { seq } = app.history.at(-1)!;
    app.emit(routes.NavigateRequested, routes.to("home"));
    const restored = startAlone(reload(app.snapshot()));
    expect([restored.at(), restored.app.ask(editing).step, restored.app.ask(Draft).text]).toEqual([
      "/articles/1",
      "confirming",
      "Changed",
    ]);
    restored.app.emit(Discard);
    expect(restored.at()).toBe("/");

    app.emit(Discard);
    app.travel(seq);
    expect(app.ask(Draft).text).toBe("Changed");
    app.resumeHere();
    expect(app.ask(editing).step).toBe("editing");
  });

  test("a saved page that no longer exists counts as undecided", () => {
    const { app } = startAlone();
    app.trySend(routes.Navigate, routes.to("about"));
    const saved = reload(app.snapshot());
    const text = JSON.stringify(saved).replace('"name":"about"', '"name":"gone"');
    expect(startAlone(JSON.parse(text)).app.ask(routes.current)).toBeNull();
  });

  test("can be read from queries, wherever their owner is", () => {
    const name = query(Count, (_, ask) => ask(routes.current)?.name);
    const { app } = startAlone();
    app.trySend(routes.Navigate, routes.to("about"));
    expect(app.ask(name)).toBe("about");
  });
});

describe("on the screen", () => {
  test("links move between pages inside the views around them, and back and forward follow", async () => {
    start("/");
    await arrive("/", "Home");
    const nav = document.querySelector("nav");
    expect(document.querySelector("#home")!.getAttribute("aria-current")).toBe("page");
    click("#one");
    await arrive("/articles/1", "Article");
    expect(document.querySelector("section h1")).not.toBeNull();
    expect([
      document.querySelector("nav") === nav,
      document.querySelector("#home")!.hasAttribute("aria-current"),
    ]).toEqual([true, false]);
    history.back();
    await arrive("/", "Home");
    history.forward();
    await arrive("/articles/1", "Article");
  });

  test("going back asks first, and discarding then goes", async () => {
    const { app } = start("/");
    click("#one");
    await arrive("/articles/1", "Article");
    type("Changed");
    history.back();
    await until(() => expect(document.querySelector("#step")!.textContent).toBe("confirming"));
    await arrive("/articles/1", "Article");
    app.emit(Discard);
    await arrive("/", "Home");
    history.forward();
    await arrive("/articles/1", "Article");
  });

  test("the previous page goes on working while a view loads, and stays if that fails", async () => {
    const { waiting, wait } = gate();
    const { app, events } = start("/articles/1", { wait });
    await arrive("/articles/1", "Article");
    click("#about");
    await until(() => expect(status()).toBe("loading"));
    type("Typed while loading");
    expect([path(), app.ask(Draft).text]).toEqual(["/articles/1", "Typed while loading"]);
    waiting[0]!.fail(new Error("offline"));
    await until(() => expect(status()).toBe("failed"));
    expect([path(), title(), events()]).toEqual(["/articles/1", "Article", ["NavigateRequested", "NavigateFailed"]]);

    type("Text of 1");
    click("#about");
    await until(() => expect(waiting.length).toBe(2));
    expect(status()).toBe("loading");
    waiting[1]!.open();
    await arrive("/about", "About");
    await until(() => expect(events().slice(-2)).toEqual(["NavigateRequested", "Navigated"]));
    expect(status()).toBe("");
  });

  test("a later move takes the place of one that is loading", async () => {
    const { waiting, wait } = gate();
    start("/", { wait });
    click("#about");
    await until(() => expect(status()).toBe("loading"));
    click("#one");
    await arrive("/articles/1", "Article");
    expect(status()).toBe("");
    waiting[0]!.open();
    await pass();
    expect([path(), title()]).toEqual(["/articles/1", "Article"]);
  });

  test("going back to a page that has to be loaded: the URL returns if it fails, and stays if it doesn't", async () => {
    const { waiting, wait } = gate();
    history.pushState({ telma: 0 }, "", `${BASE}/about`);
    history.pushState({ telma: 1 }, "", `${BASE}/`);
    const { app } = start(null, { wait });
    await arrive("/", "Home");
    history.back();
    await until(() => expect(waiting.length).toBe(1));
    expect([path(), title()]).toEqual(["/about", "Home"]);
    waiting[0]!.fail(new Error("offline"));
    await arrive("/", "Home");

    // Moving elsewhere meanwhile, or changing something else, doesn't mix up the URL.
    history.back();
    await until(() => expect(waiting.length).toBe(2));
    app.emit(Tick);
    await pass();
    expect(path()).toBe("/about");
    waiting[1]!.open();
    await arrive("/about", "About");
    history.forward();
    await arrive("/", "Home");
  });

  test("if the browser ignores going back to the page that stays, the URL is still put right", async () => {
    history.pushState({ telma: 0 }, "", `${BASE}/about`);
    history.pushState({ telma: 1 }, "", `${BASE}/articles/1`);
    const { app } = start(null);
    await arrive("/articles/1", "Article");
    type("Changed");
    const go = vi.spyOn(history, "go").mockImplementation(() => {});
    cleanups.push(() => go.mockRestore());
    history.back();
    await until(() => expect(go).toHaveBeenCalledOnce());
    expect([path(), title()]).toEqual(["/about", "Article"]);
    await arrive("/articles/1", "Article");
    click("#home");
    app.emit(Discard);
    await arrive("/", "Home");
  });

  test("if the back button's page is still loading, declining a link returns to the page shown", async () => {
    const { wait, waiting } = gate();
    history.pushState({ telma: 0 }, "", `${BASE}/about`);
    history.pushState({ telma: 1 }, "", `${BASE}/articles/1`);
    start(null, { wait });
    await arrive("/articles/1", "Article");
    type("Changed");
    history.back();
    await until(() => expect(waiting.length).toBe(1));
    click("#home");
    await until(() => expect(document.querySelector("#step")!.textContent).toBe("confirming"));
    await arrive("/articles/1", "Article");
  });

  test("a scenario that moves by itself, and the first page, show loading until the view is there", async () => {
    const { waiting, wait } = gate();
    const { app } = start("/", { wait });
    app.trySend(routes.Navigate, routes.to("about"));
    await arrive("/about", "Waiting");
    waiting[0]!.open();
    await arrive("/about", "About");
    cleanUp();

    const second = gate();
    const { events } = start("/about", { wait: second.wait });
    await arrive("/about", "Waiting");
    expect(document.querySelector("nav")).not.toBeNull();
    second.waiting[0]!.fail(new Error("offline"));
    await until(() => expect([status(), title()]).toEqual(["failed", ""]));
    expect(events()).toEqual(["NavigateRequested", "NavigateFailed"]);
    click("#about"); // Tries again
    await until(() => expect(second.waiting.length).toBe(2));
    second.waiting[1]!.open();
    await arrive("/about", "About");
  });

  test("viewing the past loads what it shows, and what was loading then doesn't move", async () => {
    const { waiting, wait } = gate();
    const { app } = start("/", { wait });
    await arrive("/", "Home");
    const { seq } = app.history.at(-1)!;
    click("#about");
    await until(() => expect(waiting.length).toBe(1));
    app.travel(seq);
    waiting[0]!.open();
    await pass();
    expect([path(), title()]).toEqual(["/", "Home"]);
    app.returnToLive();
    await pass();
    expect([path(), title()]).toEqual(["/", "Home"]);
    click("#about");
    await arrive("/about", "About");
  });

  test("unknown URLs keep the URL, and links outside are left to the browser", async () => {
    start("/no/such");
    await arrive("/no/such", `Nothing at ${BASE}/no/such`);
    let prevented: boolean | null = null;
    const listen = (e: MouseEvent) => {
      prevented = e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener("click", listen);
    click("#outside");
    window.removeEventListener("click", listen);
    expect(prevented).toBe(false);
  });

  test("goes to the heading in the URL that was opened once the page is there", async () => {
    const { waiting, wait } = gate();
    start("/about#team", { wait });
    await arrive("/about#team", "Waiting");
    await pass(); // Beyond the first frame, when it would scroll by itself
    expect(scrollY).toBe(0);
    waiting[0]!.open();
    await until(() => expect(scrollY).toBeGreaterThan(2000));
  });

  test("a view that can't be loaded while viewing the past is told to onError, and the present goes on", async () => {
    const { waiting, wait } = gate();
    history.pushState(null, "", `${BASE}/`);
    const errors: string[] = [];
    const onError = (error: unknown) => errors.push(String(error));
    const app = createApp({ root: Root, router: routerWith(wait), historyLimit: 100, onError });
    show(app);
    app.trySend(routes.Navigate, routes.to("about"));
    const { seq } = app.history.at(-1)!;
    await until(() => expect(waiting.length).toBe(1));
    waiting[0]!.fail(new Error("offline"));
    await until(() => expect(status()).toBe("failed"));
    click("#home");
    await arrive("/", "Home");
    expect(errors).toEqual([]);

    app.travel(seq);
    await until(() => expect(waiting.length).toBe(2));
    waiting[1]!.fail(new Error("offline again"));
    await until(() => expect(errors).toEqual(["Error: offline again"]));
    app.returnToLive();
    await arrive("/", "Home");
    expect(status()).toBe("");
  });

  test("scrolls and focuses once the page is there", async () => {
    const { waiting, wait } = gate();
    const { app } = start("/", { wait, options: { scroll: { focus: "main" } } });
    await arrive("/", "Home");
    app.trySend(routes.Navigate, routes.to("about", {}, { hash: "team" }));
    await arrive("/about#team", "Waiting");
    await pass();
    expect(scrollY).toBe(0);
    waiting[0]!.open();
    await until(() => expect(document.querySelector("#team")!.getBoundingClientRect().top).toBeCloseTo(0, 0));
    expect(document.activeElement).toBe(document.querySelector("main"));
    click("#one");
    await arrive("/articles/1", "Article");
    await until(() => expect(scrollY).toBe(0));
    history.back();
    await until(() => expect(scrollY).toBeGreaterThan(2000));
  });
});

test("a view not made with view() is an error, instead of being loaded without end", async () => {
  let calls = 0;
  /** Ends by itself, so that the test fails rather than freezing. */
  const counted = <T,>(result: T) => {
    if (++calls > 50) throw new Error("called without end");
    return result;
  };
  const plain = () => counted(<p>Plain</p>);
  const noDefault = async () => counted({ About }) as unknown as { default: typeof About };
  for (const bad of [plain, noDefault]) {
    const router = createRouter(routes, {
      missing: Missing,
      children: {
        home: { view: Home },
        about: { view: bad },
        articles: { children: { list: { view: List }, detail: { view: Detail } } },
      },
    });
    for (const at of ["/", "/about"]) {
      calls = 0;
      history.pushState(null, "", BASE + at);
      const failures: string[] = [];
      const watching = scenario<{ on: { count?: number } }>("watching", Root, "on", {
        on: ({ count = 0 }) => [
          when(routes.NavigateFailed).do(($, { error }) => {
            failures.push(String(error));
            return $.to("on", { count: count + 1 });
          }),
        ],
      });
      const app = createApp({ root: Root, router, scenarios: [watching] });
      const target = show(app);
      if (at === "/") {
        target.insertAdjacentHTML("beforeend", `<a id="bad" href="${BASE}/about">Bad</a>`);
        click("#bad");
      }
      await vi.waitFor(() => expect(failures).toEqual([expect.stringMatching(/The view of "about".*Wrap/)]));
      await pass();
      expect(calls).toBe(1);
      cleanUp();
    }
  }
});

test("loading is cleared if it ended while viewing the past, or was saved while loading", async () => {
  const { waiting, wait } = gate();
  const { app } = start("/", { wait });
  await arrive("/", "Home");
  const { seq } = app.history.at(-1)!;
  click("#about");
  await until(() => expect(status()).toBe("loading"));
  const loadingAt = app.history.at(-1)!.seq;
  app.travel(seq);
  waiting[0]!.open();
  await pass();
  app.returnToLive();
  await until(() => expect(status()).toBe(""));
  app.travel(loadingAt);
  expect(status()).toBe("loading");
  app.resumeHere();
  await until(() => expect(status()).toBe(""));
});

test("with # in front, links and the back button move and scroll the same way", async () => {
  const inHash = defineRoutes(
    { path: "/", children: { a: { path: "" }, b: { path: "b" } } },
    { base: BASE, mode: "hash" },
  );
  const page = (name: string, href: string) =>
    view(() => (
      <main>
        <h1>{name}</h1>
        <a href={href}>Go</a>
        <h2 id="far" style="margin-top: 3000px; height: 3000px">
          Far
        </h2>
      </main>
    ));
  const router = createRouter(inHash, {
    missing: Missing,
    children: {
      a: { view: page("A", inHash.url("b", {}, { hash: "far" })) },
      b: { view: page("B", inHash.url("a")) },
    },
  });
  history.pushState(null, "", `${BASE}/`);
  const app = createApp({ root: Root, router });
  const target = document.body.appendChild(document.createElement("div"));
  cleanups.push(
    () => target.remove(),
    () => app.dispose(),
    syncRoutes(app),
    mount(app, <RouterView />, target),
  );
  await until(() => expect(title()).toBe("A"));
  click("main a");
  await arrive("/#/b#far", "B");
  await until(() => expect(document.querySelector("#far")!.getBoundingClientRect().top).toBeCloseTo(0, 0));
  click("main a");
  await arrive("/#/", "A");
  await until(() => expect(scrollY).toBe(0));
  history.back();
  await arrive("/#/b#far", "B");
  await until(() => expect(scrollY).toBeGreaterThan(2000));
});

test("the HTML of every URL is taken over as it is", async () => {
  expect(await routerWith().urls()).toEqual(
    ["/", "/about", "/articles", "/articles/1", "/articles/2"].map((u) => BASE + u),
  );
  for (const url of await routerWith().urls()) {
    const server = createServerApp({ root: Root, router: routerWith() });
    server.emit(routes.NavigateRequested, routes.parse(new URL(url, "http://a")));
    await loadPage(server);
    const { html, state } = server.finish(<RouterView />);
    history.pushState(null, "", url);
    const holder = document.body.appendChild(document.createElement("div"));
    holder.innerHTML = `<div>${html}</div>${state}`;
    const h1 = holder.querySelector("h1");
    expect(h1).not.toBeNull();
    const warn = vi.spyOn(console, "warn");
    const app = createApp({ root: Root, router: routerWith(), snapshot: serverState() });
    await loadPage(app);
    cleanups.push(
      () => holder.remove(),
      () => app.dispose(),
    );
    cleanups.push(hydrate(app, <RouterView />, holder.firstElementChild!));
    cleanups.push(syncRoutes(app));
    expect([holder.querySelector("h1") === h1, warn.mock.calls.length, location.pathname]).toEqual([true, 0, url]);
    click("#home");
    await arrive("/", "Home");
    cleanUp();
    warn.mockRestore();
  }
});

test("on the server and when taking over, a view that isn't loaded is an error that says what to do", () => {
  const server = createServerApp({ root: Root, router: routerWith() });
  server.trySend(routes.Navigate, routes.to("about"));
  expect(() => server.finish(<RouterView />)).toThrow(/await loadPage\(app\)/);
});

test("URLs of pages with params can be listed only if paths is given", async () => {
  const router = createRouter(defineRoutes({ path: "/", children: { one: { path: ":id" } } }), {
    missing: Missing,
    children: { one: { view: Home } },
  });
  await expect(router.urls()).rejects.toThrow(/"one" has params/);
});

test("forgetting syncRoutes is warned about, but choosing the page without it isn't", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  cleanups.push(() => warn.mockRestore());
  const show = (prepare: (app: ReturnType<typeof createApp>) => void = () => {}) => {
    const app = createApp({ root: Root, router: routerWith() });
    const target = document.body.appendChild(document.createElement("div"));
    cleanups.push(
      () => target.remove(),
      () => app.dispose(),
      mount(app, <RouterView />, target),
    );
    prepare(app);
  };
  history.pushState(null, "", `${BASE}/`);
  show((app) => app.emit(routes.NavigateRequested, routes.to("home")));
  show((app) => cleanups.push(syncRoutes(app)));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  expect(warn).not.toHaveBeenCalled();
  show();
  await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(warn.mock.calls[0]![0]).toContain("syncRoutes(app)");
});
