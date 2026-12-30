import { describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createApp } from "telmajs";
import { For, Show, view, type AttributesOf, type Children, type Classes } from "telmajs/dom";
import { mount } from "./mount.ts";
import { Add, AddPressed, Changed, cleanup, Data, Root, Set, show } from "./views.ts";

const MARKERS = /<!--.*?-->/g;

describe("class", () => {
  test("joins lists and conditions, and updates only when the result changes", async () => {
    const V = view(({ ask }) => (
      <div>
        <p class={["item", { on: ask(Data).on, "is-many": ask(Data).n > 1 }, ask(Data).text]} />
        <p class={{ on: ask(Data).on }} />
        <p class={["a", null, false, ["b"]]} />
        <svg class={["icon", { on: ask(Data).on }]} />
      </div>
    ));
    const { app, root } = show(<V />);
    const classes = () => [...root.children].map((e) => e.getAttribute("class"));
    expect(classes()).toEqual(["item", null, "a b", "icon"]);
    app.trySend(Set, { on: true, n: 2, text: "t" });
    expect(classes()).toEqual(["item on is-many t", "on", "a b", "icon on"]);
    const observer = new MutationObserver(() => {});
    observer.observe(root, { attributes: true, subtree: true });
    app.trySend(Set, { n: 3 });
    expect(observer.takeRecords()).toEqual([]);
  });

  test("can be joined with the class a component received, and follows changes", () => {
    const Button = view<AttributesOf<"button">>((_, { class: extra, ...rest }) => (
      <button {...rest} class={["btn", extra]} />
    ));
    const Plain = view<{ class?: Classes }>((_, { class: extra }) => <p class={["plain", extra]} />);
    const V = view(({ ask }) => (
      <div>
        <Button class={() => ({ on: ask(Data).on })} />
        <Button class="big" />
        <Button />
        <Plain class={["x", () => ask(Data).on && "on"]} />
      </div>
    ));
    const { app, root } = show(<V />);
    const classes = () => [...root.children].map((e) => e.className);
    expect(classes()).toEqual(["btn", "btn big", "btn", "plain x"]);
    app.trySend(Set, { on: true });
    expect(classes()).toEqual(["btn on", "btn big", "btn", "plain x on"]);
  });
});

describe("spreading attributes", () => {
  const Button = view<AttributesOf<"button"> & { children: Children }>((_, { children, ...rest }) => (
    <button type="button" class="btn" title="initial" {...rest} lang="en">
      {children}
    </button>
  ));

  test("changing values, events and ref can be passed, and what is written later wins", async () => {
    const seen: string[] = [];
    const V = view(({ ask, emit }) => (
      <Button
        disabled={() => ask(Data).on}
        class={() => `n${ask(Data).n}`}
        type="submit"
        title={undefined}
        lang="en"
        aria-pressed={false}
        onClick={(e) => (e.preventDefault(), emit(AddPressed))}
        ref={(element) => void seen.push(element.className)}
      >
        {ask(Data).n} times
      </Button>
    ));
    const { app, root } = show(<V />);
    expect(root.outerHTML.replace(MARKERS, "")).toBe(
      '<button type="submit" class="n0" title="initial" lang="en" aria-pressed="false">0 times</button>',
    );
    expect(seen).toEqual(["n0"]);
    await userEvent.click(root);
    expect([root.className, root.textContent]).toEqual(["n1", "1 times"]);
    app.trySend(Set, { on: true });
    expect((root as HTMLButtonElement).disabled).toBe(true);
  });

  test("overridden events do not run, and a later spread wins over what came before", async () => {
    const calls: string[] = [];
    const Two = view<{ a: AttributesOf<"button"> } & AttributesOf<"button">>((_, { a: _a, ...rest }) => (
      <button onClick={() => calls.push("first")} title={"x".repeat(2)} {...rest}>
        Press
      </button>
    ));
    const { root } = show(<Two a={{}} title="second" onClick={() => calls.push("second")} />);
    await userEvent.click(root);
    expect([calls, root.title]).toEqual([["second"], "second"]);
  });

  test("inputs and selects keep matching the value in the state", async () => {
    const Input = view<AttributesOf<"input">>((_, rest) => <input {...rest} />);
    const Select = view<AttributesOf<"select"> & { children: Children }>((_, rest) => <select {...rest} />);
    const V = view(({ ask, emit }) => (
      <form>
        <Input
          value={() => ask(Data).text}
          onInput={(e) => emit(Changed, { text: e.currentTarget.value.toUpperCase() })}
        />
        <Input type="checkbox" checked={() => ask(Data).on} />
        <Select value={() => ask(Data).text}>
          <For each={["", "A", "AB"]} key={(s) => s}>
            {(s) => <option>{s()}</option>}
          </For>
        </Select>
      </form>
    ));
    const { root } = show(<V />);
    const [text, box] = root.querySelectorAll("input");
    await userEvent.type(text!, "ab");
    expect([text!.value, root.querySelector("select")!.value]).toEqual(["AB", "AB"]);
    await userEvent.click(box!);
    expect(box!.checked).toBe(false);
  });

  test("can be passed on from component to component, and autofocus and dialog work", () => {
    const Primary = view<AttributesOf<"button"> & { children: Children }>((_, rest) => (
      <Button {...rest} class="primary" />
    ));
    const Dialog = view<AttributesOf<"dialog"> & { children: Children }>((_, rest) => <dialog {...rest} />);
    const V = view(() => (
      <Dialog modal>
        <button>First</button>
        <Primary autofocus>Second</Primary>
      </Dialog>
    ));
    const { root } = show(<V />);
    expect(root.matches(":modal")).toBe(true);
    expect(document.activeElement!.outerHTML).toContain('class="primary"');
  });
});

describe("ref", () => {
  test("is called on appearing, follows the state, and cleans up just before being removed", () => {
    const log: string[] = [];
    const V = view(({ ask }) => (
      <div>
        <Show when={ask(Data).on}>
          <canvas
            ref={(element, { watch }) => {
              log.push(`appeared ${element.isConnected}`);
              watch(
                () => ask(Data).n,
                (n) => log.push(`value ${n}`),
              );
              return () => log.push(`removed ${element.isConnected}`);
            }}
          />
        </Show>
      </div>
    ));
    const { app } = show(<V />);
    expect(log).toEqual([]);
    app.trySend(Set, { on: true });
    app.trySend(Add);
    app.trySend(Set, { text: "unrelated" });
    app.trySend(Set, { on: false });
    app.trySend(Add);
    expect(log).toEqual(["appeared true", "value 0", "value 1", "removed true"]);
  });

  test("starting a watch after removal does nothing", () => {
    const apply = vi.fn();
    let later = () => {};
    const V = view(({ ask }) => (
      <svg
        ref={(element: SVGSVGElement, { watch }) => {
          later = () => watch(() => ask(Data).n, apply);
        }}
      />
    ));
    const { app } = show(<V />);
    cleanup();
    later();
    expect(apply).not.toHaveBeenCalled();
    expect(app.ask(Data).n).toBe(0);
  });
});

test("quotes in <style> reach the browser as they are", () => {
  const { root } = show(
    <div>
      <style>{`.quoted::before { content: "<b>&"; }`}</style>
      <i class="quoted" />
    </div>,
  );
  expect(getComputedStyle(root.querySelector("i")!, "::before").content).toBe('"<b>&"');
});

test("a name that isn't allowed for an attribute is an error on the server too", () => {
  const V = view<Record<string, string>>((_, { ...rest }) => <p {...(rest as object)} />);
  const app = createApp({ root: Root });
  expect(() => mount(app, <V {...{ "x><img src=x>": "1" }} />, document.body)).toThrow();
  expect(document.querySelector("img")).toBeNull();
  app.dispose();
});
