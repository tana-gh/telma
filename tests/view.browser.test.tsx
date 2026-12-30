import { describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createApp, end, event, query, scenario, when, type End } from "telmajs";
import { For, mount as mountNormally, Show, Switch, view, type Children } from "telmajs/dom";
import { mount } from "./mount.ts";
import { Add, AddPressed, changesIn, cleanup, Data, double, Root, Set, show, visible } from "./views.ts";

test("text, attributes and events work, and ask in a separate function follows changes too", async () => {
  const V = view(({ ask, emit }) => {
    const label = () => `${ask(Data).n} times`;
    return (
      <div>
        A{label()}B{ask(double)}
        <button aria-pressed={ask(Data).on} title={ask(Data).text || null} onClick={() => emit(AddPressed)}>
          Press
        </button>
      </div>
    );
  });
  const { app, root } = show(<V />);
  const button = root.querySelector("button")!;
  expect(root.textContent).toBe("A0 timesB0Press");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(button.hasAttribute("title")).toBe(false);
  await userEvent.click(button);
  expect(root.textContent).toBe("A1 timesB2Press");
  app.trySend(Set, { on: true, text: "t" });
  expect(button.outerHTML).toBe('<button aria-pressed="true" title="t">Press</button>');
});

test("expressions without calls are set just once and not subscribed to", () => {
  const label = "fixed";
  const V = view(() => <p title={label}>{label}</p>);
  const { app, root } = show(<V />);
  const watch = vi.spyOn(app, "watch");
  mount(app, <V />, root);
  expect(root.innerHTML).toBe('fixed<p title="fixed">fixed</p>');
  expect(watch).not.toHaveBeenCalled();
});

test("reading with ask while building is an error, because it would not follow changes", () => {
  const V = view(({ ask }) => {
    const n = ask(Data).n;
    return <p>{n}</p>;
  });
  expect(() => show(<V />)).toThrow("inside {} in JSX");
  const Inner = view<{ n: number }>((_, { n }) => <i>{n}</i>);
  const Outer = view(({ ask }) => (
    <p>
      <Inner n={ask(Data).n} />
    </p>
  ));
  expect(() => show(<Outer />)).toThrow("inside {} in JSX");
});

test("reading a value passed by For or Show while building is an error too", () => {
  const Label = view<{ text: number }>((_, { text }) => <i>{text}</i>);
  const Good = view<{ text: () => number }>((_, { text }) => <i>{text()}</i>);
  const Bad = view(({ ask }) => (
    <p>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => <Label text={n()} />}
      </For>
    </p>
  ));
  expect(() => show(<Bad />)).toThrow("() => value");
  const Fine = view(({ ask }) => (
    <p>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => <Good text={n} />}
      </For>
    </p>
  ));
  expect(show(<Fine />).root.textContent).toBe("12");
});

test("Show keeps its elements when the value changes, and updates only their contents", () => {
  const V = view(({ ask }) => (
    <div>
      <Show when={ask(Data).text}>{(value) => <b>{value().length}</b>}</Show>
      <Show when={ask(Data).on}>
        <i>on</i>
      </Show>
    </div>
  ));
  const { app, root } = show(<V />);
  expect(visible(root)).toBe("");
  app.trySend(Set, { text: "ab" });
  const b = root.querySelector("b")!;
  app.trySend(Set, { text: "abc", on: true });
  expect(root.querySelector("b")).toBe(b);
  expect(root.textContent).toBe("3on");
  app.trySend(Set, { text: "" });
  expect(root.textContent).toBe("on");
});

test("Show is recreated only when the key changes", () => {
  const V = view(({ ask }) => (
    <div>
      <Show when={ask(Data)} key={({ n }) => n}>
        {(data) => <b>{data().text}</b>}
      </Show>
    </div>
  ));
  const { app, root } = show(<V />);
  const first = root.querySelector("b");
  app.trySend(Set, { text: "x" });
  expect(root.querySelector("b")).toBe(first);
  expect(root.textContent).toBe("x");
  app.trySend(Add);
  expect(root.querySelector("b")).not.toBe(first);
});

test("Switch keeps its elements when moving to the same step again", () => {
  const Go = event<number>("Go");
  const Finish = event("Finish");
  const flow = scenario<{ idle: {}; at: { n: number }; done: End<{ n: number }> }>("flow", Root, "idle", {
    idle: () => [when(Go).do(($, n) => $.to("at", { n }))],
    at: ({ n }) => [when(Go).do(($, n) => $.to("at", { n })), when(Finish).do(($) => $.to("done", { n }))],
    done: end,
  });
  const V = view(({ ask }) => (
    <div>
      <Switch on={ask(flow)}>
        {{
          idle: null,
          at: (data) => <p>partway {data().n}</p>,
          done: (data) => <b>finished {data().n}</b>,
        }}
      </Switch>
    </div>
  ));
  const { app, root } = show(<V />, { scenarios: [flow] });
  expect(root.textContent).toBe("");
  app.emit(Go, 1);
  const p = root.querySelector("p");
  app.emit(Go, 2);
  expect(root.querySelector("p")).toBe(p);
  expect(root.textContent).toBe("partway 2");
  app.emit(Finish);
  expect(visible(root)).toBe("<b>finished 2</b>");
});

test("Switch takes a string too, and shows nothing for values that aren't written", () => {
  const V = view(({ ask }) => (
    <div>
      <Switch on={ask(Data).text}>
        {{ list: () => <p>list</p>, edit: () => <b>edit {ask(Data).n}</b>, none: null }}
      </Switch>
    </div>
  ));
  const { app, root } = show(<V />);
  const shown = (text: string) => (app.trySend(Set, { text }), visible(root));
  expect(visible(root)).toBe("");
  expect(shown("edit")).toBe("<b>edit 0</b>");
  const element = root.querySelector("b");
  app.trySend(Set, { n: 1 });
  expect(root.querySelector("b")).toBe(element);
  expect(visible(root)).toBe("<b>edit 1</b>");
  expect(shown("list")).toBe("<p>list</p>");
  // Names that every object has aren't taken for something written.
  expect(shown("constructor")).toBe("");
  expect(shown("list")).toBe("<p>list</p>");
  expect(shown("none")).toBe("");
});

test("Switch on a string gives the same display to values that name each other", () => {
  const page = query(Data, ({ n }) => (["list", "edit", "confirm"] as const)[n % 3]!);
  const V = view(({ ask }) => (
    <div>
      <Switch on={ask(page)}>{{ list: null, edit: () => <input />, confirm: "edit" }}</Switch>
    </div>
  ));
  const { app, root } = show(<V />);
  app.trySend(Set, { n: 1 });
  const input = root.querySelector("input");
  expect(input).not.toBeNull();
  app.trySend(Set, { n: 2 });
  expect(root.querySelector("input")).toBe(input);
});

test("Switch keeps its elements when moving between steps with the same display", () => {
  const Next = event("Next");
  type Flow = { a: { n: number; x?: string }; b: { n: number; y: number }; c: { n: number }; d: {} };
  const flow = scenario<{ start: {} } & Flow>("flow", Root, "start", {
    start: () => [when(Next).do(($) => $.to("a", { n: 1, x: "x" }))],
    a: ({ n }) => [when(Next).do(($) => $.to("b", { n: n + 1, y: 0 }))],
    b: ({ n }) => [when(Next).do(($) => $.to("c", { n: n + 1 }))],
    c: () => [when(Next).do(($) => $.to("d"))],
    d: () => [when(Next).do(($) => $.to("a", { n: 9 }))],
  });
  const V = view(({ ask }) => (
    <div>
      <Switch on={ask(flow)}>
        {{
          start: null,
          a: (data) => (
            <p>
              {data().n}
              {data().x}
            </p>
          ),
          b: "c",
          c: "a",
          d: "start",
        }}
      </Switch>
    </div>
  ));
  const { app, root } = show(<V />, { scenarios: [flow] });
  app.emit(Next);
  const p = root.querySelector("p");
  expect(root.textContent).toBe("1x");
  for (const expected of ["2", "3"]) {
    app.emit(Next);
    expect(root.textContent).toBe(expected);
    expect(root.querySelector("p")).toBe(p);
  }
  app.emit(Next);
  expect(root.querySelector("p")).toBeNull();
  app.emit(Next);
  expect(root.textContent).toBe("9");
  expect(root.querySelector("p")).not.toBe(p);

  const Loop = view(({ ask }) => (
    <div>
      <Switch on={ask(flow)}>{{ start: null, a: "c", b: "a", c: "a", d: null }}</Switch>
    </div>
  ));
  expect(() => mount(app, <Loop />, document.body)).toThrow("refer to each other");
});

test("SVG shapes are created correctly, even inside components, branches and repetition", async () => {
  const Dot = view<{ x: () => number }>((_, { x }) => <circle class="dot" cx={x()} r={3} />);
  const Layer = view<{ children: Children }>((_, { children }) => <g>{children}</g>);
  const V = view(({ ask, emit }) => (
    <svg viewBox={`0 0 ${ask(Data).n + 10} 10`} width={100} height={100} aria-hidden={false}>
      <title>{ask(Data).n} dots</title>
      <defs>
        <linearGradient id="g" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="red" />
        </linearGradient>
      </defs>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => <Dot x={n} />}
      </For>
      <Layer>
        <Show when={ask(Data).on}>
          <path d="M0 0" stroke-width={2} />
        </Show>
      </Layer>
      <rect width={100} height={100} fill="url(#g)" onClick={() => emit(AddPressed)} />
      <foreignObject>
        <p>HTML</p>
      </foreignObject>
    </svg>
  ));
  const { app, root } = show(<V />);
  app.trySend(Set, { on: true, rows: [5, 1] });
  const names = [...root.querySelectorAll("*")].map((e) => e.constructor.name);
  expect(names).toEqual([
    "SVGTitleElement",
    "SVGDefsElement",
    "SVGLinearGradientElement",
    "SVGStopElement",
    "SVGCircleElement",
    "SVGCircleElement",
    "SVGGElement",
    "SVGPathElement",
    "SVGRectElement",
    "SVGForeignObjectElement",
    "HTMLParagraphElement",
  ]);
  expect([...root.querySelectorAll(".dot")].map((e) => e.getAttribute("cx"))).toEqual(["5", "1"]);
  await userEvent.click(root.querySelector("rect")!, { position: { x: 90, y: 90 }, force: true });
  expect(root.getAttribute("viewBox")).toBe("0 0 11 10");
  expect(root.querySelector("title")!.textContent).toBe("1 dots");
});

test("showing a view in an element outside the document is an error", () => {
  const app = createApp({ root: Root });
  expect(() => mountNormally(app, <p />, document.createElement("div"))).toThrow(
    "Add the target element to the document",
  );
  app.dispose();
});

describe("errors while showing", () => {
  const Rows = view(({ ask }) => (
    <ul>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => <li>{n() < 0 ? (undefined as any).missing : n()}</li>}
      </For>
    </ul>
  ));

  test("a list stays as it was, and is right again once the cause is gone", () => {
    const onError = vi.fn();
    const { app, root } = show(<Rows />, { onError });
    app.trySend(Set, { rows: [3, -1, 1, 2] });
    expect([root.textContent, onError.mock.calls.length]).toEqual(["12", 1]);
    app.trySend(Set, { rows: [2, 3, 1] });
    expect([root.textContent, onError.mock.calls.length]).toEqual(["231", 1]);
  });

  test("what was being built no longer follows the state", () => {
    let computed = 0;
    const Part = view(({ ask }) => (
      <div>
        <Show when={ask(Data).on}>
          <p>
            <i>{(computed++, ask(Data).n)}</i>
            {ask(Data).n === 0 ? (undefined as any).missing : "ok"}
          </p>
        </Show>
      </div>
    ));
    const { app, root } = show(<Part />, { onError: () => {} });
    app.trySend(Set, { on: true });
    expect(computed).toBe(1);
    app.trySend(Set, { n: 1 });
    app.trySend(Set, { on: false });
    expect(computed).toBe(1);
    app.trySend(Set, { on: true });
    expect(root.textContent).toBe("1ok");
  });

  test("a view that failed to be shown doesn't follow the state either", () => {
    let computed = 0;
    const Fails = view(({ ask }) => (
      <p>
        <i>{(computed++, ask(Data).n)}</i>
        {ask(Data).n + (undefined as any).missing}
      </p>
    ));
    const app = createApp({ root: Root });
    expect(() => mount(app, <Fails />, document.body)).toThrow(TypeError);
    const before = computed;
    app.trySend(Add);
    expect(computed).toBe(before);
    app.dispose();
  });

  test("an error in ref goes to onError, and the others are still called", () => {
    const onError = vi.fn();
    const second = vi.fn();
    show(
      <p>
        <i
          ref={() => {
            throw new Error("mistake");
          }}
        />
        <b ref={() => second()} />
      </p>,
      { onError },
    );
    expect([onError.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
  });
});

test("only what changed is updated, and nothing once removed", () => {
  const V = view(({ ask }) => (
    <div>
      <h1>Fixed</h1>
      <p>{ask(Data).text}</p>
      <button disabled={ask(Data).on}>Press</button>
    </div>
  ));
  const { app, root } = show(<V />);
  const changes = changesIn(root);
  app.trySend(Set, { text: "a" });
  expect(changes()).toEqual(["characterData"]);
  app.trySend(Set, { on: true });
  expect(changes()).toEqual(["attributes"]);
  app.trySend(Set, { rows: [] });
  expect(changes()).toEqual([]);
  cleanup();
  expect([root.isConnected, root.textContent]).toEqual([false, "FixedaPress"]);
});

test("nothing follows the state once its view is removed, even while the app goes on", () => {
  const V = view(({ ask }) => <p>{ask(Data).n}</p>);
  const app = createApp({ root: Root });
  const unmount = mount(app, <V />, document.body);
  const root = document.body.lastElementChild!;
  unmount();
  app.trySend(Add);
  expect([root.isConnected, root.textContent]).toEqual([false, "0"]);
  app.dispose();
});

test("fixed HTML is parsed only once, however many times it is shown", () => {
  const V = view(({ ask }) => (
    <ul>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => (
          <li>
            <b>Fixed</b>
            {n()}
          </li>
        )}
      </For>
    </ul>
  ));
  const { app, root } = show(<V />);
  app.trySend(Set, { rows: [] });
  const create = vi.spyOn(document, "createElement");
  app.trySend(Set, { rows: [1, 2, 3] });
  app.trySend(Set, { rows: [4, 5] });
  const parsed = create.mock.calls.filter(([name]) => name === "template").length;
  create.mockRestore();
  expect(root.textContent).toBe("Fixed4Fixed5");
  expect(parsed).toBeLessThanOrEqual(1);
});
