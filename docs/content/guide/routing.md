---
description: Give an app several pages, each with its own URL, view and scenarios.
---

# Routing

`telmajs/router` is for apps with several pages. You write the URLs as a tree, and say which view each page shows and which scenarios run there. Views can be loaded when they are first needed.

The [articles example](../examples/articles.md) uses it.

An app with a single flow doesn't need it. To tie the URL to the position of a scenario of your own instead, see [Keeping the URL in step](./pages.md#keeping-the-url-in-step).

## Defining the URLs

```ts
// routes.ts
import { defineRoutes } from "telmajs/router";

export const routes = defineRoutes({
  path: "/",
  children: {
    home: { path: "" },
    articles: {
      path: "articles",
      children: {
        list: { path: "" }, // /articles
        detail: { path: ":id" }, // /articles/1
      },
    },
  },
});
```

The pages are the nodes without children, named by their place in the tree: `home`, `articles.list` and `articles.detail`. A part that starts with `:` is a param. Params are always strings.

Write links as ordinary `<a>` elements. `routes.url` makes the URL, and a wrong name or a missing param is a type error.

```tsx
<a href={routes.url("articles.detail", { id: "1" })}>Introduction</a>
```

What comes after `?` and `#` isn't written in the tree. Every page has it as `query` and `hash`, and you can give it as the third argument: `routes.url("articles.list", {}, { query: { q: "telma" } })`.

## Giving pages views and scenarios

```tsx
// router.tsx
import { createRouter } from "telmajs/router";

export const router = createRouter(routes, {
  view: Layout,
  scenarios: [session], // On every page
  missing: NotFound, // For URLs that fit nothing
  children: {
    home: { view: () => import("./home.tsx") },
    articles: {
      children: {
        list: { view: () => import("./list.tsx") },
        detail: { view: () => import("./detail.tsx"), scenarios: [editing] }, // Only on /articles/:id
      },
    },
  },
});
```

```tsx
// main.tsx
import { syncRoutes, RouterView } from "telmajs/router";

const app = createApp({ root: App, router });
syncRoutes(app, { scroll: { focus: "main" } });
mount(app, <RouterView />, document.body);
```

A node with children can have a `view` too. It surrounds the pages below, and shows them where it has `<RouterView />`.

```tsx
export const Layout = view(({ ask }) => (
  <>
    <nav>
      <a href={routes.url("home")} aria-current={ask(routes.current)?.name === "home" ? "page" : null}>
        Home
      </a>
    </nav>
    <main tabindex={-1}>
      <RouterView loading={<p>Loading…</p>} />
    </main>
  </>
));
```

`syncRoutes` keeps the page and the URL in step, and [scrolls](./pages.md#scrolling-after-moving) and moves the focus after moving. Without it, the app doesn't know which page to show, and links load the whole page again. A warning in the console tells you if you forget it.

It is separate from `createApp` so that the app also works where there is no address bar. In tests, choose the page with `app.emit(routes.NavigateRequested, routes.to("home"))`.

## Where a scenario runs

A scenario given to a node runs while the page is at that node or below it.

| Given to | Runs on | Starts anew when |
|---|---|---|
| The top | Every page | Never |
| `articles` | `/articles`, `/articles/1`, … | Coming back from outside `/articles` |
| `detail` | `/articles/1`, … | Moving to another article, or coming back |

- On leaving, the scenario ends, and what it placed with `own` goes with it. To keep something, put it in a store that is always there, such as a child of `App`.
- A change after `?` or `#` alone doesn't end anything.
- The entry step receives the params: `Start<{ id: string }>` for `detail`.
- A flow that spans several pages, such as a checkout, belongs to the node above all of them.
- Read it with `ask(editing)` in the views of its pages. Anywhere else use `ask(maybe(editing))`, which is `null` while it isn't running.

The owner of these scenarios is a store that is always there, usually `App`.

## Sending people elsewhere

Write `redirect` on a node to send people elsewhere before a page there is shown, such as to sign in. It applies to every page at that node and below.

```tsx
account: {
  redirect: (ask, page) => {
    const { user, isKnown } = ask(Session);
    if (!isKnown) return "wait";
    return user ? null : routes.to("signIn", {}, { query: { next: routes.format(page) } });
  },
  children: { … },
},
```

| It returns | What happens |
|---|---|
| `null` | The page is shown |
| A page | That page is shown instead. The one asked for isn't loaded, and leaves nothing in the browser's history |
| `"wait"` | Nothing yet. It is called again when what it read changes. The previous page stays, or `loading` of `<RouterView>` is shown if there is none |

It applies to every kind of move: opening a URL, links, the back button, `Navigate` and `goTo`.

To return to the page first asked for, read `next` after signing in. `routes.parse` makes it a page of this app whatever it says, so it can't lead to another site.

```ts
checking: ({ name }) => [
  run(signIn, { name }, {
    ok: ($, user) => {
      const next = $.ask(routes.current)?.query.next ?? routes.url("home");
      return $.send(SetUser, user).to("returning", { to: routes.parse(next) });
    },
    fail: ($) => $.to("asking", { error: "Could not sign in" }),
    onRestore: "rerun",
  }),
],
returning: ({ to }) => [
  goTo(to, { ok: ($) => $.to("left"), fail: ($) => $.to("asking", { error: "Could not open the page" }) }),
],
```

Give the sign-in page a `redirect` too, so that the back button doesn't lead to it after signing in.

```tsx
signIn: { view: SignIn, scenarios: [signingIn], redirect: (ask) => (ask(Session).user ? routes.to("home") : null) },
```

- **It isn't called while a page is shown.** If the session ends in the middle of editing, the page stays, so that nothing typed is lost. To leave on signing out, use `goTo`. To ask for signing in again in place, see the [re-login example](../examples/reauth.md).
- **It isn't called for a page restored from a saved state** either, for the same reason.
- **It only guides people.** Anyone can read the code and the state in their browser, so the server must check who may have the data.
- **Don't put it on a node above the page it leads to**, or that page would be sent on as well. Being sent on without end is an error.

## Asking before leaving

A link or the back button emits `routes.NavigateRequested`. If a scenario that the move would end waits for it, that scenario decides. To go, it sends `routes.Navigate`.

```ts
type Editing = {
  editing: Start<{ id: string }>;
  confirming: { id: string; next: Page<typeof routes.tree> };
};

editing: ({ id }) => [
  editable(Draft),
  when(routes.NavigateRequested).do(($, next) =>
    isDirty($) ? $.to("confirming", { id, next }) : $.sendOrSkip(routes.Navigate, next),
  ),
],
confirming: ({ id, next }) => [
  when(DiscardPressed).do(($) => $.sendOrSkip(routes.Navigate, next)),
  when(KeepPressed).do(($) => $.to("editing", { id })),
],
```

**If no such scenario waits for it, the page changes.** This includes steps in which you don't want to leave, so a step that is saving should wait for it and stay: `when(routes.NavigateRequested).do(($) => $.stay())`. Scenarios that go on after the move aren't asked. To have one react to it, such as to close a menu, wait for `routes.Navigated` instead.

If the page doesn't change, the URL is put back.

## Moving from a scenario

Write `goTo` in a step, with a page made by `routes.to`. It loads the view of that page, and then moves. Until then the previous page stays on the screen.

```ts
import { goTo } from "telmajs/router";

saving: ({ id, article }) => [
  run(saveArticle, article, {
    ok: ($, saved) => $.send(PutArticle, saved).to("leaving", { id }),
    fail: ($) => $.to("editing", { id }),
    onRestore: "rerun",
  }),
],
leaving: ({ id }) => [
  goTo(routes.to("articles.list"), {
    ok: ($) => $.to("left"),
    fail: ($) => $.to("editing", { id, error: "Could not open the list" }),
  }),
],
left: end,
```

- `ok` runs together with the move. If the view is already loaded, that is right away. The scenario of a page that was left ends anyway, so here `left` is a step with `end`.
- `fail` runs if the view couldn't be loaded. The page doesn't change. `routes.failed` and `routes.NavigateFailed` are only for links and the back button, so say here what happens.
- It doesn't emit `NavigateRequested`, so no scenario is asked.
- If a link is followed in the meantime, that comes first, as the later request. Wait for `NavigateRequested` and stay, as above, if you don't want that.
- After a restore, the view is loaded again.
- In tests, the views are loaded too, so wait before checking the page: `await vi.waitFor(() => expect(app.ask(routes.current)?.name).toBe("articles.list"))`.

To move without waiting, send `routes.Navigate`. Use it for a page that was asked for by a link, as its view is already loaded. For any other page, the previous one goes away at once, and `loading` of `<RouterView>` is shown until the view is there.

### Loading a view early

If you know where the scenario goes next, `preload` can start loading that view while something else takes time.

```ts
saving: ({ id, article }) => [
  preload(routes.to("articles.list")),
  run(saveArticle, article, { … }),
],
```

If the view is there by the time of `goTo`, the page changes right away. If it isn't, `goTo` waits for the rest of the same loading. A failure of `preload` alone does nothing, as `goTo` tries again.

For links, this happens [by itself](#links-that-load-ahead).

## Loading views

Give `view` a function that imports a file, and the view is loaded when it is first needed. Export the view as `default`.

When a link or the back button asks for such a page, **the view is loaded first, and the previous page goes on working until then**. Only then is `NavigateRequested` emitted. If loading fails, the app stays on the previous page.

| Read | It is |
|---|---|
| `ask(routes.current)` | The page now. `null` until the first one is decided |
| `ask(routes.loading)` | The page being loaded, or for which [`redirect`](#sending-people-elsewhere) says to wait, or `null`. Use it to show a bar at the top of the screen |
| `ask(routes.failed)` | The page that couldn't be loaded, or `null`. It is `null` again once another move begins |

`loading` of `<RouterView>` is shown in place of the page when its view can't be loaded beforehand: when the app starts, when a scenario sends `Navigate`, and while viewing the past.

Two events tell you what happened, whichever page it is.

- `routes.Navigated`: the page has changed, and its view is loaded. The payload is the page, so this is the place to count page views.
- `routes.NavigateFailed`: a view couldn't be loaded. The payload has `page` and `error`. This also happens when you publish a new version and the files of the old one are gone. Suggest reloading the page.

Scenarios aren't loaded this way. They are always there, so that a saved state can be restored on any page.

### Links that load ahead

`syncRoutes` starts loading the view of a page when a link to it seems about to be followed: when the pointer or the focus stays on the link for a tenth of a second, or when it is pressed. Links that the pointer only passes over load nothing.

It loads only the file with the view, and each file once, so a hundred links to articles load one file. No scenario starts, and no data is fetched. If it fails, following the link tries again.

To choose for yourself:

```tsx
syncRoutes(app, { preload: false }); // Off for all links

<a href={routes.url("report")} data-preload="false">Report</a> // Off for this link
<ul data-preload="false">…</ul> // Off for the links inside
```

`data-preload="true"` turns it on where `preload: false` turned it off. It is never done in browsers that ask to save data, where that can be told.

## Titles

Decide them from the page, in [one query](./pages.md#titles-and-other-parts-of-head).

```ts
const head = query(App, (_, ask): Head => {
  const page = ask(routes.current);
  switch (page?.name) {
    case "articles.detail":
      return { title: `Article ${page.params.id}` };
    case "missing":
      return { title: "Not found" };
    default:
      return { title: "Articles" };
  }
});
```

## Where the app is placed

`defineRoutes` takes options as its second argument.

- `base`: the path the app is placed at. With Vite, pass `import.meta.env.BASE_URL`. Links to outside it are left to the browser.
- `mode: "hash"`: puts the page after `#`, as in `/#/articles/1`. Use it if your server can't return the same HTML for every URL. The server never sees what is after `#`, so it can't be combined with making the HTML on the server. Write links to headings with `routes.url` too, giving `hash`; a plain `#heading` would be taken as a page.

## On the server

Load the view before making the HTML, and before taking it over in the browser.

```tsx
// On the server
const app = createServerApp({ root: App, router });
app.emit(routes.NavigateRequested, routes.parse(url));
await loadPage(app);
const { html, state } = app.finish(<RouterView />);
```

```tsx
// In the browser
const app = createApp({ root: App, router, snapshot: serverState() });
await loadPage(app);
hydrate(app, <RouterView />, document.getElementById("screen")!);
syncRoutes(app);
```

`app.ask(routes.current)?.name === "missing"` tells you to answer with status 404. If `redirect` led elsewhere, `routes.format(app.ask(routes.current)!)` differs from the URL that was asked for, so answer with status 302 and that URL. If the page also needs data, say in `services` [how the server gets it](./ssr.md#requests-on-the-server), and wait for it with `until`.

`router.urls()` lists every page, to [make them into files](./ssr.md#making-pages-into-files). Pages with params need `paths`, which lists them:

```ts
detail: { view: () => import("./detail.tsx"), paths: async () => (await database.readArticles()).map(({ id }) => ({ id })) },
```

## What to know

- If two pages fit a URL, fixed words come before params, whichever is written first.
- The addresses of files lead to their pages too, unless a page fits as it is: `/about.html` to `/about`, and `/index.html` and `/index` to `/`. `syncRoutes` then corrects the URL.
- If a name after `?` is repeated, only the last one is kept.
