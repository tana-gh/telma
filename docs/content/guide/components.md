---
description: Views that take props and children, and that pass attributes along.
---

# Components

Any view can be used inside another. Give the type of its props to `view`, and receive them in the second argument.

```tsx
const Price = view<{ value: () => number }>((_, { value }) => <b>${value()}</b>);

<Price value={() => ask(total)} />
```

A view runs only once, so pass a value that changes as a function. A value passed as it is stays the same.

## Wrapper components

A component receives `children` and places them where you write `{children}`. Other props of the same type give you more slots.

```tsx
import { Show, view, type Children } from "telmajs/dom";

const Card = view<{ title: string; children: Children; footer?: Children }>(
  (_, { title, children, footer }) => (
    <section class="card">
      <h2>{title}</h2>
      {children}
      <Show when={footer}>
        <footer>{footer}</footer>
      </Show>
    </section>
  ),
);
```

```tsx
<Card title="Cart" footer={<button>Close</button>}>
  <p>Total: ${ask(total)}</p>
</Card>
```

- `ask` inside the children follows the state of the place where they were written.
- Children are created only when they are actually shown. The contents of a closed component are never created.
- The only elements that can go in `{}` are those received as props. Use `Show` or `Switch` to show things conditionally.
- To simply put several elements side by side, wrap them in `<>...</>`. A view can also return just a `Show` or a `For`.

## Passing attributes along

Add an element's attributes to the props with `AttributesOf`, and spread the remaining props onto the element.

```tsx
import { view, type AttributesOf, type Children } from "telmajs/dom";

const Button = view<AttributesOf<"button"> & { children: Children }>(
  (_, { children, ...rest }) => (
    <button type="button" class="btn" {...rest}>
      {children}
    </button>
  ),
);
```

```tsx
<Button disabled={() => ask(isLocked(Cart))} onClick={() => emit(BuyPressed)}>
  Buy
</Button>
```

- Pass changing values as `() => value`, just as when passing them to any other view.
- If the same attribute appears more than once, the one written later wins. `class` isn't joined either. `undefined` counts as not given.
- Take out props that only the component uses first, like `children` here. Any that remain become attributes of the element.
