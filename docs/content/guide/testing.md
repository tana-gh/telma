---
description: Test scenarios without a page, and views in a real browser.
---

# Testing

Scenarios are where an app's logic is, and they can be tested without a page. Create an app, emit events as a view would, and check the scenario's position and the state.

```ts
import { createApp, replace } from "telmajs";
import { expect, test, vi } from "vitest";
import { pay } from "./api.ts";
import { checkout } from "./checkout.ts";
import { AddPressed, BuyPressed, CancelPressed } from "./messages.ts";
import { App, Cart } from "./state.ts";

test("buying empties the cart", async () => {
  const app = createApp({
    root: App,
    scenarios: [checkout],
    services: [replace(pay, async () => ({ receipt: "r-1" }))],
  });
  app.emit(AddPressed);
  app.emit(BuyPressed);
  expect(app.ask(checkout).step).toBe("paying");

  await vi.waitFor(() => expect(app.ask(checkout)).toMatchObject({ step: "done", data: { receipt: "r-1" } }));
  expect(app.ask(Cart).items).toEqual([]);
});

test("a payment restored partway through can still be canceled", () => {
  const services = [replace(pay, () => new Promise(() => {}))]; // Never finishes
  const before = createApp({ root: App, scenarios: [checkout], services });
  before.emit(AddPressed);
  before.emit(BuyPressed);

  const app = createApp({ root: App, scenarios: [checkout], services, snapshot: before.snapshot() });
  expect(app.ask(checkout).step).toBe("paying");
  app.emit(CancelPressed);
  expect(app.ask(checkout).step).toBe("idle");
});
```

## Controlling the surroundings

- **To decide what a request answers, and when**, wrap it in a [service](./scenarios.md#services), and pass `replace` to `createApp` as above.
- **To set up state directly**, send commands with `app.trySend(AddItem, item)`. For inputs connected with `bind`, use `app.input(bind(Draft, "text"), "text")`.
- **To fix IDs and times**, pass `newId` and `now` to `createApp`.
- **To check what happened on the way**, look at `app.history`.

## Testing views

Views need a real browser. Add `telma()` to the Vitest config, use Vitest's browser mode, and `mount` the view as the app does. See [the test of the payment example](https://github.com/tana-gh/telma/blob/main/tests/checkout.browser.test.tsx).
