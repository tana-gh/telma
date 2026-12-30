import { describe, expect, test, vi } from "vitest";
import {
  call,
  callEach,
  createApp,
  end,
  event,
  maybe,
  onEnter,
  own,
  query,
  run,
  scenario,
  store,
  unlocked,
  when,
  type AppOptions,
  type End,
  type Snapshot,
  type Start,
} from "../src/index.ts";
import { controlled, reload } from "./helpers.ts";
import { items, List, Locked, locker, Log, Remove, Root, SetIds, start, Unlocked } from "./items.ts";

describe("callEach", () => {
  type Job = { working: Start<{ id: string }>; failed: { id: string }; done: End };
  const Retry = event<string>("Retry");
  const setup = (options: { snapshot?: Snapshot; keep?: boolean } = {}) => {
    const work = controlled<string, void>();
    const job = scenario<Job>("job", Root, "working", {
      working: ({ id }) => [
        run(work.task, id, {
          ok: ($) => (options.keep ? $.to("done") : $.send(Remove, id).to("done")),
          fail: ($) => $.to("failed", { id }),
          onRestore: "rerun",
        }),
      ],
      failed: ({ id }) => [when(Retry).do(($, x) => (x === id ? $.to("working", { id }) : $.stay()))],
      done: end,
    });
    const jobs = scenario<{ on: {}; off: {} }>("jobs", Root, "on", {
      on: () => [
        callEach(job, items, { key: (id) => id, input: (id) => ({ id }) }),
        when(Locked).do(($) => $.to("off")),
      ],
      off: () => [when(Unlocked).do(($) => $.to("on"))],
    });
    const { snapshot } = options;
    return { ...start({ scenarios: [jobs], ...(snapshot && { snapshot }) }), work: work.calls, job };
  };

  test("starts and stops as items are added and removed, while the others continue", async () => {
    const { app, work, job, errors } = setup();
    app.trySend(SetIds, ["a", "b"]);
    expect(work.map((c) => c.args)).toEqual(["a", "b"]);
    app.trySend(SetIds, ["c", "b"]);
    expect(work.map((c) => [c.args, c.signal.aborted])).toEqual([
      ["a", true],
      ["b", false],
      ["c", false],
    ]);
    await work[1]!.fail(new Error());
    expect(app.ask(maybe(job, "b"))).toEqual({ step: "failed", data: { id: "b" } });
    expect(app.ask(maybe(job, "a"))).toBeNull();
    app.emit(Retry, "b");
    expect(work[3]!.args).toBe("b");
    await work[3]!.ok();
    expect(Object.keys(app.snapshot().scenarios)).toEqual(["jobs", "jobs/job[c]"]);
    expect(errors).toEqual([]);
  });

  test("one that reached an exit is not restarted while its item remains", async () => {
    const { app, work, job } = setup({ keep: true });
    app.trySend(SetIds, ["a"]);
    await work[0]!.ok();
    app.trySend(SetIds, ["a", "b"]);
    expect(app.ask(maybe(job, "a"))!.step).toBe("done");
    expect(work).toHaveLength(2);
  });

  test("leaving the step ends them all, and coming back starts them again", () => {
    const { app, work } = setup();
    app.trySend(SetIds, ["a", "b"]);
    app.emit(Locked);
    expect(work.every((c) => c.signal.aborted)).toBe(true);
    expect(Object.keys(app.snapshot().scenarios)).toEqual(["jobs"]);
    app.emit(Unlocked);
    expect(work).toHaveLength(4);
  });

  test("each continues from where it was in the saved state", async () => {
    const first = setup();
    first.app.trySend(SetIds, ["a", "b"]);
    await first.work[0]!.fail(new Error());
    const saved = reload(first.app.snapshot());
    const second = setup({ snapshot: saved });
    expect(second.work.map((c) => c.args)).toEqual(["b"]);
    expect(second.app.ask(maybe(second.job, "a"))!.step).toBe("failed");
    // Those that don't match the items in the saved data are adjusted.
    const edited = { ...saved, stores: { ...saved.stores, "root/list": { ids: ["b", "c"], log: [] } } };
    const third = setup({ snapshot: edited });
    expect(third.work.map((c) => c.args)).toEqual(["b", "c"]);
    expect(third.app.ask(maybe(third.job, "a"))).toBeNull();
  });

  test("showing the past, and resuming from there", () => {
    const { app, work, job } = setup();
    app.trySend(SetIds, ["a"]);
    const { seq } = app.history.at(-1)!;
    app.trySend(SetIds, []);
    app.travel(seq);
    expect(app.ask(maybe(job, "a"))!.step).toBe("working");
    app.resumeHere();
    expect(work.map((c) => c.signal.aborted)).toEqual([true, false]);
  });

  test("coming, going and changing position reach subscriptions and queries", async () => {
    const { app, work, job } = setup();
    const count = query(Root, (_, ask) => ["a", "b/[1]%"].map((id) => ask(maybe(job, id))?.step ?? "-").join());
    const seen: string[] = [];
    app.subscribe(count, (value) => seen.push(value));
    app.trySend(SetIds, ["b/[1]%"]);
    app.trySend(SetIds, ["b/[1]%", "a"]);
    await work[0]!.fail(new Error());
    app.trySend(SetIds, ["a"]);
    expect(seen).toEqual(["-,working", "working,working", "working,failed", "working,-"]);
  });

  test("one added in the same commit also receives later events", () => {
    const Go = event("Go");
    const Ping = event("Ping");
    const child = scenario<{ a: {}; b: {} }>("child", Root, "a", {
      a: () => [when(Ping).do(($) => $.to("b"))],
      b: () => [],
    });
    const parent = scenario<{ a: {} }>("parent", Root, "a", {
      a: () => [
        callEach(child, items, { key: (id) => id }),
        when(Go).do(($) =>
          $.trySend(SetIds, ["x"])
            .emit(Ping)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
    });
    const { app } = start({ scenarios: [parent] });
    app.emit(Go);
    expect(app.ask(maybe(child, "x"))!.step).toBe("b");
  });

  test("if the same scenario is also run with call, only call's exit moves the caller", () => {
    const Finish = event<string>("Finish");
    const child = scenario<{ a: Start<{ id: string }>; z: End }>("child", Root, "a", {
      a: ({ id }) => [when(Finish).do(($, x) => (x === id ? $.to("z") : $.stay()))],
      z: end,
    });
    const parent = scenario<{ a: {}; b: {} }>("parent", Root, "a", {
      a: () => [
        call(child, { id: "main" }, { z: ($) => $.to("b") }),
        callEach(child, items, { key: (id) => id, input: (id) => ({ id }) }),
      ],
      b: () => [],
    });
    const { app } = start({ scenarios: [parent] });
    app.trySend(SetIds, ["x"]);
    app.emit(Finish, "x");
    expect(app.ask(parent).step).toBe("a");
    app.emit(Finish, "main");
    expect(app.ask(parent).step).toBe("b");
    expect(Object.keys(app.snapshot().scenarios)).toEqual(["parent"]);
  });

  test("can be nested, and is cleaned up from the inside", () => {
    const inner = scenario<{ a: {} }>("inner", Root, "a", { a: () => [] });
    const outer = scenario<{ a: {} }>("outer", Root, "a", { a: () => [callEach(inner, items, { key: (id) => id })] });
    const root = scenario<{ a: {} }>("top", Root, "a", { a: () => [callEach(outer, items, { key: (id) => id })] });
    const { app } = start({ scenarios: [root] });
    app.trySend(SetIds, ["x", "y"]);
    expect(Object.keys(app.snapshot().scenarios)).toHaveLength(7);
    app.trySend(SetIds, ["y"]);
    expect(Object.keys(app.snapshot().scenarios)).toEqual(["top", "top/outer[y]", "top/outer[y]/inner[y]"]);
  });

  test("duplicate keys, reading without a key, and own give errors that explain why", () => {
    const { app, job } = setup();
    expect(() => app.trySend(SetIds, ["a", "a"])).toThrow(/Duplicate key in callEach.*: "a"/);
    expect(app.ask(items)).toEqual([]);
    app.trySend(SetIds, ["a"]);
    expect(() => app.ask(maybe(job))).toThrow("maybe(job, key)");

    const Form = store("form", { state: { text: "" } });
    const child = scenario<{ a: {} }>("child", Root, "a", { a: () => [own(Form)] });
    const parent = scenario<{ a: {} }>("parent", Root, "a", { a: () => [callEach(child, items, { key: (id) => id })] });
    const other = start({ scenarios: [parent] }).app;
    expect(() => other.trySend(SetIds, ["a"])).toThrow(/own cannot place store "form".*storeEach/);
  });
});

describe("many scenarios at once", () => {
  const Ping = event("Ping");
  const Pong = event("Pong");
  const ids = Array.from({ length: 1100 }, (_, i) => `k${i}`);
  type Steps = { a: {}; b: {}; c: {} };
  const runAll = (row: ReturnType<typeof scenario<Steps>>, others: AppOptions["scenarios"] = []) => {
    const onError = vi.fn();
    const all = scenario<{ on: {} }>("all", Root, "on", {
      on: () => [
        callEach(row, items, { key: (id) => id, input: () => ({}) }),
        when(Pong).do(($) => $.sendOrSkip(Log, "pong")),
      ],
    });
    const app = createApp({ root: Root, scenarios: [all, ...others], onError });
    app.trySend(SetIds, ids);
    const stepsNow = () => {
      const steps = Object.entries(app.snapshot().scenarios).flatMap(([path, { step }]) =>
        path.includes("[") ? [step] : [],
      );
      return Object.fromEntries([...new Set(steps)].map((step) => [step, steps.filter((s) => s === step).length]));
    };
    return { app, onError, stepsNow };
  };

  test("each can go through onEnter", () => {
    const { app, onError, stepsNow } = runAll(
      scenario<Steps>("row", Root, "a", {
        a: () => [when(Ping).do(($) => $.to("b"))],
        b: () => [onEnter(($) => $.to("c"))],
        c: () => [],
      }),
    );
    app.emit(Ping);
    expect([stepsNow(), onError.mock.calls.length]).toEqual([{ c: 1100 }, 0]);
  }, 20_000);

  test("each can go on when a lock is released", () => {
    const { app, onError, stepsNow } = runAll(
      scenario<Steps>("row", Root, "a", {
        a: () => [when(Ping).do(($) => $.to("b"))],
        b: () => [when(unlocked(List)).do(($) => $.to("c"))],
        c: () => [],
      }),
      [locker],
    );
    app.emit(Locked);
    app.emit(Ping);
    expect(stepsNow()).toEqual({ b: 1100 });
    app.emit(Unlocked);
    expect([stepsNow(), onError.mock.calls.length]).toEqual([{ c: 1100 }, 0]);
  }, 20_000);

  test("each can emit an event in one commit", () => {
    const { app, stepsNow } = runAll(
      scenario<Steps>("row", Root, "a", {
        a: () => [when(Ping).do(($) => $.emit(Pong).to("c"))],
        b: () => [],
        c: () => [],
      }),
    );
    app.emit(Ping);
    expect([stepsNow(), app.ask(List).log.length]).toEqual([{ c: 1100 }, 1100]);
  });

  test("moving doesn't change the order in which they receive events, even after a refusal", () => {
    const Say = event("Say");
    const row = scenario<{ a: Start<{ id: string }>; b: { id: string } }>("row", Root, "a", {
      a: ({ id }) => [
        when(Ping).do(($) => (id === "2" ? $.to("b", { id }) : $.stay())),
        when(Say).do(($) => $.sendOrSkip(Log, id)),
      ],
      b: ({ id }) => [
        when(Ping).do(($) =>
          $.trySend(Log, "x")
            .to("a", { id })
            .locked(($) => $.stay()),
        ),
        when(Say).do(($) => $.sendOrSkip(Log, id)),
      ],
    });
    const all = scenario<{ on: {} }>("all", Root, "on", {
      on: () => [callEach(row, items, { key: (id) => id, input: (id) => ({ id }) })],
    });
    const app = createApp({ root: Root, scenarios: [all, locker] });
    app.trySend(SetIds, ["1", "2", "3"]);
    app.emit(Ping);
    app.emit(Locked);
    app.emit(Ping);
    expect(app.ask(maybe(row, "2"))?.step).toBe("b");
    app.emit(Unlocked);
    app.emit(Say);
    expect(app.ask(List).log).toEqual(["1", "2", "3"]);
  });
});
