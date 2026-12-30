---
description: Make a page's HTML on the server, and let the browser take it over.
---

# Rendering on the server

With `telmajs/server`, you can make a page's HTML on the server (SSR), or make all pages into files when building. The page can be read before any script has loaded, and the browser then takes over the same elements. Views and scenarios need no changes.

There are three parts: a file that [makes a page](#making-the-page), an `index.html` that says [where to put it](#putting-it-into-the-page), and Vite, which [turns every page into a file](#making-pages-into-files) or gives [your server](#using-your-own-server) a function to call. This site is made in the first way, and [`examples/ssr/`](https://github.com/tana-gh/telma/tree/main/examples/ssr) runs the [articles example](../examples/articles.md) in the second.

## Making the page

```tsx
// src/entry-server.tsx
import { replace } from "telmajs";
import { createServerApp } from "telmajs/server";

export async function render(url: URL) {
  const app = createServerApp({
    root: App,
    scenarios: [editing],
    services: [replace(fetchArticles, () => database.readArticles())], // Instead of a request
  });
  app.emit(NavigateRequested, parseRoute(url));
  await app.until(editing, ({ step }) => step !== "loading", { timeout: 1000 });
  return app.finish(<ArticlesView editing={editing} />); // { html, state }
}
```

```tsx
// src/entry-client.tsx
import { createApp } from "telmajs";
import { hydrate, serverState } from "telmajs/dom";

const app = createApp({ root: App, scenarios: [editing], snapshot: serverState() });
hydrate(app, <ArticlesView editing={editing} />, document.getElementById("screen")!);
```

`fetchArticles` is a [service](./scenarios.md#services). Say in `services` what the server uses in its place, as [below](#requests-on-the-server).

With several pages, use [the router](./routing.md#on-the-server), as `examples/ssr/` does. The view of the page then also has to be loaded, on both sides.

To make the tags for `<head>` too, pass what you pass to `syncHead`, as in `app.finish(view, { head })`. The result then also has `head`.

## Requests on the server

A request such as `fetch("/api/articles")` is written for the browser, and often can't work on the server. Others, such as payments, must never be made there by accident. So a [service](./scenarios.md#services) doesn't run on the server unless you say how.

| Service | On the server |
|---|---|
| Replaced | What you gave runs |
| Not replaced | It doesn't start. During development, a warning tells you its name |
| `service("name", task, { onServer: "run" })` | The real one runs. For requests that work anywhere |
| `service("name", task, { onServer: "skip" })` | It doesn't start, and there is no warning. For what you leave to the browser on purpose |

When it doesn't start, the step stays as it is, and the page is sent showing it, for example as "Loading…". The browser then follows the [`onRestore`](./scenarios.md#running-a-task) of the `run`: with `"rerun"`, that is when the real one runs for the first time.

- **Avoid `onRestore` with a function here.** The scenario would move to another step before the browser takes the page over, so the page would be [built anew](#when-the-html-and-the-state-disagree), losing what was typed. Replace the service, or use `"rerun"`.
- **Don't wait for such a step with `until`.** It would take all of the time you allow.
- **Plain functions always run on the server.** If your app is rendered on a server, wrap its requests in `service`.

## Putting it into the page

Give the file that makes the pages to the plugin, and mark the places in `index.html` with comments. Spaces, as in `<!-- head -->`, are fine.

```ts
// vite.config.ts
export default defineConfig({
  plugins: [telma({ pages: "src/entry-server.tsx" })],
});
```

```html
<!-- index.html -->
<head><!-- head --></head>
<body>
  <div id="screen"><!-- html --></div>
  <!-- state -->
  <script type="module" src="/src/entry-client.tsx"></script>
</body>
```

| Comment | What goes there |
|---|---|
| `html` | The view. Put it inside the element you pass to `hydrate`, with no other elements or comments beside it |
| `state` | A `<script>` element that holds the state, which `serverState` reads. Put it before the script that starts the app |
| `head` | The tags for `<head>`. They include the `<title>`, so don't write another one |

The file has to export `render`, which gets the URL and returns what `finish` returned. It can add these:

- `status`: the status to answer with, such as 404. By default, 200.
- `headers`: for example, `{ location: "/login" }` along with status 302, to send people elsewhere. `html` can then be left out.

With the router, a whole file looks like this.

```tsx
// src/entry-server.tsx
import { loadPage, RouterView } from "telmajs/router";
import { createServerApp } from "telmajs/server";
import type { MadePage } from "telmajs/vite";

export const urls = () => router.urls(); // Only to make pages into files

export async function render(url: URL): Promise<MadePage> {
  const app = createServerApp({ root: App, router });
  app.emit(routes.NavigateRequested, routes.parse(url));
  await loadPage(app);
  const status = app.ask(routes.current)?.name === "missing" ? 404 : 200;
  return { status, ...app.finish(<RouterView />, { head }) };
}
```

The dev server, `vite`, now answers with the HTML of each page, made from the current code.

## Making pages into files

If the file also exports `urls`, `vite build` makes each of those pages into a file in `dist/`, ready for a static host such as GitHub Pages. `vite preview` finds the files in the same way as such hosts do.

- **The URLs start with the `base` of Vite**, as those from [`router.urls()`](./routing.md#on-the-server) do.
- **`404.html` is made too**, from the page for `/404`, so `render` has to return status 404 for it.
- **If any page can't be made, the build fails** and lists the URLs. A status other than 200 counts too.
- **A URL that ends in `/index` can't become a file.** Hosts show `index.html` for `/` as well. Two URLs that would become the same file, such as `/a%2Fb` and `/a/b`, are an error too.
- Each page has the browser load the views on it early, if they are ones that are loaded on demand.

## Using your own server

Without `urls`, `vite build` puts what the browser loads in `dist/`, and `pages.js` in `dist-server/`. Its `renderPage` makes a whole page. What you pass after the URL reaches `render`, for example to give it access to the data.

```ts
import { renderPage } from "./dist-server/pages.js";

const { status, headers, html } = await renderPage(url, readArticles);
response.writeHead(status, headers).end(html);
```

In development, use Vite as a middleware and get the same function from `devPages`.

```ts
import { devPages } from "telmajs/vite";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true } });
const renderPage = devPages(vite); // Send what vite.middlewares doesn't answer to this
```

`pages.js` still needs `node_modules`. To have the packages included in it, set `ssr: { noExternal: true }` in the Vite config.

To do without all this, put the strings that `finish` returns into the page yourself. Replace the comments with a function, as in `template.replace("<!--html-->", () => html)`, since sequences such as `$&` have a special meaning in a plain string.

## Different HTML for some pages

Every page uses `index.html`. If some need other HTML around them, such as another script to start with, put it in `templates/`. The path of the file is the URL that it is for, along with the pages below it.

| File | Pages |
|---|---|
| `index.html` | All that no other file is for |
| `templates/admin.html` | `/admin`, `/admin/users` and so on |
| `templates/admin/reports.html` | `/admin/reports` and those below it |

Before doing this, see if a [view on a node of the router](./routing.md) is enough, as it is for a header or a menu.

- **Write paths in these files from the root**, as in `/src/admin.tsx`.
- **Moving between pages with different HTML loads the whole page**, whether by a link, `Navigate` or the back button. Scenarios are still asked first, but the state is lost unless you [save it](./saving.md#saving-and-restoring).
- **If the loading is stopped, the previous page stays, but no longer changes.** Whatever moves to a page next loads it as a whole.
- When making files, the build warns about a file in `templates/` that no page uses. `templates/admin/index.html` is for `/admin/index`, not `/admin`.

## What to know

- **Create an app for each request.** They don't share any state. `finish` also ends the app, aborting any `run` still in progress. If you give up before that, call `dispose`.
- **`until` decides when the page is ready.** It returns `false` if the time runs out, and you can still send the page: the browser continues from there. If what it reads throws an error, `until` rejects with that error. A `run` that was in progress follows its `onRestore`, just as after a restore.
- **`listen` isn't connected, and `elapsed` and `reached` never hold.** They start working in the browser. Everything else in a scenario runs as usual.
- **All of the state is sent, and anyone who receives the page can read it in the source.** The contents of `secret` are the exception: they appear in neither the HTML nor the state. Wrap tokens and the like, and don't put data in the state that the user mustn't see.
- **What the user did before startup isn't lost.** Text already typed and choices already made reach the scenarios as input right after `hydrate`. Clicks on buttons aren't remembered.
- `ref` is called and `<dialog modal>` is opened only in the browser. The contents of the dialog aren't visible until then.

## When the HTML and the state disagree

If the HTML doesn't match the state, `hydrate` warns in the console and builds the page anew, which loses what was typed. The usual causes are these.

- **The app starts from something other than `serverState()`**, such as data saved in `sessionStorage`. If you use both, decide which one takes precedence.
- **A scenario moved on as soon as it was restored.** This happens if the page was sent during a `run` whose `onRestore` is a function. Wait for the `run` on the server with `until`, or use `"rerun"`.
- **The browser changed the structure**, because the nesting isn't valid HTML. For example, a component that returns a `<tr>` can't go directly inside `<table>`; put a `<tbody>` in between.
- **The view shows something other than the state**, such as the current time or the size of the window, and uses it to decide which elements to show. Differences in text or attributes alone are simply corrected, without a warning.

If the element is empty, `hydrate` does the same as `mount`, and `serverState` returns `undefined` if there is no state in the page. The same code therefore works without a server too.

## Styles and development

Load your CSS with `<link rel="stylesheet" href="/style.css" />` in the page's HTML, rather than with `import` in a script. The dev server applies imported CSS only after the scripts have loaded, so the HTML from the server would appear without styles for a moment. Production builds use a `<link>` either way.

If you change a store or a scenario while editing, the state carried over takes precedence over the server's, so the page may be built anew with a warning.
