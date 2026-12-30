import { beforeEach, describe, expect, test } from "vitest";
import {
  bind,
  command,
  createApp,
  editable,
  event,
  own,
  scenario,
  store,
  when,
  type Snapshot,
  type Start,
} from "telmajs";
import { view } from "telmajs/dom";
import {
  createRouter,
  defineRoutes,
  goTo,
  preload,
  RouterView,
  type Page,
  type SyncRoutesOptions,
} from "telmajs/router";
import { createServerApp } from "telmajs/server";
import { reload } from "./helpers.ts";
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

const routes = defineRoutes(
  {
    path: "/",
    children: {
      home: { path: "" },
      signIn: { path: "sign-in" },
      about: { path: "about" },
      account: { path: "account", children: { top: { path: "" }, orders: { path: "orders/:id" } } },
      loop: { path: "loop", children: { a: { path: "a" }, b: { path: "b" }, self: { path: "self" } } },
    },
  },
  { base: BASE },
);
type Next = Page<typeof routes.tree>;

const Session = store("session", { state: { user: null as string | null, isKnown: true } });
const Root = store("root", { children: [Session] });
const Draft = store("draft", { state: { text: "" } });
const SetSession = command("SetSession", Session, (s, next: { user: string | null; isKnown: boolean }) => {
  Object.assign(s, next);
});
const Discard = event("Discard");
const Go = event<Next>("Go");

/** Decides whether to leave an order. */
const editing = scenario<{ editing: Start<{ id: string }>; confirming: { id: string; next: Next } }>(
  "editing",
  Root,
  "editing",
  ({ during }) =>
    during(() => [own(Draft)], {
      editing: ({ id }) => [
        editable(Draft),
        when(routes.NavigateRequested).do(($, next) =>
          $.ask(Draft).text === "" ? $.sendOrSkip(routes.Navigate, next) : $.to("confirming", { id, next }),
        ),
      ],
      confirming: ({ next }) => [when(Discard).do(($) => $.sendOrSkip(routes.Navigate, next))],
    }),
);
/** Moves by itself, from any page. */
const guide = scenario<{ idle: {}; going: { to: Next }; there: {}; failed: {} }>("guide", Root, "idle", {
  idle: () => [when(Go).do(($, to) => $.to("going", { to }))],
  going: ({ to }) => [preload(to), goTo(to, { ok: ($) => $.to("there"), fail: ($) => $.to("failed") })],
  there: () => [],
  failed: () => [],
});

const Home = view(() => (
  <>
    <h1>Home</h1>
    <p>
      <a id="off" href={routes.url("about")} data-preload="false">
        <b>Off</b>
      </a>
    </p>
    <p data-preload="true">
      <a id="on" href={routes.url("about")}>
        <b>On</b>
      </a>
    </p>
    <a id="about" href={routes.url("about")}>
      <b>About</b> <i>us</i>
    </a>
    <a id="account" href={routes.url("account.top")}>
      Account
    </a>
    <a id="away" href="/elsewhere">
      Away
    </a>
  </>
));
const titled = (title: string) => view(() => <h1>{title}</h1>);
const Layout = view(({ ask }) => (
  <div>
    <p id="status">
      {ask(routes.loading)?.name ?? ""}
      {ask(routes.failed) ? "failed" : ""}
    </p>
    <main>
      <RouterView loading={<p>Waiting</p>} />
    </main>
  </div>
));

let loads: string[] = [];
let gates: { open: () => void; fail: () => void }[] = [];
let isGated = false;
/** A view to import. Records that it was asked for, and waits if isGated. */
const lazy = (title: string) => () => {
  loads.push(title);
  const wait = isGated
    ? new Promise<void>((resolve, reject) => gates.push({ open: resolve, fail: () => reject(new Error("offline")) }))
    : Promise.resolve();
  return wait.then(() => ({ default: titled(title) }));
};

const makeRouter = () =>
  createRouter(routes, {
    view: Layout,
    missing: titled("Missing"),
    scenarios: [guide],
    children: {
      home: { view: Home },
      signIn: {
        view: lazy("Sign in"),
        redirect: (ask, page) =>
          ask(Session).user ? (page.query.next ? routes.parse(page.query.next) : routes.to("home")) : null,
      },
      about: { view: lazy("About") },
      account: {
        redirect: (ask, page) => {
          const { user, isKnown } = ask(Session);
          if (!isKnown) return "wait";
          return user ? null : routes.to("signIn", {}, { query: { next: routes.format(page) } });
        },
        children: { top: { view: lazy("Account") }, orders: { view: lazy("Order"), scenarios: [editing] } },
      },
      loop: {
        children: {
          a: { view: Home, redirect: () => routes.to("loop.b") },
          b: { view: Home, redirect: () => routes.to("loop.a") },
          self: { view: lazy("Self"), redirect: () => routes.to("loop.self") },
        },
      },
    },
  });

cleanUpHistory();
beforeEach(() => {
  loads = [];
  gates = [];
  isGated = false;
});

const SIGN_IN = `/sign-in?next=${encodeURIComponent(`${BASE}/account`)}`;

type Known = { user: string | null; isKnown: boolean };
function start(
  at: string,
  session?: Known,
  { snapshot, ...options }: SyncRoutesOptions & { snapshot?: Snapshot } = {},
) {
  history.pushState(null, "", BASE + at);
  const app = createApp({ root: Root, router: makeRouter(), historyLimit: 100, ...(snapshot && { snapshot }) });
  if (session) app.trySend(SetSession, session);
  show(app, options);
  const know = (user: string | null) => app.trySend(SetSession, { user, isKnown: true });
  return { app, know };
}
const alice: Known = { user: "Alice", isKnown: true };
const unknown: Known = { user: null, isKnown: false };

describe("redirect", () => {
  test("a link leads elsewhere, without loading the page or leaving it in the history", async () => {
    start("/");
    await arrive("/", "Home");
    const { length } = history;
    click("#account");
    await arrive(SIGN_IN, "Sign in");
    expect([loads, history.length]).toEqual([["Sign in"], length + 1]);
    history.back();
    await until(() => expect(path()).toBe("/"));
    await pass();
    expect(path()).toBe("/");
  });

  test("after signing in, goes to the page first asked for, and the sign-in page isn't returned to", async () => {
    const { app } = start("/");
    click("#account");
    await arrive(SIGN_IN, "Sign in");
    app.trySend(SetSession, alice);
    app.emit(Go, routes.parse(app.ask(routes.current)!.query.next!));
    await arrive("/account", "Account");
    history.back(); // To the entry of the sign-in page, which now leads here
    await pass();
    await arrive("/account", "Account");
    history.back();
    await until(() => expect(path()).toBe("/"));
  });

  test("replaces the URL that was opened", async () => {
    history.pushState(null, "", BASE);
    const { length } = history;
    start("/account");
    await arrive(SIGN_IN, "Sign in");
    expect(history.length).toBe(length + 1); // By start
    expect(loads).toEqual(["Sign in"]);
  });

  test("the back button leads elsewhere too, once signed out", async () => {
    const { know } = start("/account", alice);
    await arrive("/account", "Account");
    document.querySelector("main")!.insertAdjacentHTML("beforeend", `<a id="x" href="${BASE}/about">x</a>`);
    click("#x");
    await arrive("/about", "About");
    know(null);
    history.back();
    await arrive(SIGN_IN, "Sign in");
    history.forward();
    await arrive("/about", "About");
  });

  test("while it says to wait on opening, shows loading, and then goes on or elsewhere without adding to the history", async () => {
    for (const [user, at, heading] of [
      ["Alice", "/account", "Account"],
      [null, SIGN_IN, "Sign in"],
    ] as const) {
      const { app, know } = start("/account", unknown);
      const { length } = history;
      await pass();
      expect([path(), title(), app.ask(routes.current)]).toEqual(["/account", "Waiting", null]);
      know(user);
      await arrive(at, heading);
      expect([history.length, status()]).toEqual([length, ""]);
      cleanUp();
    }
  });

  test("while it says to wait after a link, the previous page stays, and a later link takes its place", async () => {
    const { know } = start("/", unknown);
    click("#account");
    await pass();
    expect([path(), status()]).toEqual(["/", "account.top"]);
    know("Alice");
    await arrive("/account", "Account");
    cleanUp();

    const second = start("/", unknown);
    click("#account");
    click("#about");
    await arrive("/about", "About");
    second.know("Alice");
    await pass();
    expect([path(), status()]).toEqual(["/about", ""]);
  });

  test("the back button waits as well, and then goes there", async () => {
    const { app, know } = start("/account", alice);
    await arrive("/account", "Account");
    app.trySend(routes.Navigate, routes.to("home"));
    await until(() => expect(path()).toBe("/"));
    app.trySend(SetSession, unknown);
    history.back();
    await until(() => expect([path(), status()]).toEqual(["/", "account.top"]));
    await pass();
    expect([path(), status()]).toEqual(["/", "account.top"]);
    know("Alice");
    await arrive("/account", "Account");
    history.forward();
    await until(() => expect(path()).toBe("/"));
  });

  test("a view that can't be loaded after waiting is reported like any other", async () => {
    isGated = true;
    const { app, know } = start("/", unknown);
    click("#account");
    await until(() => expect(gates.length).toBe(1)); // The link loads the page meanwhile
    gates[0]!.fail();
    await until(() => expect(status()).toBe("failed"));
    click("#account");
    gates[1]!.open();
    await until(() => expect(app.history.at(-1)!.messages.at(-1)!.name).toBe("PageWaiting"));
    expect(status()).toBe("account.top");
    know(null); // Now the view of the sign-in page is needed
    await until(() => expect(gates.length).toBe(3));
    gates[2]!.fail();
    await until(() => expect(status()).toBe("failed"));
    expect([path(), app.ask(routes.failed)?.name]).toEqual(["/", "account.top"]);
    expect(app.history.at(-1)!.messages.map(({ name }) => name)).toEqual(["PageFailed", "NavigateFailed"]);
  });

  test("if where a link leads changes while its view loads, the other view is loaded too before moving", async () => {
    isGated = true;
    const { know } = start("/", alice);
    click("#account");
    know(null);
    gates[0]!.open();
    await until(() => expect(loads).toEqual(["Account", "Sign in"]));
    expect([path(), title(), status()]).toEqual(["/", "Home", "account.top"]);
    gates[1]!.open();
    await arrive(SIGN_IN, "Sign in");
  });

  test("Navigate and goTo can't get past it, and goTo waits", async () => {
    const { app, know } = start("/", unknown);
    app.emit(Go, routes.to("account.top"));
    await pass();
    expect([path(), app.ask(guide).step, app.ask(routes.loading)]).toEqual(["/", "going", null]);
    know(null);
    await arrive(SIGN_IN, "Sign in");
    expect(app.ask(guide).step).toBe("there");
    app.trySend(routes.Navigate, routes.to("home"));
    app.trySend(routes.Navigate, routes.to("account.top"));
    await arrive(SIGN_IN, "Sign in");
  });

  test("isn't called while a page is shown, and asks before a move that ends what is edited", async () => {
    const { app, know } = start("/account/orders/1", alice);
    await arrive("/account/orders/1", "Order");
    app.input(bind(Draft, "text"), "Changed");
    know(null);
    await pass();
    expect(path()).toBe("/account/orders/1");
    // Only the query changes, but the move leads away
    app.emit(routes.NavigateRequested, routes.to("account.orders", { id: "1" }, { query: { tab: "2" } }));
    expect(app.ask(editing).step).toBe("confirming");
    app.emit(Discard);
    await until(() => expect(title()).toBe("Sign in"));
  });

  test("isn't called for a page restored from a saved state", async () => {
    const { app, know } = start("/account", alice);
    know(null);
    const saved = reload(app.snapshot());
    cleanUp();
    start("/account", undefined, { snapshot: saved });
    await arrive("/account", "Account");
  });

  test("going on without end is an error, and leading to the same page isn't", async () => {
    const { app } = start("/loop/self");
    await arrive("/loop/self", "Self");
    expect(() => app.trySend(routes.Navigate, routes.to("loop.a"))).toThrow(/keeps sending people on without end/);
    expect(path()).toBe("/loop/self");
  });

  test("an error in it is reported, and the page and the URL stay together", async () => {
    let isBroken = false;
    const router = createRouter(routes, {
      missing: titled("Missing"),
      children: {
        home: { view: Home },
        signIn: { view: Home },
        about: {
          view: titled("About"),
          redirect: () => {
            if (isBroken) throw new Error("broken");
            return null;
          },
        },
        account: { children: { top: { view: titled("Account") }, orders: { view: Home } } },
        loop: { children: { a: { view: Home }, b: { view: Home }, self: { view: Home } } },
      },
    });
    history.pushState(null, "", `${BASE}/about`);
    const errors: unknown[] = [];
    const app = createApp({ root: Root, router, onError: (error) => errors.push(String(error)) });
    const target = show(app);
    target.insertAdjacentHTML(
      "beforeend",
      `<a id="next" href="${BASE}/account">x</a><a id="to" href="${BASE}/about">x</a>`,
    );
    const at = () => [path(), app.ask(routes.current)!.name];
    click("#next");
    expect(at()).toEqual(["/account", "account.top"]);

    isBroken = true;
    history.back();
    await until(() => expect(errors).toEqual(["Error: broken"]));
    await until(() => expect(at()).toEqual(["/account", "account.top"]));
    click("#to");
    expect([errors.length, ...at()]).toEqual([2, "/account", "account.top"]);
    // Only following the link reports it.
    document.querySelector("#to")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await pass();
    expect(errors.length).toBe(2);

    isBroken = false;
    click("#to");
    expect(at()).toEqual(["/about", "about"]);
  });

  test("waiting goes on after a restore, and works on the server", async () => {
    const first = start("/", unknown);
    click("#account");
    await pass();
    const saved = reload(first.app.snapshot());
    cleanUp();
    const { know } = start("/", undefined, { snapshot: saved });
    expect(status()).toBe("account.top");
    know("Alice");
    await arrive("/account", "Account");

    const server = createServerApp({ root: Root, router: makeRouter() });
    server.emit(routes.NavigateRequested, routes.to("account.top"));
    expect(server.ask(routes.current)).toEqual(routes.parse(BASE + SIGN_IN));
  });

  test("parse takes a string, and never leads outside", () => {
    expect(routes.parse(`${BASE}/about?q=1`)).toEqual(routes.to("about", {}, { query: { q: "1" } }));
    expect(routes.parse("https://example.com/x").name).toBe("missing");
    expect(routes.format(routes.parse("https://example.com/x"))).toBe("/x");
  });
});

describe("loading ahead of a link", () => {
  const over = (selector: string, type = "pointerover") =>
    document.querySelector(selector)!.dispatchEvent(new PointerEvent(type, { bubbles: true }));

  test("starts when the pointer or the focus stays, or on a press, but not when passing over", async () => {
    start("/");
    over("#about b");
    await pass(30);
    over("h1");
    await pass(150);
    expect(loads).toEqual([]);

    over("#about b");
    await pass(60);
    over("#about i"); // Still the same link
    await pass(60);
    expect(loads).toEqual(["About"]);
    over("#account");
    await pass(150);
    expect(loads).toEqual(["About", "Sign in"]); // Where it would lead
    over("#away");
    await pass(150);
    over("#about");
    await pass(150);
    expect(loads.length).toBe(2); // Only once
    cleanUp();

    loads = [];
    start("/");
    document.querySelector<HTMLElement>("#about")!.focus();
    await pass(150);
    expect(loads).toEqual(["About"]);
    cleanUp();

    loads = [];
    start("/");
    over("#about", "pointerdown");
    expect(loads).toEqual(["About"]);
    expect(status()).toBe(""); // It isn't a move
  });

  test("can be turned off and on, for all links or some", async () => {
    start("/");
    over("#off b");
    over("#off", "pointerdown");
    await pass(150);
    expect(loads).toEqual([]);
    cleanUp();

    start("/", undefined, { preload: false });
    over("#about", "pointerdown");
    expect(loads).toEqual([]);
    over("#on b");
    await pass(150);
    expect(loads).toEqual(["About"]);
  });

  test("a failure does nothing, and following the link tries again", async () => {
    isGated = true;
    start("/");
    over("#about", "pointerdown");
    gates[0]!.fail();
    await pass();
    expect(status()).toBe("");
    click("#about");
    expect(gates.length).toBe(2);
    gates[1]!.open();
    await arrive("/about", "About");
  });

  test("isn't done if the browser was asked to save data, while viewing the past, or after stopping", async () => {
    const { app } = start("/");
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    try {
      over("#on", "pointerdown");
    } finally {
      delete (navigator as { connection?: unknown }).connection;
    }
    app.travel(app.history.at(-1)!.seq);
    over("#about", "pointerdown");
    app.returnToLive();
    over("#about");
    cleanups.splice(2).forEach((cleanup) => cleanup());
    await pass(150);
    expect(loads).toEqual([]);
  });
});
