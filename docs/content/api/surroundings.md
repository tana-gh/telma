---
description: Routing, keeping the URL and head in step, making HTML on the server, and the Vite plugin.
---

# Routing, URL, head, server and Vite

What connects an app to its surroundings. Each part is imported from a place of its own.

## `telma/router`

::: api telma/router
- `defineRoutes`: [Defining the URLs](../guide/routing.md#defining-the-urls)
- `Routes`: [Loading views](../guide/routing.md#loading-views)
- `createRouter`: [Giving pages views and scenarios](../guide/routing.md#giving-pages-views-and-scenarios), [Sending people elsewhere](../guide/routing.md#sending-people-elsewhere)
- `goTo`: [Moving from a scenario](../guide/routing.md#moving-from-a-scenario)
- `preload`: [Loading a view early](../guide/routing.md#loading-a-view-early)
- `RouterView`: [Giving pages views and scenarios](../guide/routing.md#giving-pages-views-and-scenarios)
- `syncRoutes`: [Giving pages views and scenarios](../guide/routing.md#giving-pages-views-and-scenarios)
- `SyncRoutesOptions`: [Links that load ahead](../guide/routing.md#links-that-load-ahead)
- `loadPage`: [On the server](../guide/routing.md#on-the-server)
- `RouteOptions`: [Where the app is placed](../guide/routing.md#where-the-app-is-placed)
- `RouteNode`
- `Page`
- `PageExtra`
- `NavigateFailure`
:::

### Types

::: types telma/router
- `Router`: What `createRouter` returns. `urls` lists the URL of every page, to [make a static site](../guide/routing.md#on-the-server)
- `GoTo`: What `goTo` returns
- `Preload`: What `preload` returns
- `RouteTree`: The tree passed to `defineRoutes`
- `Contents`: What `createRouter` receives for each node
- `PageView`: A view of a page, or a function that imports it
:::

## `telma/url`

::: api telma/url
- `syncUrl`: [Keeping the URL in step](../guide/pages.md#keeping-the-url-in-step)
- `UrlOptions`
- `ScrollOptions`: [Scrolling after moving](../guide/pages.md#scrolling-after-moving)
:::

## `telma/head`

::: api telma/head
- `syncHead`: [Titles and other parts of `<head>`](../guide/pages.md#titles-and-other-parts-of-head)
- `Head`
- `HeadMeta`
- `HeadLink`
:::

## `telma/server`

::: api telma/server
- `createServerApp`: [Rendering on the server](../guide/ssr.md)
- `ServerAppOptions`
- `ServerApp`
- `ServerPage`: [Putting it into the page](../guide/ssr.md#putting-it-into-the-page)
:::

## `telma/vite`

::: api telma/vite
- `telma`: [Adding it to an existing app](../quick-start.md#adding-it-to-an-existing-app)
- `TelmaOptions`: [Devtools](../guide/devtools.md), [Putting it into the page](../guide/ssr.md#putting-it-into-the-page)
- `MadePage`: [Putting it into the page](../guide/ssr.md#putting-it-into-the-page)
- `devPages`: [Using your own server](../guide/ssr.md#using-your-own-server)
- `RenderPage`
- `FilledPage`
:::
