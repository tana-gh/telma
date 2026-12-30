import { expect, test, vi } from "vitest";
import { command, createApp, event, scenario, store, when, type Start } from "telmajs";
import { view } from "telmajs/dom";
import { createRouter, defineRoutes, goTo, type Page } from "telmajs/router";
import { randomFrom } from "./helpers.ts";
import { BASE, cleanUpHistory, pass, path, show, title } from "./pages.ts";

const routes = defineRoutes(
  {
    path: "/",
    children: { a: { path: "a" }, b: { path: "b" }, edit: { path: "edit/:id" }, gated: { path: "gated" } },
  },
  { base: BASE },
);
type Next = Page<typeof routes.tree>;
type Answer = "go" | "wait" | "a";

const Root = store("root", { state: { dirty: false, answer: "go" as Answer } });
const Set = command("Set", Root, (s, change: Partial<typeof Root.initial>) => {
  Object.assign(s, change);
});
const Discard = event("Discard");
const Keep = event("Keep");
const Stop = event("Stop");
const Go = event<Next>("Go");

/** Moves by itself, from any page. */
const guide = scenario<{ idle: {}; going: { to: Next } }>("guide", Root, "idle", {
  idle: () => [when(Go).do(($, to) => $.to("going", { to }))],
  going: ({ to }) => [
    goTo(to, { ok: ($) => $.to("idle"), fail: ($) => $.to("idle") }),
    when(Stop).do(($) => $.to("idle")),
  ],
});
/** Decides whether to leave the pages of edit. */
const editing = scenario<{ editing: Start<{ id: string }>; confirming: { id: string; next: Next } }>(
  "editing",
  Root,
  "editing",
  {
    editing: ({ id }) => [
      when(routes.NavigateRequested).do(($, next) =>
        $.ask(Root).dirty ? $.to("confirming", { id, next }) : $.sendOrSkip(routes.Navigate, next),
      ),
    ],
    confirming: ({ id, next }) => [
      when(Discard).do(($) => $.sendOrSkip(routes.Navigate, next)),
      when(Keep).do(($) => $.to("editing", { id })),
    ],
  },
);

/**
 * The history entry the app starts at, as if it had been reloaded there. Going back stops here, but while a move of the
 * app itself is still under way it can go further. The entries before this keep it from leaving the app.
 */
const START = 4;

cleanUpHistory(85);

test.each([11, 108, 205, 302])(
  "whatever is done in whatever order, the URL, the page and the screen agree in the end (seed %i)",
  { timeout: 20_000 },
  async (seed) => {
    const random = randomFrom(seed);
    const loading: { open: () => void; fail: () => void }[] = [];
    const titled = (name: string) => view(() => <main>{name}</main>);
    const lazy = (name: string) => () =>
      new Promise<{ default: ReturnType<typeof titled> }>((resolve, reject) =>
        loading.push({ open: () => resolve({ default: titled(name) }), fail: () => reject(new Error("offline")) }),
      );
    const router = createRouter(routes, {
      scenarios: [guide],
      missing: titled("missing"),
      children: {
        a: { view: titled("a") },
        b: { view: lazy("b") },
        edit: { view: lazy("edit"), scenarios: [editing] },
        gated: {
          view: lazy("gated"),
          redirect: (ask) => {
            const { answer } = ask(Root);
            return answer === "a" ? routes.to("a") : answer === "wait" ? "wait" : null;
          },
        },
      },
    });
    for (let i = 0; i <= START; i++) history.pushState({ telma: i }, "", `${BASE}/a`);
    const errors: unknown[] = [];
    const app = createApp({ root: Root, router, onError: (error) => errors.push(error) });
    const target = show(app);

    const follow = (url: string) => {
      target.insertAdjacentHTML("beforeend", `<a href="${url}">Go</a>`);
      const link = target.querySelector<HTMLElement>("a")!;
      link.click();
      link.remove();
    };
    const urls = ["/a", "/b", "/edit/1", "/edit/2", "/gated"].map((url) => BASE + url);
    const actions: Record<string, () => unknown> = {
      link: () => follow(urls[random(urls.length)]!),
      "another link": () => follow(urls[random(urls.length)]!),
      back: () => history.state.telma > START && (history.back(), pass(random(2) ? 25 : 8)),
      forward: () => (history.forward(), pass(random(2) ? 25 : 8)),
      goTo: () => app.emit(Go, routes.parse(urls[random(urls.length)]!)),
      open: () => (loading.shift()?.open(), pass(1)),
      fail: () => (loading.shift()?.fail(), pass(1)),
      dirty: () => app.trySend(Set, { dirty: random(2) === 0 }),
      discard: () => app.emit(Discard),
      keep: () => app.emit(Keep),
      redirect: () => app.trySend(Set, { answer: (["go", "wait", "a"] as const)[random(3)]! }),
      stop: () => app.emit(Stop),
    };
    const names = Object.keys(actions);
    const done: string[] = [];
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 12; i++) {
        const name = names[random(names.length)]!;
        done.push(name);
        await actions[name]!();
      }
      // Let everything that was started finish.
      app.trySend(Set, { dirty: false, answer: "go" });
      await vi.waitFor(
        () => {
          loading.splice(0).forEach(({ open }) => open());
          app.emit(Keep);
          const page = app.ask(routes.current)!;
          const now = [path(), title(), app.ask(routes.loading), app.ask(guide).step, errors];
          expect(now, done.join(", ")).toEqual([routes.format(page).slice(BASE.length), page.name, null, "idle", []]);
        },
        { timeout: 3000, interval: 20 },
      );
      done.push("settled");
    }
  },
);
