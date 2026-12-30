// Type checks of scenarios. Not run; verified by typecheck.

import {
  call,
  callEach,
  elapsed,
  end,
  listen,
  maybe,
  onEnter,
  reached,
  run,
  scenario,
  when,
  type End,
  type Out,
  type Secret,
  type Start,
} from "../src/index.ts";
import { AddA, create, Go, Root } from "./counters.ts";
import { items, List, Log } from "./items.ts";

export function basics() {
  scenario<{ idle: {}; next: { id: string } }>("types", Root, "idle", {
    idle: () => [
      // @ts-expect-error Data is required
      when(Go).do(($) => $.to("next")),
      // @ts-expect-error No such step
      when(Go).do(($) => $.to("nothing")),
      // @ts-expect-error run must move to the next step
      run(async () => 1, undefined, { ok: () => {}, fail: ($) => $.to("idle"), onRestore: "rerun" }),
    ],
    next: () => [],
  });
  // @ts-expect-error Can't start from a step that requires data
  scenario<{ idle: { id: string } }>("types", Root, "idle", { idle: () => [] });
  // @ts-expect-error Wrong type of payload
  create().trySend(AddA, "1");
  // @ts-expect-error A payload is required
  create().trySend(AddA);
}

export function startAndSecret() {
  type Child = { asking: Start<{ name: string }>; other: {}; done: End };
  const child = scenario<Child>("child", Root, "asking", {
    asking: () => [],
    other: () => [],
    done: end,
  });
  // @ts-expect-error Must start from the step written with Start
  scenario<Child>("child", Root, "other", { asking: () => [], other: () => [], done: end });
  // @ts-expect-error A scenario that takes a value can't start without being called
  create({ scenarios: [child] });
  scenario<{ idle: {}; busy: {} }>("types", Root, "idle", {
    // @ts-expect-error The value to pass is missing
    idle: () => [call(child, { done: ($: any) => $.to("idle") })],
    busy: () => [],
  });
  // @ts-expect-error The step busy in the group is missing
  scenario<{ idle: {}; busy: {} }>("types", Root, "idle", ({ during }) => ({
    ...during(() => [], { idle: () => [] }),
  }));
  const task = async (_: { list: { pin: Secret<string> }[] }) => 1;
  scenario<{ idle: {} }>("types", Root, "idle", {
    idle: () => [
      // @ts-expect-error With a secret in the arguments, running again can't be chosen
      run(task, { list: [] }, { ok: ($) => $.to("idle"), fail: ($) => $.to("idle"), onRestore: "rerun" }),
    ],
  });
}

export function eachListenAndTime() {
  type Child = { a: Start<{ id: string }>; b: End };
  const child = scenario<Child>("child", Root, "a", { a: () => [], b: end });
  const plain = scenario<{ a: {} }>("plain", Root, "a", { a: () => [] });
  const source = (_: { from: number }, out: Out<string>) => out.next("");

  scenario<{ a: {}; b: { n: number } }>("s", Root, "a", {
    a: () => [
      callEach(child, items, { key: (id) => id, input: (id) => ({ id }) }),
      callEach(plain, items, { key: (id) => id }),
      // @ts-expect-error No value to pass
      callEach(child, items, { key: (id) => id }),
      // @ts-expect-error Wrong type of value to pass
      callEach(child, items, { key: (id) => id, input: () => ({ id: 1 }) }),
      // @ts-expect-error Not a list
      callEach(plain, List, { key: () => 1 }),
      // @ts-expect-error Exits can't be handled here
      callEach(plain, items, { key: (id) => id, done: () => {} }),
      // @ts-expect-error call needs a value
      call(child, { b: ($) => $.to("a") }),

      listen(source, () => ({ from: 1 }), {
        next: ($, text) => (text ? $.send(Log, text).stay() : $.to("b", { n: 1 })),
        fail: ($) => $.to("a"),
      }),
      listen(source, () => ({ from: 1 }), {
        next: ($, text) =>
          $.trySend(Log, text)
            .stay()
            .locked(($) => $.stay()),
        // @ts-expect-error Can't stay after a disconnection
        fail: ($) => $.stay(),
      }),
      // @ts-expect-error fail is missing
      listen(source, () => ({ from: 1 }), { next: ($) => $.stay() }),
      // @ts-expect-error Wrong type of value to pass
      listen(source, () => ({ from: "1" }), { next: ($) => $.stay(), fail: ($) => $.to("a") }),
      listen(source, () => ({ from: 1 }), {
        // @ts-expect-error locked is missing
        next: ($, text) => $.trySend(Log, text).stay(),
        fail: ($) => $.to("a"),
      }),
      listen(source, () => ({ from: 1 }), {
        // @ts-expect-error Wrong type of arriving value
        next: ($, text) => $.send(Log, text.length).stay(),
        fail: ($) => $.to("a"),
      }),

      when(elapsed(1)).do(($) => $.send(Log, "").to("b", { n: 1 })),
      // @ts-expect-error Can't stay on a condition
      when(elapsed(1)).do(($) => $.stay()),
      // @ts-expect-error The destination's data is missing
      when(reached(1)).do(($) => $.to("b")),
      onEnter(($) => $.to("a")),
    ],
    b: () => [],
  });
  // @ts-expect-error Stores have no key
  maybe(List, "a");
}

export function exits() {
  const child = scenario<{ idle: {}; ok: End<{ n: number }>; ng: End }>("child", Root, "idle", {
    idle: () => [],
    ok: end,
    ng: end,
  });
  scenario<{ idle: {}; next: { n: number } }>("types", Root, "idle", {
    idle: () => [
      call(child, { ok: ($, { n }) => $.to("next", { n }), ng: ($) => $.to("idle") }),
      // @ts-expect-error The exit ng is missing
      call(child, { ok: ($, { n }) => $.to("next", { n }) }),
    ],
    next: () => [],
  });
  // @ts-expect-error An exit must be written as end
  scenario<{ idle: {}; done: End }>("types", Root, "idle", { idle: () => [], done: () => [] });
}
