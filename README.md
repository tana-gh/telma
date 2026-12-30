<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tana-gh/telma/main/assets/logo/telma-horizontal-dark.svg">
    <img src="https://raw.githubusercontent.com/tana-gh/telma/main/assets/logo/telma-horizontal-light.svg" alt="Telma" width="289" height="80">
  </picture>
</h1>

A web UI library where each flow of your app reads from start to finish, and can be saved, restored and tested.

> [!NOTE]
> Telma is still experimental. Its API may change without notice.

## Features

- **A flow is written in one place**: "Pay; if the login has expired, log in again; then return to the payment" is written as a single scenario.
- **It can pick up from the middle**: The state and the scenarios' positions are all data that can be saved, so you can restore them after a reload and travel through time.
- **No virtual DOM**: JSX is split at compile time into static HTML and dynamic parts, and only the parts that changed are updated.
- **Forgetting is a type error**: Leave out an exit, a failure or a refused command, and TypeScript tells you before your users do.
- **Pages have their own scenarios**: With the router, you write the URLs as a tree, and say which view and which scenarios belong to each page. Views can be loaded when they are first needed.
- **Pages can start as HTML from the server, or from files made when building**: The browser takes over the elements as they are, and scenarios carry on from where the server stopped.
- **Devtools are included**: See the history of your app, return to any point in it, and view each scenario as a flow diagram.

## How it works

Instead of components, you write four kinds of units.

| Unit | Role | Written with |
|---|---|---|
| State | Owns values. Can be split into parents and children | `store`, `query` |
| Messages | Changes to the state (commands) and things that happened (events) | `command`, `event` |
| Scenarios | Wait for events and async tasks, and move on to the next step | `scenario` |
| Views | Show the state, and use events to tell what the user did | `view` |

There is one rule: **only scenarios may react to a change of state by moving on to the next step.** Views only read state and tell what happened, so flows never get scattered across them.

This scenario pays for what is in a cart. Each step lists what it is waiting for, and what comes next.

```ts
const checkout = scenario<Checkout>("checkout", App, "idle", {
  idle: () => [
    when(BuyPressed).do(($) => $.to("paying", { amount: $.ask(total), key: $.newId() })),
  ],

  paying: (payment) => [
    lock(Cart), // Nothing else can change the cart during this step
    run(pay, payment, {
      ok: ($, { receipt }) => $.send(ClearCart).to("done", { receipt }),
      fail: ($) => $.to("idle"),
      onRestore: "rerun", // After a reload, continue by paying with the same key
    }),
    when(CancelPressed).do(($) => $.to("idle")), // Also aborts the request
  ],

  done: end,
});
```

A view shows the state and the step the scenario is in.

```tsx
const CheckoutView = view(({ ask, emit }) => (
  <Switch on={ask(checkout)}>
    {{
      idle: () => <button onClick={() => emit(BuyPressed)}>Buy for ${ask(total)}</button>,
      paying: () => <button onClick={() => emit(CancelPressed)}>Cancel payment</button>,
      done: (data) => <p>Purchased ({data().receipt})</p>,
    }}
  </Switch>
));
```

**The [Quick Start](https://tana-gh.github.io/telma/quick-start) builds the whole app, and the [guide](https://tana-gh.github.io/telma/guide/overview) explains everything Telma can do.**

## Trying the examples

You need Node.js 22.18 or later and pnpm.

```sh
pnpm install
pnpm dev
```

| Command | Example |
|---|---|
| `pnpm dev` | A small shop, where you add items to a cart and pay |
| `pnpm dev:reauth` | A payment during which the login expires |
| `pnpm dev:articles` | An app for managing articles, with a list and an editor |
| `pnpm dev:board` | A task board for several people, with cards you can move around |
| `pnpm dev:ssr` | The articles example, with HTML made on the server. `pnpm start:ssr` runs its production build |

Except in `dev:ssr`, reloading partway through picks up where you left off. Open "Devtools" at the bottom right to see the history and the flow diagrams, and to go back to earlier screens.

## Using it in your app

Copy the starter, a small memo app with configuration and tests, and install Telma.

```sh
npx degit tana-gh/telma/examples/starter my-app
cd my-app
npm install telmajs
npm run dev
```

To add Telma to an existing app, see [Adding it to an existing app](https://tana-gh.github.io/telma/quick-start#adding-it-to-an-existing-app).

## Working on Telma

The tests and the benchmark also need Google Chrome.

| Command | What it does |
|---|---|
| `pnpm check` | Runs everything below up to `check:package`. Run it before committing |
| `pnpm format:check` | Checks the formatting. `pnpm format` fixes it |
| `pnpm lint` | Looks for likely mistakes. Uses of something deprecated are only warnings; add `--deny-warnings` to fail on them too |
| `pnpm typecheck` | Checks the types |
| `pnpm test` | Runs all tests (Node.js and Chrome) |
| `pnpm test:browsers` | Runs the tests of views in Firefox and WebKit too. Install them first with `pnpm exec playwright install --with-deps firefox webkit`. Not part of `pnpm check` |
| `pnpm check:package` | Installs the built package into other apps, such as one made from the code in the Quick Start, and checks that they work (uses the network) |
| `pnpm bench [commit]` | Measures performance. With a commit, also measures that version and points out differences of more than about 25%. The commit must be one that has `telmajs/router` |
| `pnpm flow <path>` | Prints the flow diagrams and the list of effects |
| `pnpm shapes <directory>` | Checks for changes in the shapes of saved data |
| `pnpm docs:dev` | Serves the documentation site. Run `pnpm --dir docs install` first |
| `pnpm docs:build` | Builds the documentation site. `pnpm docs:preview` serves the result |
| `pnpm docs:diagrams` | Draws the diagrams in the documentation again. Run it after changing one |
| `pnpm docs:check` | Builds the documentation site, and checks its links and its behavior in Chrome |

The documentation site shows the code of `examples/` and the comments in `src/`, so also run `pnpm docs:check` after changing either.

GitHub Actions runs all of these checks for each pull request and each push to `main`. If they pass on `main`, it also publishes the site. See `.github/workflows/check.yml`.

## License

[MIT](https://github.com/tana-gh/telma/blob/main/LICENSE)
