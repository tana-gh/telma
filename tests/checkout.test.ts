import { expect, test } from "vitest";
import { App, Cart, total } from "../examples/checkout/state.ts";
import { AddItem, CancelPressed, CheckoutPressed } from "../examples/checkout/messages.ts";
import { pay } from "../examples/checkout/api.ts";
import { checkout } from "../examples/checkout/scenario.ts";
import { createApp, formatHistory, isLocked, replace, type Snapshot } from "../src/index.ts";
import { fakePay } from "./fake-pay.ts";

function setup(snapshot?: Snapshot) {
  const { pay: fake, calls } = fakePay();
  let id = 0;
  const app = createApp({
    root: App,
    scenarios: [checkout],
    services: [replace(pay, fake)],
    newId: () => `key-${++id}`,
    ...(snapshot && { snapshot }),
  });
  return { app, calls };
}

function setupPaying() {
  const all = setup();
  all.app.trySend(AddItem, { id: "a", price: 100 });
  all.app.trySend(AddItem, { id: "b", price: 200 });
  all.app.emit(CheckoutPressed);
  return all;
}

test("completes normally", async () => {
  const { app, calls } = setupPaying();
  expect(app.ask(checkout)).toEqual({ step: "paying", data: { amount: 300, key: "key-1" } });
  expect(calls.map((c) => c.payment)).toEqual([{ amount: 300, key: "key-1" }]);

  app.trySend(AddItem, { id: "c", price: 1 });
  expect(app.ask(total)).toBe(300);

  await calls[0]!.ok("r-1");
  expect(app.ask(checkout)).toEqual({ step: "done", data: { receipt: "r-1" } });
  expect(app.ask(Cart)).toEqual({ items: [] });

  expect(formatHistory(app.history)).toBe(
    [
      "#0 start app",
      "#1 send AddItem",
      "   changed: app/cart",
      "#2 send AddItem",
      "   changed: app/cart",
      "#3 emit CheckoutPressed",
      "   moved: checkout idle -> paying",
      "#4 send AddItem",
      "   refused: locked by checkout",
      "#5 ok pay",
      "   sent: ClearCart",
      "   moved: checkout paying -> done",
      "   changed: app/cart",
    ].join("\n"),
  );
});

test("canceling aborts the payment, and a result that arrives late is ignored", async () => {
  const { app, calls } = setupPaying();
  app.emit(CancelPressed);
  expect(calls[0]!.signal.aborted).toBe(true);
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(isLocked(Cart))).toBe(false);

  await calls[0]!.ok("late");
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(total)).toBe(300);
});

test("after a failed payment the cart can be edited again", async () => {
  const { app, calls } = setupPaying();
  await calls[0]!.fail(new Error("Insufficient funds"));
  expect(app.ask(checkout).step).toBe("idle");
  app.trySend(AddItem, { id: "c", price: 1 });
  expect(app.ask(total)).toBe(301);
});

test("state saved during the payment is restored with the same key", async () => {
  const before = setupPaying();
  const saved = JSON.stringify(before.app.snapshot());
  before.app.dispose();

  const { app, calls } = setup(JSON.parse(saved));
  expect(app.ask(checkout).step).toBe("paying");
  expect(app.ask(isLocked(Cart))).toBe(true);
  expect(calls.map((c) => c.payment)).toEqual([{ amount: 300, key: "key-1" }]);

  await calls[0]!.ok("r-1");
  expect(app.ask(checkout)).toEqual({ step: "done", data: { receipt: "r-1" } });
});

test("can go back to the past and resume from there", async () => {
  const { app, calls } = setupPaying();
  await calls[0]!.ok("r-1");

  expect(app.ask(isLocked(Cart))).toBe(false);
  app.travel(3);
  expect(app.ask(isLocked(Cart))).toBe(true);
  expect(app.ask(checkout).step).toBe("paying");
  expect(app.ask(total)).toBe(300);
  expect(calls).toHaveLength(1); // Just viewing doesn't make a payment
  expect(() => app.emit(CancelPressed)).toThrow("viewing the past");

  app.resumeHere();
  expect(calls).toHaveLength(2);
  expect(calls[1]!.payment.key).toBe("key-1");
  app.emit(CancelPressed);
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(total)).toBe(300);
});
