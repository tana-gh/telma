---
description: Start a new app with Telma, or add it to an existing one, and build a first small app.
---

# Quick Start

::: warning Experimental
Telma is still experimental. Its API may change without notice. On npm, its name is `telmajs`.
:::

You need [Node.js](https://nodejs.org/) 22.12 or later. Some knowledge of TypeScript and JSX helps.

## Starting a new app

The starter is a small memo app that already includes configuration, tests and saving the state.

::: code-group

```sh [npm]
npx degit tana-gh/telma/examples/starter my-app
cd my-app
npm install telmajs
npm run dev
```

```sh [pnpm]
pnpm dlx degit tana-gh/telma/examples/starter my-app
cd my-app
pnpm add telmajs
pnpm dev
```

:::

Open the URL it prints, and write a memo. "Devtools" at the bottom right shows what happened, and lets you go back to earlier screens. The `README.md` in the app says which file to change for what.

Next, see how such an app is made in [Your first app](#your-first-app).

## Adding it to an existing app

Telma works with [Vite](https://vite.dev/) 8 and TypeScript 7.

::: code-group

```sh [npm]
npm install telmajs
npm install -D vite@8 typescript@7
```

```sh [pnpm]
pnpm add telmajs
pnpm add -D vite@8 typescript@7
```

:::

Add the plugin to your Vite config.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { telma } from "telmajs/vite";

export default defineConfig({ plugins: [telma()] });
```

In `tsconfig.json`, load the JSX types from Telma.

```json
{ "compilerOptions": { "jsx": "preserve", "jsxImportSource": "telmajs" } }
```

To see flow diagrams in the [devtools](./guide/devtools.md) too, also install `mermaid@13`.

## Your first app

This is a complete small app for buying what is in a cart. An app is made of four kinds of units, and we write them in this order.

| Unit | Role | Written with |
|---|---|---|
| State | Owns values. Can be split into parents and children | `store`, `query` |
| Messages | Changes to the state (commands) and things that happened (events) | `command`, `event` |
| Scenarios | Wait for events and async tasks, and move on to the next step | `scenario` |
| Views | Show the state, and use events to tell what the user did | `view` |

Put the files in `src/`.

### State

```ts
// state.ts
import { query, store } from "telmajs";

export type Item = { id: string; price: number };

export const Cart = store("cart", { state: { items: [] as Item[] } });
export const App = store("app", { children: [Cart] });

export const total = query(Cart, (s) => s.items.reduce((sum, i) => sum + i.price, 0));
```

A store owns a part of the state. Stores can have children, and one store at the top holds them all. A `query` is a value computed from the state, and is computed again only when needed.

### Messages

```ts
// messages.ts
import { command, event } from "telmajs";
import { Cart, type Item } from "./state.ts";

export const AddItem = command("AddItem", Cart, (s, item: Item) => {
  s.items.push(item);
});
export const ClearCart = command("ClearCart", Cart, (s) => {
  s.items = [];
});

export const AddPressed = event("AddPressed");
export const BuyPressed = event("BuyPressed");
export const CancelPressed = event("CancelPressed");
```

A command changes the state of one store. An event only says that something happened, and changes nothing by itself.

### Scenarios

First, what the scenario asks of the server. Wrapped in `service`, it can be [replaced in tests](./guide/testing.md).

```ts
// api.ts
import { service } from "telmajs";

export type Payment = { amount: number; key: string };

export const pay = service("pay", async (payment: Payment, signal: AbortSignal): Promise<{ receipt: string }> => {
  const response = await fetch("/pay", { method: "POST", body: JSON.stringify(payment), signal });
  if (!response.ok) throw new Error("Payment failed");
  return response.json();
});
```

Then the scenario itself.

```ts
// checkout.ts
import { end, lock, run, scenario, when, type End } from "telmajs";
import { pay, type Payment } from "./api.ts";
import { AddItem, AddPressed, BuyPressed, CancelPressed, ClearCart } from "./messages.ts";
import { App, Cart, total } from "./state.ts";

// The steps, and the data each one holds
type Checkout = {
  idle: {};
  paying: Payment;
  done: End<{ receipt: string }>;
};

export const checkout = scenario<Checkout>("checkout", App, "idle", {
  idle: () => [
    when(AddPressed).do(($) => $.sendOrSkip(AddItem, { id: $.newId(), price: 100 })),
    when(BuyPressed).do(($) => $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  paying: (payment) => [
    lock(Cart),
    run(pay, payment, {
      ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
      fail: ($) => $.to("idle"),
      onRestore: "rerun",
    }),
    when(CancelPressed).do(($) => $.to("idle")),
  ],

  done: end,
});
```

A scenario is in one step at a time. A step is a function that takes its data and returns a list of what to wait for now.

- Whichever calls `$.to()` first decides the next step. Everything else being waited for or in progress is canceled.
- The changes to the state and the move made in one handler are committed together. If something fails partway through, nothing changes.
- `sendOrSkip` applies a command and stays in the same step. `paying` doesn't wait for `AddPressed`, so pressing the button during a payment does nothing.
- `send` sends a command once it is allowed. Here the scenario itself holds `lock(Cart)`, so it is sent right away.
- `onRestore` says what to do if the app is saved during `paying` and restored later. Here `pay` runs again, and `key` lets the server avoid charging twice.

### Views

```tsx
// view.tsx
import { For, Switch, view } from "telmajs/dom";
import { AddPressed, BuyPressed, CancelPressed } from "./messages.ts";
import { checkout } from "./checkout.ts";
import { Cart, total } from "./state.ts";

export const CartView = view(({ ask, emit }) => (
  <main>
    <ul>
      <For each={ask(Cart).items} key={(item) => item.id}>
        {(item) => (
          <li>
            {item().id}: ${item().price}
          </li>
        )}
      </For>
    </ul>
    <button disabled={ask(checkout).step !== "idle"} onClick={() => emit(AddPressed)}>
      Add
    </button>
    <button disabled={ask(total) === 0} onClick={() => emit(BuyPressed)}>
      Buy for ${ask(total)}
    </button>
    <Switch on={ask(checkout)}>
      {{
        idle: null,
        paying: () => <button onClick={() => emit(CancelPressed)}>Cancel payment</button>,
        done: (data) => <p>Purchased ({data().receipt})</p>,
      }}
    </Switch>
  </main>
));
```

A view reads the state with `ask` and tells what the user did with `emit`. Apart from [connected inputs](./guide/inputs.md#connecting-inputs), it never changes the state, and it never decides what comes next. That is the one rule of Telma: **only scenarios may react to a change of state by moving on to the next step.** Sending a message from inside a change notification is an error, so flows never get scattered across views.

### Startup

```tsx
// main.tsx
import { createApp } from "telmajs";
import { mount } from "telmajs/dom";
import { checkout } from "./checkout.ts";
import { App } from "./state.ts";
import { CartView } from "./view.tsx";

const app = createApp({ root: App, scenarios: [checkout] });
mount(app, <CartView />, document.body);
```

Load `main.tsx` from `index.html`, and start the dev server.

```html
<body><script type="module" src="/src/main.tsx"></script></body>
```

Add an item and press "Buy". Since there is no server to answer `/pay` yet, the payment fails and the scenario goes back to `idle`. Open "Devtools" at the bottom right to see each move in the history.

To carry on after a reload, [save the state](./guide/saving.md) in `main.tsx`. It takes a few lines, and nothing in the scenario changes.

## Next steps

- **[Guide](./guide/overview.md)**: explains each part in turn, from state to rendering on the server.
- **[Testing](./guide/testing.md)**: scenarios can be tested without a page.
- **[Devtools](./guide/devtools.md)**: the history, going back in time, and flow diagrams.
