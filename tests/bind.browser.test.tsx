import { describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import {
  at,
  bind,
  editable,
  storeEach,
  callEach,
  command,
  event,
  own,
  query,
  scenario,
  store,
  when,
  type Start,
} from "telmajs";
import { For, view, type AttributesOf } from "telmajs/dom";
import { Changed, Data, Set, show } from "./views.ts";

describe("bind", () => {
  const Go = event("Go");
  const flow = scenario<{ open: {}; closed: {} }>("flow", Data, "open", {
    open: () => [editable(Data), when(Go).do(($) => $.to("closed"))],
    closed: () => [when(Go).do(($) => $.to("open"))],
  });
  const only = { scenarios: [flow] };

  test("connects text inputs, which become readonly while input is not accepted", async () => {
    const seen: string[] = [];
    const V = view(({ ask }) => (
      <form>
        <input value={bind(Data, "text")} onInput={() => seen.push(ask(Data).text)} />
        <textarea value={bind(Data, "text")} />
        <input id="fixed" readonly value={bind(Data, "text")} />
        <input id="given" value={bind(Data, "text")} readonly={ask(Data).on} />
      </form>
    ));
    const { app, root } = show(<V />, only);
    const [input, area] = [root.querySelector("input")!, root.querySelector("textarea")!];
    const given = root.querySelector<HTMLInputElement>("#given")!;
    const readonly = () => [...root.querySelectorAll("input, textarea")].map((e) => (e as HTMLInputElement).readOnly);
    expect(readonly()).toEqual([false, false, true, false]);
    await userEvent.type(input, "ab");
    expect(seen).toEqual(["a", "ab"]); // Handlers in the view see the new value
    await userEvent.type(area, "c");
    expect([input.value, area.value, app.ask(Data).text]).toEqual(["abc", "abc", "abc"]);
    (root as HTMLFormElement).reset();
    await new Promise((resolve) => setTimeout(resolve));
    expect(input.value).toBe("abc");

    app.trySend(Set, { on: true });
    expect(readonly()).toEqual([false, false, true, true]);
    app.emit(Go);
    app.trySend(Set, { on: false });
    expect(readonly()).toEqual([true, true, true, true]);
    given.value = "forced";
    given.dispatchEvent(new InputEvent("input"));
    expect(given.value).toBe("abc");
    app.emit(Go);
    expect(readonly()).toEqual([false, false, true, false]);
  });

  test("text being composed with an IME is not rewritten until the composition ends", async () => {
    // The state differs from what was typed, so without composition the input would be rewritten right away.
    const V = view(({ ask, emit }) => (
      <input value={ask(Data).text} onInput={(e) => emit(Changed, { text: `${e.currentTarget.value}!` })} />
    ));
    const { app, root } = show(<V />);
    const input = root as HTMLInputElement;
    const type = (value: string, isComposing: boolean) => {
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { isComposing }));
    };
    app.trySend(Set, { text: "か!" });
    type("か", true);
    expect([input.value, app.ask(Data).text]).toEqual(["か", "か!"]);
    input.dispatchEvent(new CompositionEvent("compositionend"));
    await vi.waitFor(() => expect(input.value).toBe("か!"));
    type("a", false);
    expect(input.value).toBe("a!");
  });

  test("text committed by an IME is kept when its input event comes after the composition, as in Firefox", () => {
    const Bound = view(() => <input value={bind(Data, "text")} />);
    const { app, root } = show(<Bound />, only);
    const input = root as HTMLInputElement;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "漢字";
    input.dispatchEvent(new CompositionEvent("compositionend"));
    input.dispatchEvent(new InputEvent("input"));
    expect([input.value, app.ask(Data).text]).toEqual(["漢字", "漢字"]);
  });

  test("a composition that starts right after another is not rewritten either", async () => {
    const Fixed = view(({ ask }) => <input value={ask(Data).text} onInput={() => {}} />);
    const { root } = show(<Fixed />);
    const input = root as HTMLInputElement;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.dispatchEvent(new CompositionEvent("compositionend"));
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "か";
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(input.value).toBe("か");
    input.dispatchEvent(new CompositionEvent("compositionend"));
    await vi.waitFor(() => expect(input.value).toBe(""));
  });

  test("connects checkboxes, selects and details, which go back if input is not accepted", async () => {
    const V = view(() => (
      <div>
        <input type="checkbox" checked={bind(Data, "on")} />
        <select value={bind(Data, "text")}>
          <option value="">None</option>
          <option value="x">X</option>
        </select>
        <details open={bind(Data, "on")}>
          <summary>Details</summary>
        </details>
      </div>
    ));
    const { app, root } = show(<V />, only);
    const [box, select, details] = [
      root.querySelector("input")!,
      root.querySelector("select")!,
      root.querySelector("details")!,
    ];
    await userEvent.click(box);
    await userEvent.selectOptions(select, "x");
    expect(app.ask(Data)).toMatchObject({ on: true, text: "x" });
    expect(details.open).toBe(true);
    await userEvent.click(root.querySelector("summary")!);
    await vi.waitFor(() => expect(app.ask(Data).on).toBe(false));
    expect(box.checked).toBe(false);

    app.emit(Go);
    await userEvent.click(box);
    await userEvent.selectOptions(select, "");
    await userEvent.click(root.querySelector("summary")!);
    await vi.waitFor(() => expect([box.checked, select.value, details.open]).toEqual([false, "x", false]));
    // Only user actions are recorded as input
    expect(app.history.filter((e) => e.cause.type === "input")).toHaveLength(6);
  });

  test("can be passed to components too", async () => {
    const Field = view<AttributesOf<"input"> & { label: string }>((_, { label, ...rest }) => (
      <label>
        {label}
        <input {...rest} />
      </label>
    ));
    const V = view(() => <Field label="Name" value={bind(Data, "text")} />);
    const { app, root } = show(<V />, only);
    await userEvent.type(root.querySelector("input")!, "ab");
    expect(app.ask(Data).text).toBe("ab");
    app.emit(Go);
    expect(root.querySelector("input")!.readOnly).toBe(true);
  });

  test("connects to one of a storeEach, with no error when its row is removed", async () => {
    const List = store("list", { state: { ids: ["x", "y"] } });
    const Drop = command("Drop", List, (s, id: string) => {
      s.ids = s.ids.filter((other) => other !== id);
    });
    const Draft = storeEach("draft", { state: { text: "" } });
    const Freeze = event<string>("Freeze");
    const row = scenario<{ on: Start<{ id: string }>; off: { id: string } }>("row", List, "on", {
      on: ({ id }) => [
        own(at(Draft, id), { text: id }),
        editable(at(Draft, id)),
        when(Freeze).do(($, target) => (target === id ? $.to("off", { id }) : $.stay())),
      ],
      off: ({ id }) => [own(at(Draft, id))],
    });
    const all = scenario<{ on: {} }>("all", List, "on", {
      on: () => [
        callEach(
          row,
          query(List, (s) => s.ids),
          { key: (id) => id, input: (id) => ({ id }) },
        ),
      ],
    });
    const V = view(({ ask }) => (
      <div>
        <For each={ask(List).ids} key={(id) => id}>
          {(id) => (
            <p>
              <input value={bind(at(Draft, id()), "text")} />
              <b>{ask(at(Draft, id())).text}</b>
            </p>
          )}
        </For>
      </div>
    ));
    const errors: unknown[] = [];
    const { app, root } = show(<V />, { root: List, scenarios: [all], onError: (error) => errors.push(error) });
    const inputs = () => [...root.querySelectorAll("input")];
    await userEvent.type(inputs()[1]!, "{End}2");
    expect(root.textContent).toBe("xy2");
    app.emit(Freeze, "x");
    expect(inputs().map((input) => input.readOnly)).toEqual([true, false]);
    app.trySend(Drop, "y");
    expect(root.textContent).toBe("");
    expect(inputs()).toHaveLength(1);
    app.travel(0);
    expect(root.textContent).toBe("xy");
    expect(errors).toEqual([]);
  });

  test("connects each row of a list, and never mixes them up when reordered or removed", async () => {
    const Rows = store("rows", {
      state: {
        items: [
          { id: "x", text: "1" },
          { id: "y", text: "2" },
        ],
      },
    });
    const Put = command("Put", Rows, (s, ids: string[]) => {
      s.items = ids.map((id) => s.items.find((item) => item.id === id)!);
    });
    const edit = scenario<{ s: {} }>("edit", Rows, "s", { s: () => [editable(Rows)] });
    const V = view(({ ask }) => (
      <div>
        <For each={ask(Rows).items} key={(row) => row.id}>
          {(row) => <input class="row" value={bind(Rows, "items", row().id, "text")} />}
        </For>
        <input id="fixed" value={bind(Rows, "items", "x", "text")} />
      </div>
    ));
    const { app, root } = show(<V />, { root: Rows, scenarios: [edit] });
    const values = () => [...root.querySelectorAll<HTMLInputElement>(".row")].map((e) => e.value);
    const y = root.querySelectorAll<HTMLInputElement>(".row")[1]!;
    await userEvent.type(y, "{End}a");
    app.trySend(Put, ["y", "x"]);
    expect(document.activeElement).toBe(y);
    await userEvent.keyboard("b");
    expect(values()).toEqual(["2ab", "1"]);
    expect(app.ask(Rows).items).toEqual([
      { id: "y", text: "2ab" },
      { id: "x", text: "1" },
    ]);
    const fixed = root.querySelector<HTMLInputElement>("#fixed")!;
    expect([fixed.value, fixed.readOnly]).toEqual(["1", false]);
    app.trySend(Put, ["y"]); // There is nowhere to write any more
    expect(values()).toEqual(["2ab"]);
    expect([fixed.value, fixed.readOnly]).toEqual(["", true]);
  });

  test("cannot be used on radio buttons", () => {
    const Field = view<AttributesOf<"input">>((_, props) => <input {...props} />);
    const V = view(() => <Field type="radio" checked={bind(Data, "on")} />);
    expect(() => show(<V />, only)).toThrow("radio button");
  });
});
