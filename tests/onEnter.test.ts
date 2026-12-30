import { describe, expect, test, vi } from "vitest";
import { event, formatHistory, lock, onEnter, run, scenario, when } from "../src/index.ts";
import { A, AddA, AddB, B, create, Go, Hold, holder, Release, Root } from "./counters.ts";
import { flush, reload } from "./helpers.ts";

describe("onEnter and send", () => {
  type S = { idle: {}; adding: { n: number }; left: {} };
  const Leave = event("Leave");
  const adder = scenario<S>("adder", Root, "idle", {
    idle: () => [when(Go).do(($) => $.to("adding", { n: 5 }))],
    adding: ({ n }) => [onEnter(($) => $.send(AddB, n).send(AddA, n).to("idle")), when(Leave).do(($) => $.to("left"))],
    left: () => [],
  });

  test("moves on right away if nothing is locked", () => {
    const app = create({ scenarios: [holder, adder] });
    app.emit(Go);
    expect(app.ask(adder).step).toBe("idle");
    expect(app.ask(A).n).toBe(5);
    expect(app.history.at(-1)!.cause).toEqual({ type: "enter", name: "adding" });
  });

  test("waits until the lock is released, and never applies only part of it", () => {
    const app = create({ scenarios: [holder, adder] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(adder).step).toBe("adding");
    expect(app.ask(B).n).toBe(0);
    expect(formatHistory(app.history)).toContain("waiting: locked by holder");
    app.emit(Release);
    expect(app.ask(adder).step).toBe("idle");
    expect([app.ask(A).n, app.ask(B).n]).toEqual([5, 5]);
  });

  test("if saved while waiting, goes on waiting after a restore", () => {
    const first = create({ scenarios: [holder, adder] });
    first.emit(Hold);
    first.emit(Go);
    const snapshot = reload(first.snapshot());
    first.dispose();
    const app = create({ scenarios: [holder, adder], snapshot });
    expect(app.ask(adder).step).toBe("adding");
    app.emit(Release);
    expect([app.ask(adder).step, app.ask(A).n]).toEqual(["idle", 5]);
  });

  test("if the step is left while waiting, nothing is sent", () => {
    const app = create({ scenarios: [holder, adder] });
    app.emit(Hold);
    app.emit(Go);
    app.emit(Leave);
    app.emit(Release);
    expect([app.ask(adder).step, app.ask(A).n]).toEqual(["left", 0]);
  });

  test("if one that waited first takes the lock again, the later ones keep waiting", () => {
    const first = scenario<{ idle: {}; adding: {}; keeping: {} }>("first", Root, "idle", {
      idle: () => [when(Go).do(($) => $.to("adding"))],
      adding: () => [onEnter(($) => $.send(AddA, 1).to("keeping"))],
      keeping: () => [lock(A), when(Leave).do(($) => $.to("idle"))],
    });
    const second = scenario<{ idle: {}; adding: {} }>("second", Root, "idle", {
      idle: () => [when(Go).do(($) => $.to("adding"))],
      adding: () => [onEnter(($) => $.send(AddA, 10).to("idle"))],
    });
    const app = create({ scenarios: [holder, first, second] });
    app.emit(Hold);
    app.emit(Go);
    app.emit(Release);
    expect([app.ask(first).step, app.ask(second).step, app.ask(A).n]).toEqual(["keeping", "adding", 1]);
    app.emit(Leave);
    expect([app.ask(second).step, app.ask(A).n]).toEqual(["idle", 11]);
  });

  test("is not refused by its own lock", async () => {
    const own = scenario<{ working: {}; done: {} }>("own", Root, "working", {
      working: () => [
        lock(A),
        run(async () => 3, undefined, {
          ok: ($, n) => $.send(AddA, n).to("done"),
          fail: ($) => $.to("done"),
          onRestore: "rerun",
        }),
      ],
      done: () => [],
    });
    const app = create({ scenarios: [own] });
    await flush();
    expect(app.ask(A).n).toBe(3);
  });

  test("does not start the run of a step that is left right away", async () => {
    const task = vi.fn(async () => {});
    const passing = scenario<{ a: {}; b: {} }>("passing", Root, "a", {
      a: () => [
        run(task, undefined, { ok: ($) => $.to("b"), fail: ($) => $.to("b"), onRestore: "rerun" }),
        onEnter(($) => $.to("b")),
      ],
      b: () => [],
    });
    const app = create({ scenarios: [passing] });
    expect(app.ask(passing).step).toBe("b");
    expect(task).not.toHaveBeenCalled();
  });

  test("stops with an error if onEnter alone keeps going around", () => {
    const loop = scenario<{ a: {}; b: {} }>("loop", Root, "a", {
      a: () => [onEnter(($) => $.to("b"))],
      b: () => [onEnter(($) => $.to("a"))],
    });
    const onError = vi.fn();
    const app = create({ scenarios: [loop], onError });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(String(onError.mock.calls[0]![0])).toContain("without end");
    app.trySend(AddB, 1);
    expect(app.ask(B).n).toBe(1);
  });
});
