import { expect, test, vi } from "vitest";
import {
  call,
  command,
  createApp,
  end,
  event,
  store,
  own,
  run,
  scenario,
  secret,
  isLost,
  when,
  type End,
  type Store,
  type Position,
  type RootScenario,
  type Secret,
  type Snapshot,
} from "../src/index.ts";
import { reload } from "./helpers.ts";

type Item = { id: string; price: number };
const Go = event("Go");

/** Creates an app with the single store cart. */
function open(
  cart: Store<any>,
  scenarios: (root: Store<any>) => readonly RootScenario[] = () => [],
  snapshot?: Snapshot,
  children: Store<any>[] = [],
) {
  const root = store("app", { children: [cart, ...children] });
  return createApp({ root, scenarios: scenarios(root), ...(snapshot && { snapshot }) });
}
const saved = (app: { snapshot(): Snapshot }): Snapshot => reload(app.snapshot());

// ---- Filling in automatically ----

test("fills in added fields, stores and scenarios, and drops stores and scenarios that are gone", () => {
  const task = vi.fn(() => new Promise<void>(() => {}));
  const idle = (name: string) => (root: Store<any>) => [scenario<{ a: {} }>(name, root, "a", { a: () => [] })];
  const old = saved(open(store("cart", { state: { items: [1] } }), idle("old"), undefined, [store("gone")]));

  const cart = store("cart", { state: { items: [] as number[], coupon: null } });
  const added = store("added", { state: { n: 1 } });
  const fetching = (root: Store<any>) => [
    scenario<{ load: {}; failed: {} }>("new", root, "load", {
      load: () => [
        run(task, undefined, {
          ok: ($) => $.to("failed"),
          fail: ($) => $.to("failed"),
          onRestore: ($) => $.to("failed"),
        }),
      ],
      failed: () => [],
    }),
  ];
  const app = open(cart, fetching, old, [added]);
  expect(app.snapshot()).toEqual({
    stores: { app: {}, "app/cart": { items: [1], coupon: null }, "app/added": { n: 1 } },
    scenarios: { new: { step: "load", data: {} } },
  });
  // A scenario that starts anew isn't treated as restored.
  expect(task).toHaveBeenCalledOnce();
  expect(app.history[0]!.moves).toEqual([{ scenario: "new", from: null, to: "load" }]);
});

test("a field that lost its value does not go back to the initial value", () => {
  const cart = store("cart", { state: { note: "initial", tag: "initial" } as { note?: string; tag?: string } });
  const Clear = command("Clear", cart, (s) => {
    s.note = undefined;
    delete s.tag;
  });
  const app = open(cart);
  app.trySend(Clear);
  const again = open(cart, undefined, saved(app));
  expect(again.ask(cart)).toEqual({});
  expect(saved(again)).toEqual(saved(app));
});

test("adds no notes to saved data when there is nothing to write", () => {
  expect(Object.keys(open(store("cart", { state: { n: 0 } })).snapshot())).toEqual(["stores", "scenarios"]);
});

test("fields with free names are kept even if they are not in the definition", () => {
  const prices = store("cart", { state: { apple: 1 } as Record<string, number> });
  const Put = command("Put", prices, (s) => {
    s["pear"] = 2;
  });
  const app = open(prices);
  app.trySend(Put);
  expect(open(prices, undefined, saved(app)).ask(prices)).toEqual({ apple: 1, pear: 2 });
});

// ---- Converting stores ----

type CartV1 = { items: string[] };
type CartV2 = { items: Item[] };
const toItems = (old: CartV1): CartV2 => ({ items: old.items.map((id) => ({ id, price: 0 })) });
const addTax = (old: CartV2) => ({ items: old.items.map((i) => ({ ...i, price: i.price + 1 })) });
const cartV1 = store("cart", { state: { items: ["a"] } });
const cartV2 = store("cart", { state: { items: [] as Item[] }, migrate: [toItems] });
const cartV3 = store("cart", {
  state: { items: [] as Item[], coupon: "none" },
  migrate: [toItems, (old: CartV2) => ({ ...addTax(old), coupon: "migrated" })],
});

test("applies in order only the conversions after the saved version", () => {
  const v1 = saved(open(cartV1));
  const v2 = saved(open(cartV2, undefined, v1));
  expect(v2.stores["app/cart"]).toEqual({ items: [{ id: "a", price: 0 }] });
  const expected = { items: [{ id: "a", price: 1 }], coupon: "migrated" };
  for (const old of [v1, v2]) {
    const v3 = saved(open(cartV3, undefined, old));
    expect(v3.stores["app/cart"]).toEqual(expected);
    // Loading it again doesn't repeat the conversions.
    expect(saved(open(cartV3, undefined, v3))).toEqual(v3);
  }
});

test("the version is known even when saving a snapshot from the history", () => {
  const app = open(cartV3);
  expect(app.history[0]!.snapshot.meta).toEqual({ stores: { "app/cart": 2 } });
});

test("when it cannot be loaded, says what the problem is", () => {
  const v3 = saved(open(cartV3));
  expect(() => open(cartV2, undefined, v3)).toThrow(
    'store "app/cart": it was saved in version 2, which is newer than the current definition (version 1)',
  );
  const broken = store("cart", { state: { n: 0 }, migrate: [(old) => ({ n: old.missing.length as number })] });
  expect(() => open(broken, undefined, saved(open(cartV1)))).toThrow(
    'Could not convert store "app/cart" from version 0 to 1',
  );
  expect(() => open(cartV1, undefined, {} as Snapshot)).toThrow("stores");
});

// ---- Converting scenarios ----

type CheckoutV1 = {
  idle: {};
  confirming: { amount: number };
  paying: { amount: number };
};
type Checkout = {
  idle: {};
  paying: { amount: number; key: string };
};
const checkoutV1 = (step: "confirming" | "paying") => (root: Store<any>) => [
  scenario<CheckoutV1>("checkout", root, "idle", {
    idle: () => [when(Go).do(($) => $.to(step, { amount: 5 }))],
    confirming: () => [],
    paying: () => [],
  }),
];

test("converts removed steps and changed data, then goes on to what to do on restore", () => {
  const pay = vi.fn((_: Checkout["paying"]) => new Promise<void>(() => {}));
  const checkout = (root: Store<any>) => [
    scenario<Checkout>(
      "checkout",
      root,
      "idle",
      {
        idle: () => [],
        paying: (payment) => [
          run(pay, payment, { ok: ($) => $.to("idle"), fail: ($) => $.to("idle"), onRestore: "rerun" }),
        ],
      },
      {
        migrate: [
          (old: Position<CheckoutV1>) => {
            switch (old.step) {
              case "confirming":
                return { step: "idle", data: {} };
              case "paying":
                return { step: "paying", data: { ...old.data, key: "k" } };
              default:
                return old;
            }
          },
        ],
      },
    ),
  ];
  const load = (step: "confirming" | "paying") => {
    const app = open(cartV1, checkoutV1(step));
    app.emit(Go);
    return open(cartV1, checkout, saved(app));
  };
  expect(load("confirming").snapshot().scenarios).toEqual({ checkout: { step: "idle", data: {} } });
  expect(pay).not.toHaveBeenCalled();
  const app = load("paying");
  expect(pay.mock.calls[0]![0]).toEqual({ amount: 5, key: "k" });
  expect(app.snapshot().meta).toEqual({ scenarios: { checkout: 1 } });
});

test("if a step is missing because a conversion was forgotten, says where to write it", () => {
  const app = open(cartV1, checkoutV1("confirming"));
  app.emit(Go);
  const now = (root: Store<any>) => [scenario<{ idle: {} }>("checkout", root, "idle", { idle: () => [] })];
  expect(() => open(cartV1, now, saved(app))).toThrow(/has no step "confirming".*migrate/);
});

test("stores placed in a step and called scenarios carry over a migration", () => {
  const form = store("form", { state: { text: "" } });
  const Type = command("Type", form, (s, text: string) => {
    s.text = text;
  });
  type Child = { asking: {}; waiting: {}; done: End };
  const child = (root: Store<any>, migrate = false) =>
    scenario<Child>(
      "child",
      root,
      "asking",
      { asking: () => [when(Go).do(($) => $.to("waiting"))], waiting: () => [], done: end },
      migrate
        ? { migrate: [(old: Position<Child>) => (old.step === "waiting" ? { step: "done", data: {} } : old)] }
        : {},
    );
  const parent =
    <const K extends string>(name: K, childMigrates = false) =>
    (root: Store<any>) => [
      scenario<Record<string, {}>>(
        "parent",
        root,
        name,
        {
          [name]: () => [
            own(form, { text: "start" }),
            call(child(root, childMigrates), { done: ($) => $.to("after") }),
          ],
          after: () => [],
        },
        name === "asking2" ? { migrate: [(old: Position<any>) => ({ ...old, step: "asking2" })] } : {},
      ),
    ];
  const app = open(cartV1, parent("asking1"));
  app.trySend(Type, "typing");
  const old = saved(app);
  const renamed = open(cartV1, parent("asking2"), old);
  expect(renamed.ask(form)).toEqual({ text: "typing" });
  expect(renamed.snapshot().scenarios["parent/child"]).toEqual({ step: "asking", data: {} });

  // A called scenario that a migration put at an exit advances its caller.
  app.emit(Go);
  const exited = open(cartV1, parent("asking2", true), saved(app));
  expect(exited.snapshot().scenarios).toEqual({ parent: { step: "after", data: {} } });
  expect(Object.keys(exited.snapshot().stores)).toEqual(["app", "app/cart"]);
});

test("a scenario that starts anew does not take over the state of a store left by another one", () => {
  const form = store("form", { state: { text: "" } });
  const Type = command("Type", form, (s) => {
    s.text = "typing";
  });
  const editing = (name: string) => (root: Store<any>) => [
    scenario<{ a: {} }>(name, root, "a", { a: () => [own(form)] }),
  ];
  const app = open(cartV1, editing("old"));
  app.trySend(Type);
  expect(open(cartV1, editing("old"), saved(app)).ask(form)).toEqual({ text: "typing" });
  expect(open(cartV1, editing("new"), saved(app)).ask(form)).toEqual({ text: "" });
});

test("secret values are still treated as lost after a conversion", () => {
  const before = store("cart", { state: { code: secret("1234") } });
  const text = JSON.stringify(open(before).snapshot());
  expect(text).not.toContain("1234");
  const after = store("cart", {
    state: { pin: secret("") },
    migrate: [(old: { code: Secret<string> }) => ({ pin: old.code })],
  });
  expect(isLost(open(after, undefined, JSON.parse(text)).ask(after).pin)).toBe(true);
});

// Type checks. Not run; verified by pnpm typecheck.
export function types(root: Store<any>) {
  store("m", {
    state: { items: [] as Item[], coupon: null as string | null },
    // @ts-expect-error coupon is missing
    migrate: [toItems],
  });
  store("m", {
    state: { items: [] as Item[] },
    // @ts-expect-error One step's return value doesn't fit the next step's argument
    migrate: [(old: CartV1) => old, (old: CartV2) => old],
  });
  // It can also be written with an explicit state type.
  store<CartV2>("m", { state: { items: [] }, migrate: [toItems, addTax] });
  // @ts-expect-error The last return value doesn't match the state type
  store<CartV2>("m", { state: { items: [] }, migrate: [(old: CartV1) => old] });

  const steps = { idle: () => [], paying: () => [] };
  scenario<Checkout>("s", root, "idle", steps, {
    // @ts-expect-error confirming was forgotten
    migrate: [(old: Position<CheckoutV1>) => (old.step === "paying" ? { step: "idle", data: {} } : old)],
  });
  scenario<Checkout>("s", root, "idle", steps, {
    // @ts-expect-error key was forgotten
    migrate: [(_old: Position<CheckoutV1>) => ({ step: "paying", data: { amount: 1 } })],
  });
}
