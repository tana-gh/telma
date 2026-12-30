---
description: Connect inputs to the state with bind, and keep the page and the state from disagreeing.
---

# Inputs

There are two ways to handle input. Connect it to the state with `bind` if that is all that should happen, and send an event if anything else should.

## Connecting inputs

If you only want input to go straight into the state, connect it with `bind`. You need neither an event nor a command.

```tsx
<input value={bind(Draft, "text")} />
<input type="checkbox" checked={bind(Draft, "agreed")} />
```

From the second argument on, you give the path within the state. List field names for nested objects, and give the `id` for array items.

```tsx
<input value={bind(Form, "address", "city")} />
<For each={ask(Rows).items} key={(row) => row.id}>
  {(row) => <input value={bind(Rows, "items", row().id, "text")} />}
</For>
```

- Array items are found by the field named `id`, so reordering never makes it write to a different item. You can't choose an item by index, and it can't be used for items without an `id`. For a `Record`, give the field name.
- If the item has been removed, a text input becomes empty and `readonly`, and any input that still arrives is dropped.
- Going inside something that may be `null` or `undefined`, and binding an item's `id` itself, are type errors. A path can have up to six parts.

Input is accepted only during steps in which a scenario allows it with `editable`.

```ts
writing: () => [editable(Draft), when(SavePressed).do(($) => $.to("sending"))],
sending: () => [run(save, /* ... */)], // There is no editable, so nothing can be entered
```

- It works with `value` of `<input>` and `<textarea>`, `value` of a `<select>` with a single choice, `checked`, and `open` of `<details>`. Only `string` and `boolean` fields can be connected.
- While input isn't accepted, text inputs automatically become `readonly`. Checkboxes and selects go back to their value when operated. To show that they can't be used, write `disabled={!ask(isEditable(Draft))}`.
- Input isn't accepted while another scenario holds a `lock` either.
- It is recorded in the history as, for example, `input draft.text`.
- In tests, enter text with `app.input(bind(Draft, "text"), "text")`.

In the following cases, don't use `bind`; send an event and handle it in a scenario.

- Something else should happen along with the input
- The input is converted, to a number or a `secret` for example
- Only certain strings are allowed, as in `"a" | "b"`
- You are using radio buttons

## Values the user can change

`value` of `<input>` and `<textarea>`, `checked`, `value` of `<select>` and `open` of `<details>` also change when the user operates them. If you pass a value with `{}`, the page is matched to the value in the state once the event handlers have finished. Even if no scenario is waiting, or a command is refused, the page and the state never disagree.

```tsx
<input value={ask(Form).name} onInput={(e) => emit(NameTyped, e.currentTarget.value)} />
<details open={ask(Form).opened} onToggle={(e) => emit(DetailsToggled, e.currentTarget.open)}>
  <summary>Advanced settings</summary>
</details>
```

- Resetting a form keeps the values in the state. To clear them, change the state in response to `onReset`.
- Written without `{}`, as in `value="initial"`, only the initial value is set and the rest is up to the user.
- Use `ref` for things that keep changing, such as the playback position of a video or the scroll position.

## Selects

Pass the selected value to `value` of `<select>`. It stays matched even if options are added or removed later, and if no option matches, nothing is selected. With `multiple`, pass a list of values.

```tsx
<select value={ask(Filter).category} onChange={(e) => emit(CategoryChosen, e.currentTarget.value)}>
  <For each={ask(categories)} key={(c) => c.id}>
    {(c) => <option value={c().id}>{c().name}</option>}
  </For>
</select>
```
