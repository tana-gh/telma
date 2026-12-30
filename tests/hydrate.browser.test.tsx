import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import {
  bind,
  command,
  createApp,
  editable,
  event,
  run,
  scenario,
  secret,
  service,
  store,
  when,
  type Snapshot,
} from "telmajs";
import { For, hydrate, serverState, Show, Switch, view, type Rendered } from "telmajs/dom";
import { hot } from "telmajs/dom/internal";
import { createServerApp } from "telmajs/server";

const Data = store("data", {
  state: { text: "one", on: false, open: false, pick: "a", kind: "x", password: secret("pw"), rows: ["a", "b"] },
});
type State = typeof Data.initial;
const Change = command("Change", Data, (s, change: Partial<State>) => {
  Object.assign(s, change);
});
const Changed = event<Partial<State>>("Changed");
type Mode = { ready: {}; closed: {} };
const mode = scenario<Mode>("mode", Data, "ready", {
  ready: () => [editable(Data), when(Changed).do(($, change) => $.sendOrSkip(Change, change))],
  closed: () => [],
});

let cleanup = () => {};
afterEach(() => (cleanup(), vi.restoreAllMocks()));

/** Puts the page from the server in the document. start does what the browser does at startup. */
function receive(create: () => Rendered, change: Partial<State> = {}, surround = (html: string) => html) {
  const server = createServerApp({ root: Data, scenarios: [mode] });
  server.trySend(Change, change);
  const { html, state } = server.finish(create());
  const target = document.createElement("div");
  target.innerHTML = surround(html);
  document.body.append(target);
  target.insertAdjacentHTML("afterend", state);
  const holder = target.nextSibling as HTMLElement;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const nodes = [...target.querySelectorAll("*")];
  cleanup = () => (target.remove(), holder.remove());
  const start = (snapshot: Snapshot | undefined = serverState()) => {
    const app = createApp({ root: Data, scenarios: [mode], snapshot });
    const unmount = hydrate(app, create(), target);
    cleanup = () => (unmount(), app.dispose(), target.remove(), holder.remove());
    return { app, unmount, isKept: () => nodes.every((node) => target.contains(node)) };
  };
  return {
    html,
    target,
    start,
    warn,
    find: <E extends Element>(selector: string) => target.querySelector<E>(selector)!,
  };
}

const Page = view(({ ask, emit }) => (
  <main>
    <h1>{ask(Data).text}</h1>
    <ul>
      <For each={ask(Data).rows} key={(row) => row}>
        {(row) => <>{row()}</>}
      </For>
    </ul>
    <Show when={ask(Data).on}>
      <p>on</p>
    </Show>
    <button onClick={() => emit(Changed, { text: `${ask(Data).text}!`, on: true, rows: ["b", "c", "a"] })}>Go</button>
  </main>
));

test("uses the elements from the server as they are, and follows changes afterwards", () => {
  const { target, start, warn, find } = receive(
    () => <Page />,
    { rows: ["a", "", "b"] },
    (html) => `\n  ${html}\n`,
  );
  expect(target.textContent!.trim()).toBe("oneabGo");
  const { unmount, isKept } = start();
  expect([isKept(), warn.mock.calls.length]).toEqual([true, 0]);
  find<HTMLElement>("button").click();
  expect(target.textContent).toBe("one!bcaonGo");
  unmount();
  expect(target.childNodes).toHaveLength(0);
});

test("without HTML from the server, does the same as mount", () => {
  const target = document.createElement("div");
  document.body.append(target);
  cleanup = () => target.remove();
  const warn = vi.spyOn(console, "warn");
  expect(serverState()).toBeUndefined();
  const app = createApp({ root: Data, scenarios: [mode], snapshot: serverState() });
  hydrate(app, <Page />, target);
  expect([target.textContent, warn.mock.calls.length]).toEqual(["oneabGo", 0]);
  app.dispose();
});

describe("what the user did before startup", () => {
  const Form = view(({ ask, emit }) => (
    <form>
      <input id="bound" value={bind(Data, "text")} />
      <textarea value={ask(Data).text} onInput={(e) => emit(Changed, { text: e.currentTarget.value })} />
      <input id="on" type="checkbox" checked={bind(Data, "on")} />
      <select value={bind(Data, "pick")}>
        <option value="a">A</option>
        <option>b</option>
      </select>
      <For each={["x", "y"]} key={(kind) => kind}>
        {(kind) => (
          <input
            type="radio"
            name="kind"
            value={kind()}
            checked={ask(Data).kind === kind()}
            onChange={() => emit(Changed, { kind: kind() })}
          />
        )}
      </For>
      <details open={ask(Data).open} onToggle={(e) => emit(Changed, { open: e.currentTarget.open })}>
        <summary>More</summary>
      </details>
    </form>
  ));

  test("the values in the state are in the HTML, and nothing is sent if nothing was done", () => {
    const { find, start } = receive(() => <Form />, { text: "\n<a>\n", on: true, pick: "b", kind: "y", open: true });
    const values = () => [
      find<HTMLTextAreaElement>("textarea").value,
      find<HTMLInputElement>("#on").checked,
      find<HTMLSelectElement>("select").value,
      find<HTMLInputElement>("[value=y]").checked,
      find<HTMLDetailsElement>("details").open,
    ];
    expect(values()).toEqual(["\n<a>\n", true, "b", true, true]);
    const { app } = start();
    expect(values()).toEqual(["\n<a>\n", true, "b", true, true]);
    expect(app.history).toHaveLength(1);
  });

  test("goes through scenarios as input", async () => {
    const { find, start } = receive(() => <Form />);
    find<HTMLInputElement>("#bound").value = "typed";
    find<HTMLElement>("#on").click();
    find<HTMLSelectElement>("select").value = "b";
    find<HTMLElement>("[value=y]").click();
    find<HTMLDetailsElement>("details").open = true;
    const { app } = start();
    await vi.waitFor(() => expect(app.ask(Data).open).toBe(true));
    expect(app.ask(Data)).toMatchObject({ text: "typed", on: true, pick: "b", kind: "y" });
    expect(find<HTMLTextAreaElement>("textarea").value).toBe("typed");
    expect(find<HTMLInputElement>("[value=y]").checked).toBe(true);
  });

  test("the focus isn't taken away, and otherwise autofocus works", () => {
    const V = () => (
      <p>
        <input id="a" />
        <input id="b" autofocus />
      </p>
    );
    const first = receive(V);
    first.find<HTMLElement>("#a").focus();
    first.start();
    expect(document.activeElement!.id).toBe("a");
    cleanup();
    receive(V).start();
    expect(document.activeElement!.id).toBe("b");
  });
});

test("input is readonly only while it isn't accepted, before and after startup", async () => {
  const V = view(() => (
    <p>
      <input value={bind(Data, "text")} />
      <input value={bind(Data, "text")} readonly />
    </p>
  ));
  const server = createServerApp({ root: Data }); // No scenario allows input
  const { html } = server.finish(<V />);
  const { target, start } = receive(() => <V />);
  target.innerHTML = html;
  const [free, fixed] = target.querySelectorAll("input");
  expect([free!.readOnly, fixed!.readOnly]).toEqual([true, true]);
  start();
  expect([free!.readOnly, fixed!.readOnly]).toEqual([false, true]);
  await userEvent.type(free!, "{End}2");
  expect(fixed!.value).toBe("one2");
});

test("secret values aren't in the HTML", () => {
  const V = view(({ ask }) => <input type="password" value={ask(Data).password} />);
  const { html, start, warn } = receive(() => <V />);
  expect(html).not.toContain("pw");
  start();
  expect(warn).not.toHaveBeenCalled();
});

test("SVG, spread attributes, class, ref and a dialog are taken over too", () => {
  const given = { title: "t", children: <b>child</b> };
  const V = view(({ ask }) => <section {...given} class={["a", () => ask(Data).text]}></section>);
  const Drawing = view(({ ask }) => (
    <svg viewBox="0 0 1 1">
      <g>
        <linearGradient id="g" />
        <text>{ask(Data).text}</text>
      </g>
    </svg>
  ));
  const seen: Element[] = [];
  const All = () => (
    <div ref={(element) => void seen.push(element)}>
      &copy;
      <V />
      <Drawing />
      <dialog modal>Hi</dialog>
    </div>
  );
  const { start, find, warn, target } = receive(All);
  expect(find<HTMLDialogElement>("dialog").open).toBe(false);
  const { isKept, app } = start();
  expect([isKept(), warn.mock.calls.length, seen]).toEqual([true, 0, [target.firstChild]]);
  expect(find<HTMLDialogElement>("dialog").matches(":modal")).toBe(true);
  app.trySend(Change, { text: "two" });
  expect([find("section").className, find("section").textContent, find("text").textContent]).toEqual([
    "a two",
    "child",
    "two",
  ]);
  expect(target.textContent).toContain("©");
});

describe("HTML that doesn't match", () => {
  const Steps = view(({ ask }) => (
    <Switch on={ask(mode)}>
      {{ ready: () => <p class="ready">Ready</p>, closed: () => <p class="closed">Closed</p> }}
    </Switch>
  ));
  const Row = view(() => (
    <tr>
      <td>1</td>
    </tr>
  ));

  test("builds anew and warns if the state differs, even if the elements have the same names", () => {
    const { start, target, warn } = receive(() => <Steps />);
    const { isKept } = start({ stores: {}, scenarios: { mode: { step: "closed", data: {} } } });
    expect([target.textContent, isKept(), warn.mock.calls.length]).toEqual(["Closed", false, 1]);
  });

  test("builds anew if the browser changed the structure", () => {
    const { start, target, warn } = receive(() => (
      <table>
        <Row />
      </table>
    ));
    start();
    expect([target.innerHTML.replace(/<!--.*?-->/g, ""), warn.mock.calls.length]).toEqual([
      "<table><tr><td>1</td></tr></table>",
      1,
    ]);
  });

  test("a different number of rows, or something missing", () => {
    for (const change of [{ rows: ["a"] }, { rows: ["a", "b", "c"] }, { on: true }]) {
      const { start, target, warn } = receive(() => <Page />);
      const snapshot = serverState()!;
      start({ ...snapshot, stores: { data: { ...(snapshot.stores.data as State), ...change } } });
      const expected = `one${(change.rows ?? ["a", "b"]).join("")}${change.on ? "on" : ""}Go`;
      expect([target.textContent, warn.mock.calls.length]).toEqual([expected, 1]);
      cleanup();
      vi.restoreAllMocks();
    }
  });

  test("differences in text and attributes alone are corrected without a warning", () => {
    const { start, target, warn } = receive(() => <Page />);
    const snapshot = serverState()!;
    const { isKept } = start({ ...snapshot, stores: { data: { ...(snapshot.stores.data as State), text: "two" } } });
    expect([target.textContent, isKept(), warn.mock.calls.length]).toEqual(["twoabGo", true, 0]);
  });

  test("other errors are thrown as they are", () => {
    const target = document.createElement("div");
    target.innerHTML = "<p>x</p>";
    const app = createApp({ root: Data, scenarios: [mode] });
    expect(() => hydrate(app, <Page />, target)).toThrow("Add the target element to the document");
    document.body.append(target);
    const Throws = view(({ ask }) => <p>{(ask(Data) as any).missing.value}</p>);
    expect(() => hydrate(app, <Throws />, target)).toThrow(TypeError);
    // Later mounts aren't affected.
    const other = document.createElement("div");
    document.body.append(other);
    hydrate(app, <Page />, other);
    expect(other.textContent).toBe("oneabGo");
    app.dispose();
    target.remove();
    other.remove();
  });
});

test("views can be replaced during development after taking over", () => {
  const data = {};
  const context = { data, invalidate: vi.fn() };
  const V1 = view(({ ask }) => <b>1 {ask(Data).text}</b>);
  const All = () => (
    <p>
      <V1 />
      <i>end</i>
    </p>
  );
  const page = receive(All); // The server has no part in replacement
  hot(context, { V: V1 }, ["V"]);
  const { isKept } = page.start();
  expect([isKept(), page.warn.mock.calls.length]).toEqual([true, 0]);
  hot(context, { V: view(({ ask }) => <b>2 {ask(Data).text}</b>) }, ["V"]);
  expect(page.target.textContent).toBe("2 oneend");
});

test("attributes that are already right are not set again, which would load an <iframe> twice", async () => {
  const Frame = view(({ ask }) => (
    <div class={["box", { on: ask(Data).on }]} aria-hidden={ask(Data).on}>
      <iframe title="Frame" src={`about:blank?${ask(Data).pick}`} />
    </div>
  ));
  const { target, start, find } = receive(() => <Frame />);
  const observer = new MutationObserver(() => {});
  observer.observe(target, { subtree: true, attributes: true });
  const { app, isKept } = start();
  expect(observer.takeRecords().map((record) => record.attributeName)).toEqual([]);
  expect(isKept()).toBe(true);
  app.trySend(Change, { pick: "b" });
  expect(find("iframe").getAttribute("src")).toBe("about:blank?b");
});

test.each([
  ["is taken over as it is if the browser runs it", "rerun", true, 0],
  ["is built anew, saying why, if the scenario moves on at once", "elsewhere", false, 1],
] as const)("a page sent while a service was left to the browser %s", async (_, onRestore, isKept, warnings) => {
  type Load = { loading: {}; ready: {} };
  const load = scenario<Load>("load", Data, "loading", {
    loading: () => [
      run(
        service("load", async () => {}, { onServer: "skip" }),
        undefined,
        {
          ok: ($) => $.to("ready"),
          fail: ($) => $.to("ready"),
          onRestore: onRestore === "rerun" ? onRestore : ($) => $.to("ready"),
        },
      ),
    ],
    ready: () => [],
  });
  const LoadView = view(({ ask }) => (
    <main>
      <input />
      <Show when={ask(load).step === "loading"}>
        <p>Loading…</p>
      </Show>
    </main>
  ));
  const { html, state } = createServerApp({ root: Data, scenarios: [load] }).finish(<LoadView />);
  expect(html).toContain("Loading…");
  const target = document.createElement("div");
  target.innerHTML = html;
  document.body.append(target);
  target.insertAdjacentHTML("afterend", state);
  const holder = target.nextSibling as HTMLElement;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const input = target.querySelector("input");

  const app = createApp({ root: Data, scenarios: [load], snapshot: serverState() });
  const unmount = hydrate(app, <LoadView />, target);
  cleanup = () => (unmount(), app.dispose(), target.remove(), holder.remove());
  await vi.waitFor(() => expect(target.textContent).toBe(""));
  expect(app.ask(load).step).toBe("ready");
  expect(target.querySelector("input") === input).toBe(isKept);
  expect(warn).toHaveBeenCalledTimes(warnings);
  if (warnings) expect(warn.mock.calls[0]![0]).toContain("no scenario moves on as soon as it is restored");
});
