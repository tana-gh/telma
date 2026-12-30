import { describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { command, event, lock, reveal, scenario, secret, store, when, type Secret } from "telmajs";
import { For, Show, view } from "telmajs/dom";
import { reload } from "./helpers.ts";
import { mount } from "./mount.ts";
import { AddPressed, Changed, cleanup, Data, editing, Set, show } from "./views.ts";

test("inputs and checkboxes are matched to the value in the state after the handlers", async () => {
  const V = view(({ ask, emit }) => (
    <form>
      <input value={ask(Data).text} onInput={(e) => emit(Changed, { text: e.currentTarget.value.toUpperCase() })} />
      <input type="checkbox" checked={ask(Data).on} onChange={(e) => emit(Changed, { on: e.currentTarget.checked })} />
      <input type="checkbox" checked={ask(Data).on} />
      <input value={ask(Data).n} onChange={() => emit(AddPressed)} />
    </form>
  ));
  const { app, root } = show(<V />);
  const [text, box, fixed, late] = root.querySelectorAll("input");
  await userEvent.type(text!, "ab");
  expect(text!.value).toBe("AB");
  await userEvent.click(box!);
  expect(app.ask(Data).on).toBe(true);
  expect(fixed!.checked).toBe(true);
  await userEvent.click(fixed!); // There is no handler, so it goes back to match the state
  expect(fixed!.checked).toBe(true);
  await userEvent.type(late!, "{End}5"); // What is being typed isn't erased until it is committed
  expect(late!.value).toBe("05");
  await userEvent.tab();
  expect(late!.value).toBe("1");
});

describe("select", () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  test("selects the value in the state, and matches it after user actions too", async () => {
    const V = view(({ ask, emit }) => (
      <form>
        <select value={ask(Data).text} onChange={(e) => emit(Changed, { text: e.currentTarget.value })}>
          <option value="">Not selected</option>
          <option value="a">A</option>
          <option>b</option>
        </select>
        <select value={ask(Data).text}>
          <option value="a">A</option>
          <option value="b">B</option>
        </select>
        <select value="b">
          <option>a</option>
          <option>b</option>
        </select>
      </form>
    ));
    const { app, root } = show(<V />);
    const [free, fixed, constant] = root.querySelectorAll("select");
    expect([free!.value, fixed!.selectedIndex, constant!.value]).toEqual(["", -1, "b"]);
    await userEvent.selectOptions(free!, "b");
    expect([app.ask(Data).text, fixed!.value]).toEqual(["b", "b"]);
    await userEvent.selectOptions(fixed!, "a"); // There is no handler, so it goes back to match the state
    expect(fixed!.value).toBe("b");
  });

  test("selects the option for the value even when options are added or removed", async () => {
    const V = view(({ ask }) => (
      <select value={ask(Data).n}>
        <For each={ask(Data).rows} key={(n) => n}>
          {(n) => <option value={n()}>No. {n()}</option>}
        </For>
      </select>
    ));
    const { app, root } = show(<V />);
    const element = root as HTMLSelectElement;
    app.trySend(Set, { n: 2 });
    expect(element.value).toBe("2");
    app.trySend(Set, { n: 3, rows: [3, 1, 2] }); // The options and the value change together
    expect(element.value).toBe("3");
    app.trySend(Set, { rows: [1, 2] });
    await settled();
    expect(element.selectedIndex).toBe(-1);
    app.trySend(Set, { rows: [1, 2, 3] }); // The value is the same, and only the options come back
    await settled();
    expect(element.value).toBe("3");
  });

  test("stops watching its options once removed", async () => {
    let element!: HTMLSelectElement;
    const V = view(({ ask }) => (
      <div>
        <Show when={ask(Data).on}>
          <select value="b" ref={(e) => void (element = e)}>
            <option>a</option>
            <option>b</option>
          </select>
        </Show>
      </div>
    ));
    const { app } = show(<V />);
    app.trySend(Set, { on: true });
    const change = async () => {
      element.selectedIndex = 0;
      element.append(document.createElement("option"));
      await settled();
      return element.selectedIndex;
    };
    expect(await change()).toBe(1);
    app.trySend(Set, { on: false });
    expect(await change()).toBe(0);
  });

  test("with multiple, selects everything in the list", async () => {
    const V = view(({ ask, emit }) => (
      <select
        multiple
        value={ask(Data).rows}
        onChange={(e) => emit(Changed, { rows: [...e.currentTarget.selectedOptions].map((o) => Number(o.value)) })}
      >
        <option>1</option>
        <option>2</option>
        <option>3</option>
      </select>
    ));
    const { app, root } = show(<V />);
    const chosen = () => [...(root as HTMLSelectElement).selectedOptions].map((o) => o.value);
    expect(chosen()).toEqual(["1", "2"]);
    await userEvent.selectOptions(root, ["1", "3"]);
    expect(app.ask(Data).rows).toEqual([1, 3]);
    app.trySend(Set, { rows: [2] });
    expect(chosen()).toEqual(["2"]);
  });
});

describe("values the user can change", () => {
  test("the radio button that was deselected is matched to the state too", async () => {
    const V = view(({ ask, emit }) => (
      <form>
        <input type="radio" name="r" checked={ask(Data).n === 0} />
        <input type="radio" name="r" checked={ask(Data).n === 1} />
        <input type="radio" name="s" checked={ask(Data).n === 0} onChange={() => emit(Changed, { n: 0 })} />
        <input type="radio" name="s" checked={ask(Data).n === 1} onChange={() => emit(Changed, { n: 1 })} />
      </form>
    ));
    const { root } = show(<V />);
    const radios = [...root.querySelectorAll("input")];
    const checked = () => radios.map((radio) => radio.checked);
    await userEvent.click(radios[1]!); // There is no handler, so it goes back to match the state
    expect(checked()).toEqual([true, false, true, false]);
    await userEvent.click(radios[3]!);
    expect(checked()).toEqual([false, true, false, true]);
  });

  test("details opens and closes with the state, and the handler runs only when the user toggles it", async () => {
    const opened: boolean[] = [];
    const V = view(({ ask, emit }) => (
      <div>
        <details open={ask(Data).on}>
          <summary>Fixed</summary>inside
        </details>
        <details
          open={ask(Data).on}
          onToggle={(e) => (opened.push(e.currentTarget.open), emit(Changed, { on: e.currentTarget.open }))}
        >
          <summary>Toggle</summary>inside
        </details>
      </div>
    ));
    const { app, root } = show(<V />);
    const [fixed, free] = root.querySelectorAll("details");
    // The browser reports every opening and closing a little later. The view's own handlers run first.
    let toggles = 0;
    for (const details of [fixed!, free!]) details.addEventListener("toggle", () => toggles++);
    await userEvent.click(fixed!.querySelector("summary")!);
    await expect.poll(() => toggles).toBe(2); // Opened, and closed again
    expect(fixed!.open).toBe(false);
    await userEvent.click(free!.querySelector("summary")!);
    await expect.poll(() => toggles).toBe(4);
    expect([app.ask(Data).on, fixed!.open, free!.open]).toEqual([true, true, true]);
    app.trySend(Set, { on: false });
    await expect.poll(() => toggles).toBe(6);
    expect([fixed!.open, free!.open, opened]).toEqual([false, false, [true]]);
  });

  test("resetting a form keeps the values in the state", async () => {
    const V = view(({ ask, emit }) => (
      <form>
        <input value={ask(Data).text} onInput={(e) => emit(Changed, { text: e.currentTarget.value })} />
        <input type="checkbox" checked={ask(Data).on} />
        <select value={ask(Data).text}>
          <option>a</option>
          <option>b</option>
        </select>
        <input class="free" value="initial" />
        <button type="reset">Reset</button>
      </form>
    ));
    const { app, root } = show(<V />);
    app.trySend(Set, { on: true });
    const [text, box, free] = root.querySelectorAll("input");
    await userEvent.type(text!, "b");
    await userEvent.type(free!, "x");
    await userEvent.click(root.querySelector("button")!);
    await expect
      .poll(() => [text!.value, box!.checked, root.querySelector("select")!.value, free!.value])
      .toEqual(["b", true, "b", "initial"]);
  });
});

test("secret values can be shown only in inputs, which are empty if the value was lost", async () => {
  const Login = store("login", { state: { pin: secret("") } });
  const SetPin = command("SetPin", Login, (s, pin: Secret<string>) => {
    s.pin = pin;
  });
  const PinTyped = event<Secret<string>>("PinTyped");
  const login = scenario<{ asking: {} }>("login", Login, "asking", {
    asking: () => [when(PinTyped).do(($, pin) => $.sendOrSkip(SetPin, pin))],
  });
  const V = view(({ ask, emit }) => (
    <p>
      <input type="password" value={ask(Login).pin} onInput={(e) => emit(PinTyped, secret(e.currentTarget.value))} />
    </p>
  ));
  const { app, root } = show(<V />, { root: Login, scenarios: [login] });
  const input = root.querySelector("input")!;
  await userEvent.type(input, "ab1");
  expect(input.value).toBe("ab1");
  expect(reveal(app.ask(Login).pin)).toBe("ab1");
  const snapshot = reload(app.snapshot());
  cleanup();
  const restored = show(<V />, { root: Login, scenarios: [login], snapshot });
  expect(restored.root.querySelector("input")!.value).toBe("");
  const Leak = view(({ ask }) => (
    // @ts-expect-error Secret values can't be shown as text
    <p>{ask(Login).pin}</p>
  ));
  expect(() => mount(restored.app, <Leak />, document.body)).toThrow("cannot be shown as text");
});

test("if the command is refused, the input goes back to the value in the state", async () => {
  const Lock = event("Lock");
  const locker = scenario<{ idle: {}; held: {} }>("locker", Data, "idle", {
    idle: () => [when(Lock).do(($) => $.to("held"))],
    held: () => [lock(Data)],
  });
  const V = view(({ ask, emit }) => (
    <input value={ask(Data).text} onInput={(e) => emit(Changed, { text: e.currentTarget.value })} />
  ));
  const { app, root } = show(<V />, { scenarios: [editing, locker] });
  const input = root as HTMLInputElement;
  await userEvent.fill(input, "abc");
  expect(app.ask(Data).text).toBe("abc");
  app.emit(Lock);
  await userEvent.type(input, "d");
  expect([app.ask(Data).text, input.value]).toEqual(["abc", "abc"]);
});
