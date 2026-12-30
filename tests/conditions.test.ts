import { describe, expect, test, vi } from "vitest";
import { formatHistory, lock, run, scenario, store, unlocked, when } from "../src/index.ts";
import { A, AddA, AddB, B, create, Go, Hold, holder, Release, Root } from "./counters.ts";
import { reload } from "./helpers.ts";

describe("when(unlocked(..))", () => {
  const waiting = scenario<{ idle: {}; waiting: {} }>("waiting", Root, "idle", {
    idle: () => [when(Go).do(($) => $.to("waiting"))],
    waiting: () => [
      when(unlocked(A)).do(($) =>
        $.trySend(AddB, 1)
          .to("idle")
          .locked(($) => $.to("idle")),
      ),
    ],
  });

  test("waits until the lock is released, then runs just once", () => {
    const app = create({ scenarios: [holder, waiting] });
    app.emit(Hold);
    app.emit(Go);
    app.trySend(AddB, 10);
    expect(app.ask(waiting).step).toBe("waiting");
    app.emit(Release);
    expect(app.ask(waiting).step).toBe("idle");
    expect(app.ask(B).n).toBe(11);
    expect(app.history.at(-1)!.cause).toEqual({ type: "when", name: "unlocked(a)" });
    app.emit(Hold);
    app.emit(Release);
    expect(app.ask(B).n).toBe(11);
  });

  test("runs right away if it is already released on entering", () => {
    const app = create({ scenarios: [holder, waiting] });
    app.emit(Go);
    expect([app.ask(waiting).step, app.ask(B).n]).toEqual(["idle", 1]);
  });

  test("goes on waiting after a restore, and after resuming from the past", () => {
    const first = create({ scenarios: [holder, waiting] });
    first.emit(Hold);
    first.emit(Go);
    const at = first.history.at(-1)!.seq;
    const app = create({ scenarios: [holder, waiting], snapshot: reload(first.snapshot()) });
    expect(app.ask(waiting).step).toBe("waiting");
    app.emit(Release);
    expect(app.ask(waiting).step).toBe("idle");

    first.emit(Release);
    first.travel(at);
    first.resumeHere();
    expect(first.ask(waiting).step).toBe("waiting");
    first.emit(Release);
    expect(first.ask(waiting).step).toBe("idle");
  });

  test("also waits for a lock on the parent, and does not count its own lock", () => {
    const parent = scenario<{ idle: {}; holding: {} }>("holder", Root, "idle", {
      idle: () => [when(Hold).do(($) => $.to("holding"))],
      holding: () => [lock(Root), when(Release).do(($) => $.to("idle"))],
    });
    const app = create({ scenarios: [parent, waiting] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(waiting).step).toBe("waiting");

    const own = scenario<{ a: {}; b: {} }>("own", Root, "a", {
      a: () => [lock(A), when(unlocked(A)).do(($) => $.to("b"))],
      b: () => [],
    });
    expect(create({ scenarios: [own] }).ask(own).step).toBe("b");
  });

  test("a store that is nowhere in the app is an error", () => {
    const wrong = scenario<{ a: {} }>("wrong", Root, "a", {
      a: () => [when(unlocked(store("missing"))).do(($) => $.to("a"))],
    });
    expect(() => create({ scenarios: [wrong] })).toThrow('"missing" does not exist right now');
  });
});

describe("when(source, test)", () => {
  type S = { idle: {}; waiting: { goal: number }; done: { n: number } };
  const waits = scenario<S>("waits", Root, "idle", {
    idle: () => [when(Go).do(($) => $.to("waiting", { goal: 3 }))],
    waiting: ({ goal }) => [when(A, (a) => a.n >= goal).do(($, a) => $.to("done", { n: a.n }))],
    done: () => [],
  });

  test("runs just once when satisfied, with the value at that time", () => {
    const app = create({ scenarios: [waits] });
    app.emit(Go);
    app.trySend(AddA, 2);
    expect(app.ask(waits).step).toBe("waiting");
    app.trySend(AddA, 5);
    expect(app.ask(waits)).toEqual({ step: "done", data: { n: 7 } });
    expect(app.history.at(-1)!.cause).toEqual({ type: "when", name: "a" });
  });

  test("if already satisfied on entering, runs right away and does not start the same step's run", () => {
    const task = vi.fn(async () => {});
    const eager = scenario<{ a: {}; b: {} }>("eager", Root, "a", {
      a: () => [
        run(task, undefined, { ok: ($) => $.to("b"), fail: ($) => $.to("b"), onRestore: "rerun" }),
        when(A, (a) => a.n === 0).do(($) => $.to("b")),
      ],
      b: () => [],
    });
    expect(create({ scenarios: [eager] }).ask(eager).step).toBe("b");
    expect(task).not.toHaveBeenCalled();
  });

  test("goes on waiting after a restore and after resuming from the past", () => {
    const first = create({ scenarios: [waits] });
    first.emit(Go);
    const at = first.history.at(-1)!.seq;
    const app = create({ scenarios: [waits], snapshot: reload(first.snapshot()) });
    app.trySend(AddA, 3);
    expect(app.ask(waits).step).toBe("done");

    first.trySend(AddA, 3);
    first.travel(at);
    first.resumeHere();
    expect(first.ask(waits).step).toBe("waiting");
    first.trySend(AddA, 4);
    expect(first.ask(waits)).toEqual({ step: "done", data: { n: 4 } });
  });

  test("does not run once the step is left", () => {
    const leaves = scenario<{ a: {}; b: {} }>("leaves", Root, "a", {
      a: () => [when(Go).do(($) => $.to("b")), when(A, (a) => a.n > 0).do(($) => $.to("a"))],
      b: () => [],
    });
    const app = create({ scenarios: [leaves] });
    app.emit(Go);
    app.trySend(AddA, 1);
    expect(app.ask(leaves).step).toBe("b");
  });

  test("does not run if satisfied only partway through a commit", () => {
    const pulse = scenario<{ a: {}; b: {} }>("pulse", Root, "a", {
      a: () => [
        when(Go).do(($) =>
          $.trySend(AddA, 3)
            .trySend(AddA, -3)
            .to("b")
            .locked(($) => $.to("b")),
        ),
      ],
      b: () => [],
    });
    const watch = scenario<{ a: {}; b: {} }>("watch", Root, "a", {
      a: () => [when(A, (a) => a.n === 3).do(($) => $.to("b"))],
      b: () => [],
    });
    const app = create({ scenarios: [pulse, watch] });
    app.emit(Go);
    expect([app.ask(pulse).step, app.ask(watch).step]).toEqual(["b", "a"]);
  });

  test("if it stops being satisfied while send waits for a lock, does not run until it is satisfied again", () => {
    const sends = scenario<{ a: {}; b: {} }>("sends", Root, "a", {
      a: () => [when(B, (b) => b.n === 1).do(($, b) => $.send(AddA, b.n).to("b"))],
      b: () => [],
    });
    const app = create({ scenarios: [holder, sends] });
    app.emit(Hold);
    app.trySend(AddB, 1);
    expect(app.ask(sends).step).toBe("a");
    expect(formatHistory(app.history)).toContain("waiting: locked by holder");
    app.trySend(AddB, 1);
    app.emit(Release);
    expect([app.ask(sends).step, app.ask(A).n]).toEqual(["a", 0]);
    app.trySend(AddB, -1);
    expect([app.ask(sends).step, app.ask(A).n]).toEqual(["b", 1]);
  });

  test("an error inside a condition is reported just once, and everything else keeps working", () => {
    const onError = vi.fn();
    const broken = scenario<{ a: {}; b: {} }>("broken", Root, "a", {
      a: () => [
        when(A, (a) => {
          if (a.n < 2) throw new Error("Mistake in the condition");
          return true;
        }).do(($) => $.to("b")),
      ],
      b: () => [],
    });
    const app = create({ scenarios: [broken], onError });
    app.trySend(AddA, 1);
    expect(onError).toHaveBeenCalledTimes(1);
    app.trySend(AddA, 1);
    expect(app.ask(broken).step).toBe("b");
  });

  test("stops with an error if conditions that always hold keep moving between each other", () => {
    const onError = vi.fn();
    const loop = scenario<{ a: {}; b: {} }>("loop", Root, "a", {
      a: () => [when(A, () => true).do(($) => $.to("b"))],
      b: () => [when(A, () => true).do(($) => $.to("a"))],
    });
    create({ scenarios: [loop], onError });
    expect(String(onError.mock.calls[0]![0])).toContain("without end");
  });
});
