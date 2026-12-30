---
description: Pages with the router, a form, and a question before unsaved changes are thrown away.
---

# Managing articles

A list and a page for editing each article. Pages have URLs, and leaving with unsaved changes asks first.

```demo [articles 330]
```

Things to try:

- **Open an article, change it, and press the browser's back button.** A dialog asks whether to discard the changes. The URL stays the same until you decide.
- **Fail the next request, then save.** What you typed is kept, and you can try again.
- **Reload this page after typing.** The draft is still there.

In a new tab, you can see the URL and the title change. The example also comes with the [devtools](../guide/devtools.md), where you can go back to earlier screens. They are for development, and aren't part of ordinary production builds.

## The flow

There are two scenarios. `fetching` gets the articles, and runs on every page. `editing` runs only on the page of an article: it ends on leaving the page, and starts anew for another article.

A link or the back button asks to move to another page. While editing, the scenario decides whether to go. After saving, it moves by itself: `saving` starts loading the view of the list, and `leaving` goes there once it is ready.

::: flow articles/editing
Editing an article
:::

## The scenarios

The steps the example is in now are marked. On the list, `editing` isn't running.

::: source articles/scenario.ts
:::

## The views

What surrounds every page:

::: source articles/view.tsx
:::

The pages. Each file is loaded when its page is first needed.

::: source articles/list.tsx
:::

::: source articles/edit.tsx
:::

## The state and messages

Commands change the state, and only scenarios send them. Events say what happened.

::: source articles/state.ts
:::

::: source articles/messages.ts
:::

## The pages

The URLs are written in one place, and the views and scenarios of each page in another, so that views and scenarios can use the URLs.

::: source articles/routes.ts
:::

::: source articles/router.tsx
:::

## The services

What the scenarios ask of the world outside. Tests can use [something else](../guide/scenarios.md#services) in their place. Here they only wait a little, in place of a server.

::: source articles/api.ts
:::

The part that starts the app is on [GitHub](https://github.com/tana-gh/telma/tree/main/examples/articles). See also [Routing](../guide/routing.md) and [Inputs](../guide/inputs.md).
