import { describe, expect, test, vi } from "vitest";
import { call, event, isLocked, maybe, own, query, scenario, store, when } from "../src/index.ts";
import { A, AddA, AddB, B, create, Go, Root } from "./counters.ts";
import { List, Root as ListRoot, Locked, locker, start, Unlocked } from "./items.ts";

const sum = query(Root, (_, ask) => ask(A).n + ask(B).n);

describe("notifications", () => {
  test("arrive once after the commit, and only when the value changed", () => {
    const move = scenario<{ idle: {} }>("move", Root, "idle", {
      idle: () => [
        when(Go).do(($) =>
          $.trySend(AddA, 1)
            .trySend(AddB, 2)
            .stay()
            .locked(($) => $.stay()),
        ),
      ],
    });
    const app = create({ scenarios: [move] });
    const seen: number[] = [];
    app.subscribe(sum, (v) => seen.push(v));
    app.emit(Go);
    app.trySend(AddA, 0);
    expect(seen).toEqual([3]);
  });

  test("unrelated updates do not notify again, even for queries that return arrays", () => {
    const list = query(A, (s) => [s.n]);
    const app = create();
    const listener = vi.fn();
    app.subscribe(list, listener);
    app.trySend(AddB, 1);
    expect(listener).not.toHaveBeenCalled();
  });

  test("messages cannot be sent from inside a notification", () => {
    const onError = vi.fn();
    const app = create({ onError });
    app.subscribe(A, () => app.trySend(AddB, 1));
    app.trySend(AddA, 1);
    expect(app.ask(B).n).toBe(0);
    expect(String(onError.mock.calls[0]![0])).toContain("write it in a scenario");
  });
});

test("onCommit is called after each commit until it is stopped", () => {
  const app = create();
  const heard = vi.fn();
  const stop = app.onCommit(heard);
  app.trySend(AddA, 1);
  stop();
  app.trySend(AddA, 1);
  expect(heard).toHaveBeenCalledTimes(1);
});

describe("the index of subscriptions", () => {
  test("changes to state that is not read cause no computation", () => {
    const app = create();
    const compute = vi.fn((ask) => ask(A).n);
    const watcher = app.watch(compute, () => {});
    compute.mockClear();
    app.trySend(AddB, 1);
    expect(compute).not.toHaveBeenCalled();
    app.trySend(AddA, 1);
    expect(compute).toHaveBeenCalledTimes(1);
    watcher.dispose();
    app.trySend(AddA, 1);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  test("follows along when a condition changes what is read", () => {
    const app = create();
    const seen: string[] = [];
    app.watch(
      (ask) => (ask(A).n === 0 ? "a" : `b${ask(B).n}`),
      (v) => seen.push(v),
    );
    app.trySend(AddB, 1);
    app.trySend(AddA, 1);
    app.trySend(AddB, 1);
    expect(seen).toEqual(["a", "b1", "b2"]);
  });

  test("after a failed computation, computes again when what it read changes", () => {
    const risky = query(A, (s) => {
      if (s.n === 1) throw new Error("Cannot handle 1");
      return s.n;
    });
    const onError = vi.fn();
    const app = create({ onError });
    const seen: number[] = [];
    app.subscribe(risky, (v) => seen.push(v));
    app.trySend(AddA, 1);
    app.trySend(AddA, 1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([2]);
  });

  test("switching between the past and the present notifies only of the differences", () => {
    const app = create();
    app.trySend(AddA, 1);
    const seen: number[] = [];
    app.subscribe(
      query(A, (s) => s.n),
      (v) => seen.push(v),
    );
    app.travel(0);
    app.returnToLive();
    app.travel(1);
    expect(seen).toEqual([0, 1]);
  });
});

test("other scenarios moving does not cause rereading if the location and locks are the same", () => {
  const [Other, Move] = [event("Other"), event("Move")];
  const spin = (name: string, on: typeof Other) =>
    scenario<{ a: {} }>(name, ListRoot, "a", { a: () => [when(on).do(($) => $.to("a"))] });
  const [child, noise] = [spin("child", Move), spin("noise", Other)];
  const Form = store("form", { state: { text: "" } });
  const parent = scenario<{ on: {}; off: {} }>("parent", ListRoot, "on", {
    on: () => [call(child, {}), call(noise, {}), own(Form), when(Unlocked).do(($) => $.to("off"))],
    off: () => [],
  });
  const { app } = start({ scenarios: [parent, locker] });
  const counts = { child: 0, form: 0, locked: 0 };
  const values: Record<string, unknown> = {};
  const watch = (name: keyof typeof counts, source: Parameters<typeof app.ask>[0]) =>
    app.watch(
      (ask) => (counts[name]++, ask(source)),
      (value) => (values[name] = value),
    );
  watch("child", maybe(child));
  watch("form", maybe(Form));
  watch("locked", isLocked(List));
  app.emit(Other);
  expect(counts).toEqual({ child: 1, form: 1, locked: 1 });
  app.emit(Move);
  expect(counts).toEqual({ child: 2, form: 1, locked: 1 });
  app.emit(Locked);
  expect(counts).toEqual({ child: 2, form: 1, locked: 2 });
  expect(values).toMatchObject({ child: { step: "a" }, form: { text: "" }, locked: true });
  app.emit(Unlocked);
  expect(values).toEqual({ child: null, form: null, locked: false });
  app.travel(app.history.at(-2)!.seq);
  expect(values).toMatchObject({ child: { step: "a" }, form: { text: "" }, locked: true });
});
