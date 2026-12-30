import { expect, test } from "vitest";
import { SessionExpired } from "../examples/reauth/types.ts";
import { App, Cart, LoginForm, total } from "../examples/reauth/state.ts";
import {
  AddItem,
  CheckoutPressed,
  CodeTyped,
  LoginCancelled,
  LoginSubmitted,
  RefreshPressed,
} from "../examples/reauth/messages.ts";
import { checkout, coupon, login, refresh } from "../examples/reauth/scenario.ts";
import { createApp, formatHistory, isLocked, isLost, maybe, reveal, secret, type Snapshot } from "../src/index.ts";
import { fakeServices } from "./fake-services.ts";

function setup(snapshot?: Snapshot) {
  const { services, ...calls } = fakeServices();
  let id = 0;
  const app = createApp({
    root: App,
    scenarios: [checkout, refresh, coupon],
    services,
    newId: () => `key-${++id}`,
    ...(snapshot && { snapshot }),
  });
  return { app, ...calls };
}

async function setupReauth() {
  const all = setup();
  all.app.trySend(AddItem, { id: "a", price: 100 });
  all.app.emit(CheckoutPressed);
  await all.pay[0]!.fail(new SessionExpired());
  return all;
}

test("if the login expired, returns to the payment with the same key after logging in again", async () => {
  const { app, pay, verify } = await setupReauth();
  expect(app.ask(checkout).step).toBe("reauth");
  expect(app.ask(maybe(login))?.step).toBe("asking");
  expect(app.ask(isLocked(Cart))).toBe(true);

  app.emit(CodeTyped, secret("111"));
  app.emit(LoginSubmitted);
  await verify[0]!.fail(new Error());
  expect(verify[0]!.args).toEqual({ user: "Alice", code: "111" });
  expect(app.ask(LoginForm).error).toBe("The code is incorrect");
  expect(reveal(app.ask(LoginForm).code)).toBe("");

  app.emit(CodeTyped, secret("222"));
  app.emit(LoginSubmitted);
  await verify[1]!.ok();
  expect(app.ask(checkout).step).toBe("paying");
  expect(app.ask(maybe(login))).toBeNull();
  expect(app.ask(maybe(LoginForm))).toBeNull();
  expect(pay.map((c) => c.args)).toEqual([
    { amount: 100, key: "key-1" },
    { amount: 100, key: "key-1" },
  ]);

  await pay[1]!.ok({ receipt: "r-1" });
  expect(app.ask(checkout)).toEqual({ step: "done", data: { receipt: "r-1" } });
  expect(formatHistory(app.history.slice(3))).toMatchInlineSnapshot(`
    "#3 fail pay
       moved: checkout paying -> reauth
       started: checkout/login asking
       changed: app/loginForm
    #4 emit CodeTyped
       sent: ChangeCode
       changed: app/loginForm
    #5 emit LoginSubmitted
       moved: checkout/login asking -> verifying
    #6 fail verify
       sent: RejectCode
       moved: checkout/login verifying -> asking
       changed: app/loginForm
    #7 emit CodeTyped
       sent: ChangeCode
       changed: app/loginForm
    #8 emit LoginSubmitted
       moved: checkout/login asking -> verifying
    #9 ok verify
       moved: checkout/login verifying -> done
       moved: checkout reauth -> paying
       changed: app/loginForm
    #10 ok pay
       sent: ClearCart
       moved: checkout paying -> done
       changed: app/cart"
  `);
});

test("giving up on the login makes the cart editable again", async () => {
  const { app, verify } = await setupReauth();
  app.emit(LoginSubmitted);
  app.emit(LoginCancelled);
  expect(verify[0]!.signal.aborted).toBe(true);
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(isLocked(Cart))).toBe(false);
});

test("state saved while checking the code goes back to entering the code", async () => {
  const before = await setupReauth();
  before.app.emit(CodeTyped, secret("111"));
  before.app.emit(LoginSubmitted);
  const saved = JSON.stringify(before.app.snapshot());
  expect(saved).not.toContain("111");
  expect(JSON.stringify(before.app.history)).not.toContain("111");
  before.app.dispose();

  const { app, pay, verify } = setup(JSON.parse(saved));
  expect(app.ask(checkout).step).toBe("reauth");
  expect(app.ask(maybe(login))?.step).toBe("asking");
  expect(verify).toHaveLength(0);
  expect(isLost(app.ask(LoginForm).code)).toBe(true);

  app.emit(CodeTyped, secret("222"));
  app.emit(LoginSubmitted);
  await verify[0]!.ok();
  expect(pay[0]!.args).toEqual({ amount: 100, key: "key-1" });
});

test("prices that arrive during the payment are applied after it ends", async () => {
  const { app, pay, fetchPrices } = setup();
  app.trySend(AddItem, { id: "a", price: 100 });
  app.emit(RefreshPressed);
  app.emit(CheckoutPressed);
  await fetchPrices[0]!.ok({ a: 150 });
  expect(app.ask(total)).toBe(100);
  expect(app.ask(refresh).step).toBe("fetching");

  await pay[0]!.fail(new Error("Insufficient funds"));
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(refresh).step).toBe("idle");
  expect(app.ask(total)).toBe(150);
});

test("can go back to a point during the login and resume", async () => {
  const { app, pay, verify } = await setupReauth();
  app.emit(CodeTyped, secret("111"));
  const past = app.history.at(-1)!.seq;
  app.emit(LoginSubmitted);
  await verify[0]!.ok();
  await pay[1]!.ok({ receipt: "r-1" });

  app.travel(past);
  expect(reveal(app.ask(LoginForm).code)).toBe("111"); // Without a reload, the contents come back too
  app.resumeHere();
  expect(app.ask(maybe(login))?.step).toBe("asking");
  app.emit(LoginCancelled);
  expect(app.ask(checkout).step).toBe("idle");
  expect(app.ask(total)).toBe(100);
});
