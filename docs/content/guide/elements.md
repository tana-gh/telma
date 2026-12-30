---
description: Decide where the focus goes, open dialogs, and work with DOM elements directly.
---

# Focus, dialogs and elements

Most of the time you never touch elements yourself. These are the cases where the element itself matters.

## Focus and dialogs

When part of the page is replaced, the element the user was on may be removed and the focus lost. These two let you declare where it should go.

- **`autofocus`**: Focuses the element each time it appears. When `For` reorders its rows, the focus stays on the same element.
- **`<dialog modal>`**: While present, opens as a dialog that blocks everything else. Removing it returns the focus to where it was. Only the state decides whether it is open; handle the Esc key with `onCancel`.

```tsx
<Show when={ask(editing).step === "confirming"}>
  <dialog modal onCancel={() => emit(KeepPressed)}>
    <p>Discard changes?</p>
    <button autofocus onClick={() => emit(KeepPressed)}>Keep editing</button>
    <button onClick={() => emit(DiscardPressed)}>Discard</button>
  </dialog>
</Show>
```

## Working with elements directly

When you need to work with the DOM directly, for a charting library or for selecting text, use `ref`.

```tsx
<canvas
  ref={(element, { watch }) => {
    const chart = new Chart(element);
    watch(() => ask(Sales).points, (points) => chart.update(points));
    return () => chart.destroy();
  }}
/>
```

- It is called once when the element appears, and the function it returns is called just before the element is removed. If there is nothing to clean up, return nothing.
- Use `watch` to read what should follow the state. `ask` outside `watch` gives the value at that time.
- To focus an element when it appears, you can write `autofocus` instead of using `ref`.
