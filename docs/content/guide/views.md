---
description: Views show the state and tell what the user did. Reading state, branching, repeating and setting classes.
---

# Views

A view is a function that returns JSX. It runs only once, when the view is created. After that, only the parts in `{}` whose values changed are [updated](#what-is-updated).

```tsx
const CartView = view(({ ask, emit }) => (
  <section>
    <ul>
      <For each={ask(Cart).items} key={(item) => item.id}>
        {(item) => <li>${item().price}</li>}
      </For>
    </ul>
    <button onClick={() => emit(BuyPressed)}>Buy for ${ask(total)}</button>
  </section>
));

mount(app, <CartView />, document.body);
```

`ask` reads the state, and `emit` tells what the user did. A view never changes the state itself, except through [connected inputs](./inputs.md#connecting-inputs), and never decides what comes next. Leave that to scenarios.

## Rules

- **Read state with `ask`**: Inside `{}` in JSX it follows changes, and inside an event handler it returns the value at that time. Reading outside `{}`, while the view is being built, is an error. The same goes for functions like `item()` that `For` and others pass in.
- **Pass `() => value` to other views**: Pass it as in `<Price value={() => ask(total)} />`, and read it on the receiving side with `{value()}`.
- **Use the dedicated elements to branch and repeat**: These are `Show`, `Switch` and `For`. You can't write `{condition ? <a /> : <b />}`.
- **Read dynamic values with a function call**: An expression that contains no call is set once and never updated.
- **Attribute names are the same as in HTML**: Write `class`, not `className`. For events, capitalize only the first letter after `on`, as in `onClick` and `onKeydown`.
- **Read things that may not exist with `maybe`**: A store placed with `own` or a scenario run with `call` gives `null` when it doesn't exist.

## Naming what a view reads

To give a name to something you read, make it a function, and call it inside `{}` or an event handler. A plain `const id = ask(selected)` would read while the view is being built, which is an error.

```tsx
const ItemView = view<{ item: () => Item }>(({ ask, emit }, { item }) => {
  const isSelected = () => ask(selected) === item().id;
  return (
    <li class={{ selected: isSelected() }}>
      <button aria-pressed={isSelected()} onClick={() => emit(ItemPressed, item().id)}>
        {item().name}
      </button>
    </li>
  );
});
```

Whether to use such a function or a [query](./state.md#computing-values-with-queries) depends on what the value is made from.

| The value | Write |
|---|---|
| Uses the props of the view, as `isSelected` does | A function in the view |
| Is only a short name, or text that only this view shows | A function in the view |
| Is computed from the state alone | A query |

A query can be tested without a view and shared between views, and it is computed once however many places read it. It can also read which step a scenario is in. Wrap the scenario in `maybe` if it isn't always running.

```ts
/** The card being moved. null if none is. */
export const lifted = query(App, (_, ask) => {
  const position = ask(maybe(moving));
  return position?.step === "lifted" ? position.data : null;
});
```

## What is updated

The function of a view never runs again. Each `{}` is followed separately, whether it is text, an attribute or a list.

```tsx
const SummaryView = view(({ ask }) => (
  <p class={["summary", { empty: ask(Cart).items.length === 0 }]}>
    {ask(Cart).items.length} items, ${ask(total)}
  </p>
));
```

1. When a store changes, every `{}` that reads it, directly or through a query, is computed again, even if the field it uses didn't change.
2. Where the result is the same as before, the page isn't touched. Where it differs, only that text or attribute is changed.

Changing the price of an item here computes all three again, and rewrites nothing but the text of the total. In a `For`, the items that didn't change aren't computed again either.

Computing again is usually so quick that you needn't think about it. If something takes long to compute, put it in a [query](./state.md#computing-values-with-queries), which is computed only once for each change, however many places read it.

## Switching what is shown

In `Switch`, write what to show for every step of a scenario. Write `null` for steps that show nothing, and the name of another step for those that look the same as it. Elements are reused when moving between steps with the same display, so a field being typed in isn't recreated.

```tsx
<Switch on={ask(editing)}>
  {{
    browsing: () => <ListView />,
    editing: (data) => <EditView data={data} />,
    confirming: "editing",
    saving: "editing",
  }}
</Switch>
```

`Switch` also takes a string, such as a query that tells which page is shown. If its type lists the possible values, as `"list" | "edit"` does, forgetting one is a type error. If it is any `string`, values you didn't write show nothing.

```tsx
<Switch on={ask(page)}>
  {{
    list: () => <ListView />,
    edit: () => <EditView />,
  }}
</Switch>
```

`Show` reuses its elements even if the value of `when` changes. To recreate them when it refers to something else, add a `key`.

```tsx
<Show when={ask(selected)} key={(article) => article.id}>
  {(article) => <h1>{article().title}</h1>}
</Show>
```

## Repeating

`For` shows one element for each item of a list. `key` tells the items apart, so that elements are moved instead of recreated when the order changes.

```tsx
<For each={ask(Cart).items} key={(item) => item.id}>
  {(item) => <li>${item().price}</li>}
</For>
```

`item` is a function, since the value for the same key can change later. Duplicate keys are an error.

## Setting `class`

Besides a string, you can pass a list and `{ name: condition }`.

```tsx
<li class={["item", { selected: ask(selected) === id }]} />
```

The `class` a component receives isn't joined automatically. To join it, take it out and put it in a list. It follows changes even if it was passed as `() => value`.

```tsx
const Button = view<AttributesOf<"button"> & { children: Children }>(
  (_, { class: extra, children, ...rest }) => (
    <button {...rest} class={["btn", extra]}>
      {children}
    </button>
  ),
);
```

## SVG

In SVG, too, write attribute names as in the SVG specification (`stroke-width`, `viewBox`). You can also make components that return only shapes.

```tsx
const Dot = view<{ x: () => number }>((_, { x }) => <circle cx={x()} cy={5} r={3} />);
```

If the root of a component is nothing but an `<a>`, `<title>`, `<style>` or `<script>`, it is created as an HTML element. To use it inside SVG, wrap it in `<g>`.

## Using the state without views

Views aren't required. These work on any app, so you can connect it to something else, such as a canvas or another library.

```ts
app.ask(total); // Read
app.emit(AddPressed); // Tell that something happened
const stop = app.subscribe(total, (value) => console.log(value)); // Called when the value changes
```

As in views, messages can't be sent from inside a change notification.
