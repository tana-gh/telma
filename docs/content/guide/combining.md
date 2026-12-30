---
description: Call one scenario from another, run one for each item of a list, and keep a store for each item.
---

# Combining scenarios

A scenario can use other scenarios, so that a long flow is made of short ones. Call one to wait for its outcome, or run one for each item of a list.

## Calling another scenario

Write `Start` on the entry and `End` on the exits, and the types determine what is passed in and out. Forgetting to pass a value or to handle an exit is a type error.

```ts
type Login = {
  asking: Start<{ user: string }>;
  verifying: { user: string; password: Secret<string> };
  done: End;
  cancelled: End;
};

call(login, { user }, {
  done: ($) => $.to("paying", payment),
  cancelled: ($) => $.to("idle"),
});
```

## Running any number of things in parallel

When you can't tell in advance how many things will run at once, as with uploads or saves, use `callEach` to run one scenario per item of a list.

```ts
type Saving = { sending: Start<{ op: Op }>; failed: { op: Op }; done: End };

ready: () => [
  callEach(saving, ops, { key: (op) => op.id, input: (op) => ({ op }) }),
],
```

`ops` is a `query` that takes a list out of a store. A scenario starts when its item is added and is canceled when the item is removed. The state determines what is running, so you never forget to stop anything, and restoring and time travel just work.

- **Use a command to record that one has finished.** For example, `$.send(Confirm, op).to("done")` removes the item from the list. If the item isn't removed, the scenario stays at its exit.
- **Items are told apart by `key`.** If the contents change but the `key` doesn't, the scenario isn't restarted. Duplicate keys are an error.
- **Read a position with `ask(maybe(saving, op.id))`.** It is `null` if that scenario isn't running.
- **Events reach all of them.** To act on just one, put an `id` in the event's value and check it in the handler.
- **`own` can place only stores defined with `storeEach`.** Placing an ordinary store is an error at runtime. It also appears under "Things to check" in [`telma flow`](./flow.md).

## Keeping a store for each item

If each item needs its own draft, with its own lock and its own say on whether input is accepted, define a store with `storeEach` and choose one with `at`.

```ts
export const Draft = storeEach("draft", { state: { text: "" } });
export const ClearDraft = command("ClearDraft", Draft, (s) => { s.text = ""; });

const row = scenario<Row>("row", App, "editing", {
  editing: ({ id, text }) => [
    own(at(Draft, id), { text }),
    editable(at(Draft, id)),
    when(ClearPressed).do(($, target) =>
      target === id ? $.sendOrSkip(at(ClearDraft, id)) : $.stay()),
  ],
});
```

```tsx
<input value={bind(at(Draft, id), "text")} />
```

- **`at(Draft, id)` works just like an ordinary store.** Pass it to `ask`, `maybe`, `lock`, `isEditable` and so on. Forgetting `at` is a type error.
- **As with any `own`, it is placed as a child of the scenario's owner.** It goes away when the item is removed or when the step containing `own` is left. It can't be written in `children`.
- **Messages to an item that isn't there are dropped.** They are recorded in the history, but a wrong key isn't an error. Only a definition that no step has placed anything from is.
- **If there are two or more keys, list their names.** Define it as `storeEach("reply", { keys: ["commentId", "replyId"], state })` and pass the keys in the same order, as in `at(Reply, commentId, replyId)`. The wrong number of keys is a type error, but the wrong order isn't detected.
- **Listing keys doesn't make them parent and child.** A `lock` on a comment doesn't extend to its replies.
- If you only edit the values of rows in place, you don't need `storeEach`. Keep the array and connect it with `bind(Rows, "items", id, "text")`.
