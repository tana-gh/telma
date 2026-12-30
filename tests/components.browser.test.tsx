import { describe, expect, test, vi } from "vitest";
import { createApp } from "telmajs";
import { For, Show, view, type Children, type Rendered } from "telmajs/dom";
import { mount } from "./mount.ts";
import { Add, AddPressed, Data, double, Root, Set, show, visible } from "./views.ts";

describe("wrapper components and series", () => {
  const Card = view<{ title: string; children: Children; footer?: Children }>((_, { title, children, footer }) => (
    <section>
      <h2>{title}</h2>
      {children}
      <Show when={footer}>
        <footer>{footer}</footer>
      </Show>
    </section>
  ));

  test("children follow the state of where they were written, and slots are optional", () => {
    const V = view(({ ask, emit }) => (
      <div>
        <Card title="A" footer={<button onClick={() => emit(AddPressed)}>Add</button>}>
          Total {ask(double)}
          <i>{ask(Data).n}</i>
        </Card>
        <Card title="B">Text</Card>
        <Card title="C" footer="End">
          {null}
        </Card>
      </div>
    ));
    const { root } = show(<V />);
    root.querySelector("button")!.click();
    expect(visible(root)).toBe(
      "<section><h2>A</h2>Total 2<i>1</i><footer><button>Add</button></footer></section>" +
        "<section><h2>B</h2>Text</section>" +
        "<section><h2>C</h2><footer>End</footer></section>",
    );
  });

  test("children are created only when shown, and their subscriptions end when removed", () => {
    const created = vi.fn();
    const Inner = view(({ ask }) => (created(), (<b>{ask(Data).n}</b>)));
    const Fold = view<{ children: Children }>(({ ask }, { children }) => <Show when={ask(Data).on}>{children}</Show>);
    const V = view(() => (
      <div>
        <Fold>
          <Inner />
          after
        </Fold>
      </div>
    ));
    const { app, root } = show(<V />);
    expect(created).not.toHaveBeenCalled();
    app.trySend(Set, { on: true });
    app.trySend(Add);
    expect(root.textContent).toBe("1after");
    app.trySend(Set, { on: false });
    expect(root.textContent).toBe("");
    app.trySend(Set, { on: true });
    expect(root.textContent).toBe("1after");
    expect(created).toHaveBeenCalledTimes(2);
  });

  test("placing the same children twice creates them separately", () => {
    const Twice = view<{ children: Children }>((_, { children }) => (
      <>
        {children}
        {children}
      </>
    ));
    const V = view(({ ask }) => (
      <div>
        <Twice>
          <b>{ask(Data).n}</b>
        </Twice>
      </div>
    ));
    const { app, root } = show(<V />);
    app.trySend(Add);
    expect(visible(root)).toBe("<b>1</b><b>1</b>");
  });

  test("with a function as the child, a component can pass values", () => {
    const Give = view<{ children: (n: () => number) => Rendered }>(({ ask }, { children }) => (
      <Show when={ask(Data).n}>{children}</Show>
    ));
    const V = view(() => (
      <div>
        <Give>{(n) => <b>{n()}</b>}</Give>
      </div>
    ));
    const { app, root } = show(<V />);
    app.trySend(Add);
    app.trySend(Add);
    expect(visible(root)).toBe("<b>2</b>");
  });

  test("reordering and removal are correct when rows of For are series whose size changes", () => {
    const Rows = view(({ ask }) => (
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => (
          <>
            <Show when={ask(Data).on}>
              <i>[</i>
            </Show>
            {n()}
            <Show when={ask(Data).on && n() % 2 === 1}>
              <Show when={ask(Data).text}>{(text) => <b>{text()}</b>}</Show>
            </Show>
          </>
        )}
      </For>
    ));
    const V = view(({ ask }) => (
      <div>
        before
        <Show when={ask(Data).n < 3}>
          <Rows />
        </Show>
        after
      </div>
    ));
    const { app, root } = show(<V />);
    const permutations = [[1, 2, 3], [3, 1, 2], [2, 3, 1, 4], [4], [], [5, 4, 1], [1, 5]];
    for (const on of [false, true, false, true]) {
      for (const text of ["", "x", "y"]) {
        app.trySend(Set, { on, text });
        for (const rows of permutations) {
          app.trySend(Set, { rows });
          const expected = rows.map((n) => (on ? `[${n}${n % 2 === 1 ? text : ""}` : `${n}`));
          expect(root.textContent).toBe(`before${expected.join("")}after`);
        }
      }
    }
    app.trySend(Set, { n: 3 });
    expect(visible(root)).toBe("beforeafter");
    expect(root.childNodes).toHaveLength(import.meta.env.FROM_SERVER ? 4 : 3); // No markers are left either
  });

  test("a view with a series at its root leaves nothing behind when removed", () => {
    const V = view(({ ask }) => (
      <>
        <Show when={ask(Data).on}>
          <p>on</p>
        </Show>
        text
      </>
    ));
    const app = createApp({ root: Root });
    const target = document.createElement("div");
    document.body.append(target);
    const unmount = mount(app, <V />, target);
    app.trySend(Set, { on: true });
    expect(target.textContent).toBe("ontext");
    unmount();
    expect(target.childNodes).toHaveLength(0);
    app.dispose();
    target.remove();
  });

  test("for an element returned from a function call, says where to put it", () => {
    const make = () => <p />;
    const V = view(() => <div>{make()}</div>);
    expect(() => show(<V />)).toThrow("Use Show or Switch");
  });
});
