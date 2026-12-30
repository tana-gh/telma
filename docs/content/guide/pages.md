---
description: Keep the page, the URL and the contents of head in step.
---

# Pages, URLs and titles

A page is a position of a scenario, like anything else in the app. The URL and the title follow from it.

If your app has several pages, start with [Routing](./routing.md). It does what `syncUrl` does here, and also decides which view and scenarios belong to each page. The parts below on scrolling and titles apply to both.

## Keeping the URL in step

`syncUrl` from `telmajs/url` keeps the page and the URL in step.

```ts
import { syncUrl } from "telmajs/url";

syncUrl(app, {
  route, // The current page. null if it isn't decided yet
  request: NavigateRequested, // A request to go somewhere
  parse: (url) => parseRoute(url), // From a URL to a page
  format: (route) => formatRoute(route), // From a page to a path
});
```

The back button and `<a href="...">` links don't change the page directly; they emit the `request` event. A scenario decides whether to go.

- When the page changes, so does the URL.
- If the page doesn't change, the request is taken as declined and the URL is put back. Moving to that same page afterward goes back to the original history entry instead of adding a new one.
- Links with `target`, `download` or `rel="external"`, and clicks with the Ctrl key held, are left to the browser.

We recommend deriving the current page from a scenario's position with a `query`. If you hold it as separate state, the two can disagree.

## Scrolling after moving

A browser scrolls to the right place when it loads a whole page. When the app changes the page by itself, it doesn't, so a new page can start halfway down. Add `scroll` to `syncUrl` to take care of it.

```ts
syncUrl(app, {
  route,
  request: NavigateRequested,
  parse: parseRoute,
  format: formatRoute,
  scroll: { focus: "main" }, // Or just true
});
```

| When | The window |
|---|---|
| Moving to a new page | Goes to the top |
| Going back or forward, or reloading | Goes to where the reader was |
| Following a link to a heading (`#...`) | Goes to the heading |
| Only the part after `?` changes, as with a filter | Stays where it is |
| The move is declined | Stays where it is |

- `focus` is a selector of the element to focus after moving to another page. People who use a screen reader then notice that the page has changed. Give that element `tabindex="-1"`, as in `<main tabindex="-1">`.
- To reach headings on other pages, keep the part after `#` in the page, so that `format` returns it.
- If pages are loaded after the URL changes, also give `shown`, a query of the page that is on the screen. Return `null` from it while loading. Scrolling waits until the page is there.
- Only the window is scrolled, not elements that scroll by themselves. While viewing the past, other pages aren't scrolled, and the reader's position is kept.

## Titles and other parts of `<head>`

`syncHead` from `telmajs/head` keeps the title, and any `<meta>` and `<link>` you add, in step with the page. As with the URL, you determine them in one place from a scenario's position.

```ts
import { syncHead, type Head } from "telmajs/head";

const head = query(App, (_, ask): Head => {
  const { step, data } = ask(editing);
  if (step === "editing") return { title: `Editing “${data.original.title}”` };
  return {
    title: "Articles",
    meta: [
      { name: "description", content: "All articles" },
      { property: "og:title", content: "Articles" },
    ],
    link: [{ rel: "canonical", href: "https://example.com/" }],
  };
});

syncHead(app, head);
```

- `title` is required. `meta` and `link` may be left out, and their attribute names are the same as in HTML.
- Tags are changed only when their contents change. While viewing the past, they are those of that time.
- Apart from the title, only the tags that Telma added (marked with `data-telma`) are changed. Write things that never change, such as the character encoding and stylesheets, in the page's HTML, and don't write the same `description` in both places.
- In tests, read it with `app.ask(head)`.
- Search engines and services that show previews of links may not run JavaScript. To make sure these tags reach them, also make them [on the server](./ssr.md).
