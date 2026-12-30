import { describe, expect, test, vi } from "vitest";
import { command, event, isLocked, lock, maybe, own, query, scenario, store, when, type Start } from "../src/index.ts";
import { A, create, Go, Root, Stop } from "./counters.ts";
import { reload } from "./helpers.ts";

const Detail = store("detail", { state: { n: 0 } });
const Form = store("form", { state: { n: 0 }, children: [Detail] });
const AddForm = command("AddForm", Form, (s, n: number) => {
  s.n += n;
});
const Back = event("Back");

describe("own", () => {
  const flow = scenario<{ idle: {}; open: { n: number } }>("flow", Root, "idle", {
    idle: () => [when(Go).do(($) => $.to("open", { n: 5 }))],
    open: ({ n }) => [own(Form, { n }), when(Go).do(($) => $.to("open", { n: 0 })), when(Stop).do(($) => $.to("idle"))],
  });

  test("exists only during the step, and is recreated on entering again", () => {
    const app = create({ scenarios: [flow] });
    expect(() => app.ask(Form)).toThrow("does not exist right now");
    const seen: unknown[] = [];
    app.subscribe(maybe(Form), (v) => seen.push(v));
    app.emit(Go);
    app.trySend(AddForm, 1);
    expect(app.ask(Detail)).toEqual({ n: 0 });
    app.emit(Go);
    app.emit(Stop);
    expect(seen).toEqual([{ n: 5 }, { n: 6 }, { n: 0 }, null]);
    expect(Object.keys(app.snapshot().stores)).toEqual(["root", "root/a", "root/b"]);
  });

  test("a command that arrives after it is gone is refused and recorded in the history", () => {
    const app = create({ scenarios: [flow] });
    app.emit(Go);
    app.emit(Stop);
    app.trySend(AddForm, 1);
    expect(app.history.at(-1)!.blocked).toEqual({ reason: "inactive" });
  });

  test("a command to a store that was never placed anywhere is an error", () => {
    const Unknown = store("unknown", { state: { n: 0 } });
    const Touch = command("Touch", Unknown, () => {});
    expect(() => create({ scenarios: [flow] }).trySend(Touch)).toThrow("unknown");
  });

  test("the dependencies of a query follow stores as they come and go", () => {
    const value = query(Root, (_, ask) => ask(maybe(Form))?.n ?? -1);
    const app = create({ scenarios: [flow] });
    const seen: number[] = [];
    app.subscribe(value, (v) => seen.push(v));
    app.emit(Go);
    app.trySend(AddForm, 1);
    app.emit(Stop);
    expect(seen).toEqual([5, 6, -1]);
  });
});

describe("during", () => {
  type Flow = { idle: {}; one: { n: number }; two: { n: number }; three: {} };
  const enter = vi.fn();
  const flow = scenario<Flow>("flow", Root, "idle", ({ during }) => ({
    idle: () => [when(Go).do(($) => $.to("one", { n: 1 }))],
    ...during(({ n }) => [lock(A), own(Form, { n: n * 10 }), when(Stop).do(($) => $.to("idle"))], {
      one: ({ n }) => (enter(), [when(Go).do(($) => $.to("two", { n: n + 1 }))]),
      two: ({ n }) => [when(Go).do(($) => $.to("three")), when(Back).do(($) => $.to("one", { n: n + 1 }))],
    }),
    three: () => [own(Form), when(Back).do(($) => $.to("one", { n: 5 }))],
  }));

  test("keeps stores and locks while moving within the group", () => {
    const app = create({ scenarios: [flow] });
    app.emit(Go);
    app.trySend(AddForm, 1);
    expect(app.ask(Form).n).toBe(11);
    app.emit(Go);
    expect(app.ask(flow).step).toBe("two");
    expect(app.ask(Form).n).toBe(11);
    expect(app.ask(isLocked(A))).toBe(true);
    app.emit(Back);
    expect(app.ask(Form).n).toBe(11);
  });

  test("cleans up on leaving the group, and recreates on entering again", () => {
    const app = create({ scenarios: [flow] });
    app.emit(Go);
    app.trySend(AddForm, 1);
    app.emit(Go);
    app.emit(Go); // three places the same store separately from the group
    expect(app.ask(Form).n).toBe(0);
    expect(app.ask(isLocked(A))).toBe(false);
    app.emit(Back);
    expect(app.ask(Form).n).toBe(50);
  });

  test("recreates even within the group when the key changes", () => {
    const Open = event<number>("Open");
    const keyed = scenario<{ at: Start<{ id?: number }> }>("keyed", Root, "at", ({ during }) => ({
      ...during(({ id = 0 }) => [own(Form, { n: id * 10 }, { key: id })], {
        at: () => [when(Open).do(($, id) => $.to("at", { id }))],
      }),
    }));
    const app = create({ scenarios: [keyed] });
    app.emit(Open, 1);
    app.trySend(AddForm, 1);
    app.emit(Open, 1);
    expect(app.ask(Form).n).toBe(11);
    app.emit(Open, 2);
    expect(app.ask(Form).n).toBe(20);
  });

  test("shared handlers work in every step", () => {
    for (const steps of [1, 2]) {
      const app = create({ scenarios: [flow] });
      for (let i = 0; i < steps; i++) app.emit(Go);
      app.emit(Stop);
      expect(app.ask(flow).step).toBe("idle");
      expect(app.ask(maybe(Form))).toBeNull();
    }
  });

  test("the group's store is kept after restoring state saved partway through", () => {
    const first = create({ scenarios: [flow] });
    first.emit(Go);
    first.trySend(AddForm, 1);
    const app = create({ scenarios: [flow], snapshot: reload(first.snapshot()) });
    app.emit(Go);
    expect(app.ask(Form).n).toBe(11);
  });
});
