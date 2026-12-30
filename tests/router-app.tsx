// An app with a few pages, for the tests of the router. Scenarios on them decide whether to leave.
import {
  bind,
  call,
  command,
  editable,
  end,
  event,
  onEnter,
  own,
  scenario,
  store,
  when,
  type End,
  type Start,
} from "telmajs";
import { view } from "telmajs/dom";
import { createRouter, defineRoutes, RouterView } from "telmajs/router";
import { BASE } from "./pages.ts";

export const tree = {
  path: "/",
  children: {
    home: { path: "" },
    about: { path: "about" },
    articles: { path: "articles", children: { list: { path: "" }, detail: { path: ":id" } } },
  },
} as const;
export const routes = defineRoutes(tree, { base: `${BASE}/` });
export const detail = (id: string) => routes.to("articles.detail", { id });
export type Next = NonNullable<ReturnType<typeof routes.parse>>;

export const Count = store("count", { state: { n: 0 } });
export const Root = store("root", { children: [Count] });
export const Draft = store("draft", { state: { text: "" } });
export const Tick = event("Tick");
export const Save = event("Save");
export const Discard = event("Discard");
export const Keep = event("Keep");
export const Add = command("Add", Count, (s) => {
  s.n++;
});

/** On every page. */
export const session = scenario<{ on: { ticks?: number } }>("session", Root, "on", {
  on: ({ ticks = 0 }) => [when(Tick).do(($) => $.to("on", { ticks: ticks + 1 }))],
});
/** On every page under /articles. Its owner is a descendant of the root, but it can still move. */
export const reading = scenario<{ on: {}; away: {} }>("reading", Count, "on", {
  on: () => [when(Tick).do(($) => $.sendOrSkip(Add)), when(Save).do(($) => $.to("away"))],
  away: () => [onEnter(($) => $.send(routes.Navigate, routes.to("home")).to("on"))],
});
type Editing = {
  editing: Start<{ id: string }>;
  confirming: { id: string; next: Next };
  asking: { id: string };
};
export const editing = scenario<Editing>("editing", Root, "editing", ({ during }) =>
  during(({ id }) => [own(Draft, { text: `Text of ${id}` })], {
    editing: ({ id }) => [
      editable(Draft),
      when(routes.NavigateRequested).do(($, next) =>
        $.ask(Draft).text === `Text of ${id}` ? $.sendOrSkip(routes.Navigate, next) : $.to("confirming", { id, next }),
      ),
      when(Tick).do(($) => $.to("asking", { id })),
    ],
    confirming: ({ id, next }) => [
      when(Discard).do(($) => $.sendOrSkip(routes.Navigate, next)),
      when(Keep).do(($) => $.to("editing", { id })),
    ],
    // What a page's scenario calls can decide too.
    asking: ({ id }) => [call(question, { closed: ($) => $.to("editing", { id }) })],
  }),
);
const question = scenario<{ open: {}; closed: End }>("question", Root, "open", {
  open: () => [when(routes.NavigateRequested).do(($) => $.stay()), when(Keep).do(($) => $.to("closed"))],
  closed: end,
});

export const Layout = view(({ ask }) => (
  <div>
    <nav>
      <a id="home" href={routes.url("home")} aria-current={ask(routes.current)?.name === "home" ? "page" : null}>
        Home
      </a>
      <a id="about" href={routes.url("about")}>
        About
      </a>
      <a id="one" href={routes.url("articles.detail", { id: "1" })}>
        One
      </a>
      <a id="outside" href="/elsewhere">
        Outside
      </a>
    </nav>
    <p id="status">
      {ask(routes.loading) ? "loading" : ""}
      {ask(routes.failed) ? "failed" : ""}
    </p>
    <main tabindex={-1}>
      <RouterView loading={<p>Waiting</p>} />
    </main>
  </div>
));
const Section = view(() => (
  <section>
    <RouterView />
  </section>
));
export const Home = view(() => <h1>Home</h1>);
export const About = view(() => (
  <>
    <h1>About</h1>
    <h2 id="team" style="margin-top: 3000px; height: 3000px">
      Team
    </h2>
  </>
));
export const List = view(() => <h1>List</h1>);
export const Detail = view(({ ask }) => (
  <>
    <h1>Article</h1>
    <input value={bind(Draft, "text")} />
    <p id="step">{ask(editing).step}</p>
  </>
));
export const Missing = view(({ ask }) => {
  const path = () => {
    const page = ask(routes.current);
    return page?.name === "missing" ? page.params.path : "";
  };
  return <h1>Nothing at {path()}</h1>;
});

/** Has the view of the about page wait until it is told to go on. */
export function gate() {
  const waiting: { open: () => void; fail: (error: Error) => void }[] = [];
  return { waiting, wait: () => new Promise<void>((open, fail) => waiting.push({ open, fail })) };
}

export function routerWith(wait: () => Promise<void> = () => Promise.resolve()) {
  return createRouter(routes, {
    view: Layout,
    scenarios: [session],
    missing: Missing,
    children: {
      home: { view: Home },
      about: { view: () => wait().then(() => ({ default: About })) },
      articles: {
        view: Section,
        scenarios: [reading],
        children: {
          list: { view: async () => List },
          detail: {
            view: async () => ({ default: Detail }),
            scenarios: [editing],
            paths: () => [{ id: "1" }, { id: "2" }],
          },
        },
      },
    },
  });
}
