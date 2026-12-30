---
description: Save the state and the position of every scenario, restore them, and go back in time.
---

# Saving, restoring and time travel

The state and the position of every scenario are plain data. You can save them at any time and continue from there later, even in the middle of a flow. Telma doesn't save anything by itself: when and where to save is up to your app, and takes a few lines.

## Saving and restoring

```ts
// Restore, if something was saved
const saved = sessionStorage.getItem("app");
const app = createApp({
  root: App,
  scenarios: [checkout],
  ...(saved && { snapshot: JSON.parse(saved) }),
});

// Save after every change
app.onCommit(() => sessionStorage.setItem("app", JSON.stringify(app.snapshot())));
```

With `sessionStorage`, this survives a reload. Use `localStorage` to keep it after the tab is closed.

- A task that was running when the app was saved follows its [`onRestore`](./scenarios.md#running-a-task).
- Data saved by an older version of your app may no longer fit, and then `createApp` throws an error. See [Migrating saved data](./migration.md).

## History and time travel

```ts
app.travel(3); // Shows history entry #3. Work in progress continues
app.returnToLive(); // Goes back to showing the present
app.resumeHere(); // Resumes from the past being shown
```

By default, the history (`app.history`) is kept **only in development and tests**. Beyond 1,000 entries, the oldest are dropped. Production builds don't keep it, so `travel` can't be used there either.

- If you use it for a feature such as undo, set a limit in `createApp`, as in `historyLimit: 100`. That many entries are then kept in production too.
- If you use `history` or `travel` without setting it, a warning appears in the console on the dev server.
- Saving, restoring and `syncUrl` don't use the history, so they aren't affected.

If you just want to look at the history during development, you don't need any code. Use the [devtools](./devtools.md).

## Secret values

Wrap passwords and the like in `secret()`. Their contents never appear in saved data or in the history when it is turned into text.

```ts
const LoginForm = store("loginForm", { state: { password: secret("") } });

const verify = ({ password }: { password: Secret<string> }, signal: AbortSignal) =>
  send(reveal(password), signal); // Reveal it only right before the request
```

- Restoring loses the contents, and the input becomes empty. `isLost` tells you whether they were lost.
- For a `run` whose arguments contain a secret value, you can't choose `"rerun"` for `onRestore`.
- The contents remain in the history in memory.
- Tokens and the like that you receive from a request aren't wrapped automatically. Wrap them inside the function you pass to `run` before returning them.
