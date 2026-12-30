---
description: Stores own the state, queries compute values from it, commands change it, and events tell what happened.
---

# State and messages

The state belongs to stores, commands change it, and events tell what happened.

```ts
export type Item = { id: string; price: number };

export const Cart = store("cart", { state: { items: [] as Item[] } });
export const App = store("app", { children: [Cart] });

export const total = query(Cart, (s) => s.items.reduce((sum, i) => sum + i.price, 0));

export const AddItem = command("AddItem", Cart, (s, item: Item) => {
  s.items.push(item);
});
export const AddPressed = event("AddPressed");
```

A store owns a part of the state. Stores can have children, and the one at the top, which holds them all, is passed to `createApp` as `root`.

## Computing values with queries

The second argument of a `query` function, `ask`, reads other stores and queries. To read several stores, pass a parent of all of them as the first argument.

```ts
export const Points = store("points", { state: { balance: 0 } });
export const Shop = store("shop", { children: [Cart, Points] });

export const payable = query(Shop, (_, ask) => Math.max(0, ask(total) - ask(Points).balance));
```

A query can read only the store in its first argument and that store's descendants. Reading the neighboring `Points` inside `query(Cart, ...)` is an error at runtime. The [current page of a router](./routing.md) is an exception: any query can read it.

## What state can hold

State can hold only values that can be saved as JSON, and [`secret`](./saving.md#secret-values). Putting in a `Date` or a function is an error. Keep a time as a number, for example.

The state itself is always an object (or an array), so put a value that may be missing in a field, as in `{ user: null as User | null }`. Leave `state` out for a store that only groups its children, like `Shop` above.

## Choosing the shape of the state

Choose between nested values, child stores and arrays as follows.

| Form | When to use it |
|---|---|
| An object inside `state` | The values always go together. Start with this when in doubt |
| A child store (`children`) | It needs its own lock, or its own permission for input. The parent's `ask` doesn't include it, so read it directly, as in `ask(Address)` |
| A store placed with `own` | It is needed only during certain steps |
| An array inside `state` | There are many pieces of data of the same shape. If each item has a flow of its own, run scenarios with `callEach` |

A store marks out an area of responsibility; it isn't something to create for every piece of data. Use [`storeEach`](./combining.md#keeping-a-store-for-each-item) only when each item needs its own draft or lock.

## Changing state with commands

Inside a command you can modify the state directly. (It uses Immer internally, so the original state doesn't change.) A command can change only the store it is defined for.

Commands are sent by scenarios. Views can't send them.

## Events that carry a value

Define the event with the type of its value, and receive the value in the second argument of the handler.

```ts
const TextTyped = event<string>("TextTyped");

emit(TextTyped, "text"); // In a view
when(TextTyped).do(($, text) => /* ... */), // In a step
```
