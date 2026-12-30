import { describe, expect, test } from "vitest";
import { call, end, event, lock, maybe, run, scenario, when, type End, type Start } from "../src/index.ts";
import { A, AddA, create, Go, Root, Stop } from "./counters.ts";
import { flush, reload } from "./helpers.ts";

describe("call", () => {
  const Next = event("Next");
  const childWith = (task: (args: undefined, signal: AbortSignal) => Promise<number>) =>
    scenario<{ asking: {}; working: {}; done: End<{ n: number }> }>("child", Root, "asking", {
      asking: () => [when(Next).do(($) => $.to("working"))],
      working: () => [
        run(task, undefined, {
          ok: ($, n) => $.send(AddA, n).to("done", { n }),
          fail: ($) => $.to("asking"),
          onRestore: "rerun",
        }),
      ],
      done: end,
    });
  const parentWith = (child: ReturnType<typeof childWith>) =>
    scenario<{ calling: {}; finished: { n: number }; stopped: {} }>("parent", Root, "calling", {
      calling: () => [
        lock(A),
        call(child, { done: ($, { n }) => $.to("finished", { n }) }),
        when(Stop).do(($) => $.to("stopped")),
      ],
      finished: () => [],
      stopped: () => [],
    });

  test("receives the exit's data and advances together with the caller", async () => {
    const child = childWith(async () => 3);
    const parent = parentWith(child);
    const app = create({ scenarios: [parent] });
    app.emit(Next);
    const before = app.history.length;
    await flush();
    expect(app.ask(parent)).toEqual({ step: "finished", data: { n: 3 } });
    expect(app.ask(A).n).toBe(3); // Not blocked by the caller's lock
    expect(app.history).toHaveLength(before + 1);
    expect(Object.keys(app.snapshot().scenarios)).toEqual(["parent"]);
  });

  test("when the caller leaves the step, the called scenario's task is aborted too", async () => {
    let signal!: AbortSignal;
    const child = childWith((_, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const parent = parentWith(child);
    const app = create({ scenarios: [parent] });
    app.emit(Next);
    app.emit(Stop);
    expect(signal.aborted).toBe(true);
    expect(app.ask(maybe(child))).toBeNull();
  });

  test("if a snapshot lacks the position of the called scenario, it starts from its entry", () => {
    const child = childWith(async () => 1);
    const parent = parentWith(child);
    const { stores } = create({ scenarios: [parent] }).snapshot();
    const app = create({
      scenarios: [parent],
      snapshot: { stores, scenarios: { parent: { step: "calling", data: {} } } },
    });
    expect(app.ask(child).step).toBe(child.start);
  });
});

describe("Start and input to call", () => {
  type Child = { asking: Start<{ name: string }>; done: End<{ reply: string }> };
  const child = scenario<Child>("child", Root, "asking", {
    asking: ({ name }) => [when(Go).do(($) => $.to("done", { reply: `Hello, ${name}` }))],
    done: end,
  });
  type Parent = { calling: {}; finished: { reply: string } };
  const parent = scenario<Parent>("parent", Root, "calling", {
    calling: () => [call(child, { name: "Sato" }, { done: ($, { reply }) => $.to("finished", { reply }) })],
    finished: () => [],
  });

  test("the entry receives the value passed, and it can be restored from saved data", () => {
    const first = create({ scenarios: [parent] });
    expect(first.ask(maybe(child))).toEqual({ step: "asking", data: { name: "Sato" } });
    const app = create({ scenarios: [parent], snapshot: reload(first.snapshot()) });
    app.emit(Go);
    expect(app.ask(parent)).toEqual({ step: "finished", data: { reply: "Hello, Sato" } });
  });
});
