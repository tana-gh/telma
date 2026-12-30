import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { Show, view } from "telmajs/dom";
import { Add, Changed, Data, Set, show } from "./views.ts";

test("autofocus takes the focus each time it appears", () => {
  const V = view(({ ask }) => (
    <div>
      <input autofocus />
      <Show when={ask(Data).on}>
        <p>
          <button autofocus>Press</button>
        </p>
      </Show>
    </div>
  ));
  const { app, root } = show(<V />);
  expect(document.activeElement).toBe(root.querySelector("input"));
  for (let i = 0; i < 2; i++) {
    app.trySend(Set, { on: true });
    expect(document.activeElement).toBe(root.querySelector("button"));
    app.trySend(Set, { on: false });
  }
});

test("dialog opens and closes with the state, and returns the focus to where it was", async () => {
  const onCancel = vi.fn();
  const onBlur = vi.fn();
  const V = view(({ ask, emit }) => (
    <div>
      <input onBlur={onBlur} />
      <Show when={ask(Data).on}>
        <dialog
          modal
          onCancel={() => {
            onCancel();
            if (ask(Data).n > 0) emit(Changed, { on: false });
          }}
        >
          <button autofocus>Close</button>
        </dialog>
      </Show>
    </div>
  ));
  const { app, root } = show(<V />);
  const input = root.querySelector("input")!;
  input.focus();
  app.trySend(Set, { on: true });
  const dialog = root.querySelector("dialog")!;
  expect(dialog.matches(":modal")).toBe(true);
  expect(document.activeElement).toBe(root.querySelector("button"));
  expect(onBlur).not.toHaveBeenCalled(); // It was caused by updating the page

  // If the state doesn't change, it stays open however often Esc is pressed
  for (let i = 1; i <= 3; i++) {
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(dialog.matches(":modal")).toBe(true));
    expect(onCancel).toHaveBeenCalledTimes(i);
  }
  app.trySend(Add);
  await userEvent.keyboard("{Escape}");
  expect(root.querySelector("dialog")).toBeNull();
  expect(document.activeElement).toBe(input);

  // While viewing the past, it doesn't block anything else
  const opened = app.history.find((e) => (e.snapshot.stores["root/data"] as any).on)!;
  app.travel(opened.seq);
  expect(root.querySelector("dialog")!.matches(":modal")).toBe(false);
  app.resumeHere();
  expect(root.querySelector("dialog")!.matches(":modal")).toBe(true);
});

test("blur caused by removing an element is not treated as a user action", () => {
  const onBlur = vi.fn();
  const onError = vi.fn();
  const V = view(({ ask }) => (
    <div>
      <Show when={ask(Data).on}>
        <input onBlur={onBlur} />
      </Show>
    </div>
  ));
  const { app, root } = show(<V />, { onError });
  app.trySend(Set, { on: true });
  const input = root.querySelector("input")!;
  input.focus();
  expect(document.activeElement).toBe(input);
  app.trySend(Set, { on: false });
  expect(root.querySelector("input")).toBeNull();
  expect([onBlur.mock.calls.length, onError.mock.calls.length]).toEqual([0, 0]);
});
