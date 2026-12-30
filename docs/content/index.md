---
title: Telma
description: A web UI library where each flow of your app reads from start to finish, and can be saved, restored and tested.
---

::: hero
# ![Telma](logo)

**Long flows, written in one place**

A web UI library where each flow of your app reads from start to finish, and can be saved, restored and tested.

- [Quick Start](./quick-start.md)
- [Guide](./guide/overview.md)
- [View on GitHub](https://github.com/tana-gh/telma)

*Experimental: the API may change without notice*
:::

::: features
- **Flows in one place** "Pay; if the login has expired, log in again; then return to the payment" is a single scenario, not handlers scattered across components.
- **Picks up from the middle** The state and the position of every scenario are plain data. Restore them after a reload, or go back in time.
- **No virtual DOM** JSX is split at compile time into static HTML and dynamic parts. Only the parts that changed are updated.
- **Forgetting is a type error** Leave out an exit, a failure or a refused command, and TypeScript tells you before your users do.
- **Rendering on the server** The browser takes over the HTML as it is, and scenarios carry on from where the server stopped.
- **Devtools included** See the history of your app, return to any point in it, and view each scenario as a flow diagram.
:::

## A flow you can read

A scenario lists its steps. Each step says what it waits for, and where to go next. Try the example, and watch it move through the code.

```demo [checkout 440]
```

::: source checkout/scenario.ts
export const checkout
:::

Reload the page while it is paying, and it carries on from there. All that takes is [a few lines](./guide/saving.md) that save the state.

## Views that only show

A view reads the state and says what the user did. It never decides what comes next, so there is only one place to look when you want to know.

::: source checkout/view.tsx
export const ShopView
:::

Build an app like this in the [Quick Start](./quick-start.md#your-first-app), or see [more examples](./examples/reauth.md).
