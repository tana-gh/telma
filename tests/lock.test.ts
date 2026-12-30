import { afterEach, describe, expect, test, vi } from "vitest";
import {
  call,
  command,
  end,
  event,
  formatHistory,
  isLocked,
  lock,
  own,
  query,
  run,
  scenario,
  store,
  when,
  type End,
  type Store,
} from "../src/index.ts";
import { A, AddA, AddB, B, create, Go, Hold, holder, Release, Root, Stop } from "./counters.ts";
import { flush, reload } from "./helpers.ts";

const Late = event("Late");

describe("lock", () => {
  const Stop = event("Stop");
  const holder = (name: string, target: Store<any> = A) =>
    scenario<{ idle: {}; holding: {} }>(name, Root, "idle", {
      idle: () => [when(Go).do(($) => $.to("holding"))],
      holding: () => [
        lock(target),
        when(Go).do(($) =>
          $.trySend(AddA, 10)
            .stay()
            .locked(($) => $.to("idle")),
        ),
        when(Stop).do(($) => $.to("idle")),
      ],
    });

  test("commands from outside are refused and recorded in the history, while the lock holder's own go through", () => {
    const app = create({ scenarios: [holder("holder")] });
    app.emit(Go);
    app.trySend(AddA, 1);
    expect(app.ask(A).n).toBe(0);
    expect(app.history.at(-1)).toMatchObject({
      blocked: { reason: "locked", by: "holder" },
      messages: [],
      changed: [],
    });
    app.trySend(AddB, 1);
    expect(app.ask(B).n).toBe(1);
    app.emit(Go);
    expect(app.ask(A).n).toBe(10);
    app.emit(Stop);
    app.trySend(AddA, 1);
    expect(app.ask(A).n).toBe(11);
  });

  test("a lock on a parent also refuses commands to its children", () => {
    const app = create({ scenarios: [holder("holder", Root)] });
    app.emit(Go);
    app.trySend(AddB, 1);
    expect(app.ask(B).n).toBe(0);
  });

  test("a lock that overlaps with another scenario's is an error", () => {
    const app = create({ scenarios: [holder("one"), holder("two", Root)] });
    expect(() => app.emit(Go)).toThrow("at the same time");
    expect(app.ask(isLocked(A))).toBe(false);
  });

  test("stores outside the scope cannot be locked", () => {
    const outside = scenario<{ idle: {} }>("outside", A, "idle", { idle: () => [lock(B)] });
    expect(() => create({ scenarios: [outside] })).toThrow("outside");
  });

  test("whether something is locked can be subscribed to, and read from queries", () => {
    const canAdd = query(A, (_, ask) => !ask(isLocked(A)));
    const app = create({ scenarios: [holder("holder")] });
    const seen: boolean[] = [];
    app.subscribe(isLocked(A), (v) => seen.push(v));
    app.subscribe(canAdd, (v) => seen.push(v));
    app.emit(Go);
    app.emit(Stop);
    expect(seen).toEqual([true, false, false, true]);
  });
});

describe("$.trySend().locked()", () => {
  type S = { idle: {}; applied: {}; rejected: { a: number } };
  const worker = scenario<S>("worker", Root, "idle", {
    idle: () => [
      when(Go).do(($) =>
        $.trySend(AddB, 1)
          .trySend(AddA, 1)
          .trySend(AddB, 1)
          .emit(Late)
          .to("applied")
          .locked(($) => $.to("rejected", { a: $.ask(B).n })),
      ),
    ],
    applied: () => [],
    rejected: () => [],
  });

  test("locked does not run if nothing is refused", () => {
    const app = create({ scenarios: [holder, worker] });
    app.emit(Go);
    expect(app.ask(worker).step).toBe("applied");
    expect([app.ask(A).n, app.ask(B).n]).toEqual([1, 2]);
    expect(app.history.at(-1)!.blocked).toBeNull();
  });

  test("when refused, undoes everything the handler changed and goes on to locked", () => {
    const app = create({ scenarios: [holder, worker] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(worker)).toEqual({ step: "rejected", data: { a: 0 } });
    expect([app.ask(A).n, app.ask(B).n]).toEqual([0, 0]);
    expect(app.history.at(-1)).toMatchObject({
      cause: { type: "emit", name: "Go" },
      messages: [{ name: "Go" }],
      moves: [{ scenario: "worker", from: "idle", to: "rejected" }],
      blocked: { reason: "locked", by: "holder" },
    });
    expect(formatHistory(app.history)).toContain("refused: locked by holder");
  });

  test("what another scenario changed on the same event is not undone", () => {
    const other = scenario<{ idle: {} }>("other", Root, "idle", {
      idle: () => [
        when(Go).do(($) =>
          $.trySend(AddB, 10)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
    });
    for (const scenarios of [
      [holder, other, worker],
      [holder, worker, other],
    ]) {
      const app = create({ scenarios });
      app.emit(Hold);
      app.emit(Go);
      expect(app.ask(B).n).toBe(10);
      expect(app.ask(worker).step).toBe("rejected");
    }
  });

  test("if a trySend inside locked is refused too, its changes are undone as well", () => {
    const nested = scenario<{ idle: {}; gone: { b: number } }>("nested", Root, "idle", {
      idle: () => [
        when(Go).do(($) =>
          $.trySend(AddA, 1)
            .stay()
            .locked(($) =>
              $.trySend(AddB, 1)
                .trySend(AddA, 1)
                .stay()
                .locked(($) => $.to("gone", { b: $.ask(B).n })),
            ),
        ),
      ],
      gone: () => [],
    });
    const app = create({ scenarios: [holder, nested] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(nested)).toEqual({ step: "gone", data: { b: 0 } });
    expect(app.ask(B).n).toBe(0);
  });

  test("moves and events from before trySend are undone too", () => {
    const early = scenario<S>("early", Root, "idle", {
      idle: () => [
        when(Go).do(($) => {
          $.emit(Late).to("applied");
          return $.trySend(AddA, 1)
            .stay()
            .locked(($) => $.to("rejected", { a: 0 }));
        }),
      ],
      applied: () => [],
      rejected: () => [],
    });
    const app = create({ scenarios: [holder, early] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(early).step).toBe("rejected");
    expect(app.history.at(-1)!.messages.map((m) => m.name)).toEqual(["Go"]);
  });

  test("even if locked is left out by ignoring the types, nothing after the refusal runs", () => {
    const untyped = scenario<S>("untyped", Root, "idle", {
      idle: () => [when(Go).do(($) => $.trySend(AddA, 1).trySend(AddB, 1).emit(Late).to("applied") as any)],
      applied: () => [],
      rejected: () => [],
    });
    const app = create({ scenarios: [holder, untyped] });
    app.emit(Hold);
    app.emit(Go);
    expect([app.ask(untyped).step, app.ask(B).n]).toEqual(["idle", 0]);
    expect(app.history.at(-1)!.messages.map((m) => m.name)).toEqual(["Go"]);
  });

  test("also refused by a lock taken earlier in the same commit", () => {
    const starter = scenario<{ idle: {} }>("starter", Root, "idle", {
      idle: () => [when(Late).do(($) => $.emit(Hold).emit(Go).stay())],
    });
    const app = create({ scenarios: [holder, worker, starter] });
    app.emit(Late);
    expect(app.ask(worker).step).toBe("rejected");
  });

  test("a store placed with own stays as it was when the move is undone", () => {
    const Draft = store("draft", { state: { text: "" } });
    const Type = command("Type", Draft, (s, text: string) => {
      s.text = text;
    });
    const editor = scenario<{ editing: {}; done: {} }>("editor", Root, "editing", {
      editing: () => [
        own(Draft),
        when(Go).do(($) =>
          $.trySend(Type, "x")
            .trySend(AddA, 1)
            .to("done")
            .locked(($) => $.stay()),
        ),
      ],
      done: () => [],
    });
    const app = create({ scenarios: [holder, editor] });
    app.trySend(Type, "draft");
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(editor).step).toBe("editing");
    expect(app.ask(Draft).text).toBe("draft");
  });

  test("being refused at a called scenario's exit does not undo that it ended", () => {
    const child = scenario<{ idle: {}; done: End }>("child", Root, "idle", {
      idle: () => [
        when(Go).do(($) =>
          $.trySend(AddB, 1)
            .to("done")
            .locked(($) => $.stay()),
        ),
      ],
      done: end,
    });
    const parent = scenario<{ calling: {}; ok: {}; ng: {} }>("parent", Root, "calling", {
      calling: () => [
        call(child, {
          done: ($) =>
            $.trySend(AddA, 1)
              .to("ok")
              .locked(($) => $.to("ng")),
        }),
      ],
      ok: () => [],
      ng: () => [],
    });
    const app = create({ scenarios: [holder, parent] });
    app.emit(Hold);
    app.emit(Go);
    expect(app.ask(parent).step).toBe("ng");
    expect([app.ask(A).n, app.ask(B).n]).toEqual([0, 1]);
  });

  test("stay lets a run in progress continue", async () => {
    let aborted = false;
    const busy = scenario<{ working: {}; done: {} }>("busy", Root, "working", {
      working: () => [
        run(
          async (_: undefined, signal) => {
            signal.addEventListener("abort", () => (aborted = true));
            await flush();
          },
          undefined,
          { ok: ($) => $.to("done"), fail: ($) => $.to("done"), onRestore: "rerun" },
        ),
        when(Go).do(($) =>
          $.trySend(AddB, 1)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
      done: () => [],
    });
    const app = create({ scenarios: [busy] });
    app.emit(Go);
    expect([app.ask(B).n, aborted]).toEqual([1, false]);
    await flush();
    await flush();
    expect(app.ask(busy).step).toBe("done");
  });
});

describe("$.sendOrSkip()", () => {
  test("applies if allowed and skips if locked, staying in the same step either way", () => {
    const flow = scenario<{ idle: {} }>("flow", Root, "idle", {
      idle: () => [
        when(Go).do(($) => {
          $.sendOrSkip(AddB, 1);
          return $.sendOrSkip(AddA, 1);
        }),
      ],
    });
    const app = create({ scenarios: [holder, flow] });
    app.emit(Go);
    expect([app.ask(A).n, app.ask(B).n]).toEqual([1, 1]);
    app.emit(Hold);
    app.emit(Go);
    // Skips only the command that was refused
    expect([app.ask(A).n, app.ask(B).n]).toEqual([1, 2]);
    expect(app.ask(flow).step).toBe("idle");
    expect(app.history.at(-1)!.blocked).toEqual({ reason: "locked", by: "holder" });
    app.emit(Release);
    expect(app.ask(A).n).toBe(1); // It is never applied later
  });
});

describe("app.trySend().locked()", () => {
  afterEach(() => vi.restoreAllMocks());

  test("is called only when refused, and right away", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = create({ scenarios: [holder] });
    const refused = vi.fn();
    app.trySend(AddA, 1).locked(refused);
    expect(refused).not.toHaveBeenCalled();
    app.emit(Hold);
    app.trySend(AddA, 1).locked(refused);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(app.ask(A).n).toBe(1);
    await flush();
    expect(warn).not.toHaveBeenCalled();
  });

  test("warns in development if refused without a locked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = create({ scenarios: [holder] });
    app.emit(Hold);
    app.trySend(AddA, 1);
    app.trySend(AddB, 1);
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('AddA was refused because "holder" holds a lock');
  });
});

describe("results held back by a lock", () => {
  const holder = scenario<{ idle: {}; holding: {} }>("holder", Root, "idle", {
    idle: () => [when(Go).do(($) => $.to("holding"))],
    holding: () => [lock(A), when(Stop).do(($) => $.to("idle"))],
  });
  const Leave = event("Leave");
  const workerWith = (task: () => Promise<number>) =>
    scenario<{ working: {}; done: {}; left: {} }>("worker", Root, "working", {
      working: () => [
        run(task, undefined, {
          ok: ($, n) => $.send(AddA, n).to("done"),
          fail: ($) => $.to("left"),
          onRestore: "rerun",
        }),
        when(Leave).do(($) => $.to("left")),
      ],
      done: () => [],
      left: () => [],
    });

  test("waits until it is released, then commits without running the task again", async () => {
    const task = vi.fn(async () => 7);
    const worker = workerWith(task);
    const onError = vi.fn();
    const app = create({ scenarios: [holder, worker], onError });
    app.emit(Go);
    await flush();
    expect(app.ask(worker).step).toBe("working");
    expect(app.history.at(-1)).toMatchObject({
      cause: { type: "ok" },
      blocked: { reason: "locked", by: "holder" },
    });
    app.emit(Stop);
    expect(app.ask(worker).step).toBe("done");
    expect(app.ask(A).n).toBe(7);
    expect(task).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  test("if the step is left while held back, the result is dropped", async () => {
    const worker = workerWith(async () => 7);
    const app = create({ scenarios: [holder, worker] });
    app.emit(Go);
    await flush();
    app.emit(Leave);
    app.emit(Stop);
    expect(app.ask(worker).step).toBe("left");
    expect(app.ask(A).n).toBe(0);
  });

  test("state saved while held back runs the task again", async () => {
    const task = vi.fn(async () => 7);
    const worker = workerWith(task);
    const first = create({ scenarios: [holder, worker] });
    first.emit(Go);
    await flush();
    const snapshot = reload(first.snapshot());
    first.dispose();

    const app = create({ scenarios: [holder, worker], snapshot });
    await flush();
    expect(task).toHaveBeenCalledTimes(2);
    app.emit(Stop);
    expect(app.ask(A).n).toBe(7);
  });
});
