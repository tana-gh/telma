import { expect, test } from "vitest";
import {
  call,
  command,
  end,
  event,
  maybe,
  onEnter,
  run,
  scenario,
  store,
  unlocked,
  when,
  type TryContext,
  type End,
  type Context,
  type EventContext,
} from "../src/index.ts";

// Uses pnpm typecheck to verify that forgetting something is a type error. Not run.

type S = { idle: {}; next: { n: number } };
const App = store("app", { state: { n: 0 } });
const Set = command("Set", App, (s, n: number) => {
  s.n = n;
});
const Clear = command("Clear", App, () => {});
const Go = event("Go");
const Got = event<number>("Got");
const child = scenario<{ idle: {}; done: End<{ n: number }> }>("child", App, "idle", {
  idle: () => [],
  done: end,
});
const task = async (n: number) => n;

const leave = ($: Context<S>, n: number) => $.to("next", { n });
const change = ($: TryContext<S>, n: number) =>
  $.trySend(Set, n)
    .to("next", { n })
    .locked(($) => $.to("idle"));
const retry = ($: EventContext<S>) =>
  $.trySend(Clear)
    .stay()
    .locked(($) => $.stay());

export const accepted = scenario<S>("accepted", App, "idle", {
  idle: () => [
    when(Go).do(($) => $.to("next", { n: 1 })),
    when(Go).do(($) => $.stay()),
    when(Go).do(($) => $.emit(Got, 1).emit(Go).to("idle")),
    when(Got).do(($, n) => (n > 0 ? $.stay() : $.to("next", { n }))),
    when(Got).do(($, n) =>
      $.trySend(Set, n)
        .to("next", { n })
        .locked(($) => $.to("idle")),
    ),
    when(Got).do(($, n) => (n > 0 ? $.sendOrSkip(Set, n) : $.to("next", { n }))),
    when(Go).do(($) => $.emit(Go).sendOrSkip(Clear)),
    when(Got).do(($, n) =>
      $.trySend(Set, n)
        .trySend(Clear)
        .emit(Go)
        .stay()
        .locked(($) => $.to("next", { n })),
    ),
    when(Got).do(($, n) =>
      $.trySend(Set, n)
        .stay()
        .locked(($) =>
          $.trySend(Clear)
            .stay()
            .locked(($) => $.stay()),
        ),
    ),
    when(Got).do(($, n) => leave($, n)),
    when(Got).do(($, n) => change($, n)),
    when(Go).do(retry),
    call(child, {
      done: ($, { n }) =>
        $.trySend(Set, n)
          .to("idle")
          .locked(($) => $.to("next", { n })),
    }),
  ],
  next: ({ n }) => [
    when(unlocked(App)).do(($) => $.to("idle")),
    when(unlocked(App)).do(($) =>
      $.trySend(Clear)
        .to("idle")
        .locked(($) => $.to("next", { n })),
    ),
    when(unlocked(App)).do(($) => $.send(Clear).to("idle")),
    when(App, (s) => s.n > n).do(($, s) => $.send(Set, s.n).to("next", s)),
    when(maybe(App), (s) => s !== null).do(($, s) => $.to("next", { n: s.n })),
    onEnter(($) => $.send(Set, n).send(Clear).emit(Go).to("idle")),
    run(task, n, {
      ok: ($, n) => leave($.send(Set, n), n),
      fail: ($) => change($, 1),
      onRestore: ($) =>
        $.trySend(Clear)
          .to("idle")
          .locked(($) => $.to("idle")),
    }),
  ],
});

export const rejected = scenario<S>("rejected", App, "idle", {
  idle: () => [
    // @ts-expect-error Events can't be used with sendOrSkip
    when(Go).do(($) => $.sendOrSkip(Go)),
    // @ts-expect-error Wrong type of value
    when(Go).do(($) => $.sendOrSkip(Set, "1")),
    // @ts-expect-error Neither to nor stay
    when(Go).do(() => {}),
    // @ts-expect-error Only sends
    when(Go).do(($) => $.trySend(Clear)),
    // @ts-expect-error Only sends
    when(Go).do(($) => {
      $.trySend(Clear);
    }),
    // @ts-expect-error Only emits an event
    when(Go).do(($) => $.emit(Go)),
    // @ts-expect-error locked is missing
    when(Go).do(($) => $.trySend(Clear).to("idle")),
    // @ts-expect-error locked is missing
    when(Go).do(($) => $.trySend(Clear).stay()),
    when(Go).do(($) =>
      $.trySend(Clear)
        .stay()
        // @ts-expect-error No move for when it is refused
        .locked(() => {}),
    ),
    when(Go).do(($) =>
      $.trySend(Clear)
        .stay()
        // @ts-expect-error A trySend for when it is refused needs locked too
        .locked(($) => $.trySend(Clear).stay()),
    ),
    // @ts-expect-error locked is missing on one side of the branch
    when(Got).do(($, n) => (n > 0 ? $.stay() : $.trySend(Clear).stay())),
    // @ts-expect-error Commands can't be used with emit
    when(Go).do(($) => $.emit(Clear).stay()),
    when(Go).do(($) =>
      // @ts-expect-error Events can't be used with trySend
      $.trySend(Go)
        .stay()
        .locked(($) => $.stay()),
    ),
    // @ts-expect-error when can't wait
    when(Go).do(($) => $.send(Clear).to("idle")),
    // @ts-expect-error What follows trySend can't be passed to a function that doesn't ask for locked
    when(Got).do(($, n) => leave($.trySend(Clear), n)),
    when(Go).do(($) =>
      $.trySend(Clear)
        // @ts-expect-error The destination's data is missing
        .to("next")
        .locked(($) => $.stay()),
    ),
    when(Go).do(($) =>
      // @ts-expect-error Wrong type of value
      $.trySend(Set, "1")
        .stay()
        .locked(($) => $.stay()),
    ),
    // @ts-expect-error Can't stay at an exit
    call(child, { done: ($) => $.sendOrSkip(Clear) }),
    // @ts-expect-error Can't stay at an exit
    call(child, { done: ($) => $.stay() }),
    // @ts-expect-error Can't wait at an exit
    call(child, { done: ($) => $.send(Clear).to("idle") }),
  ],
  next: ({ n }) => [
    // @ts-expect-error do is missing
    when(Go),
    // @ts-expect-error do is missing
    when(unlocked(App)),
    // @ts-expect-error Commands can't be waited for
    when(Clear).do(($) => $.to("idle")),
    // @ts-expect-error The condition is missing
    when(App).do(($) => $.to("idle")),
    // @ts-expect-error Wrong type of condition
    when(App, (s) => s.missing > n).do(($) => $.to("idle")),
    // @ts-expect-error Can't stay on a condition
    when(App, (s) => s.n > n).do(($) => $.stay()),
    // @ts-expect-error locked is missing
    when(App, (s) => s.n > n).do(($) => $.trySend(Clear).to("idle")),
    // @ts-expect-error Can't stay
    when(unlocked(App)).do(($) => $.stay()),
    // @ts-expect-error Can't stay
    onEnter(($) => $.sendOrSkip(Clear)),
    // @ts-expect-error Can't stay
    onEnter(($) => $.stay()),
    // @ts-expect-error Can't be mixed
    onEnter(($) => $.send(Clear).trySend(Clear)),
    // @ts-expect-error Can't be mixed
    onEnter(($) => $.trySend(Clear).send(Clear).to("idle")),
    run(task, n, {
      // @ts-expect-error locked is missing
      ok: ($) => $.trySend(Clear).to("idle"),
      fail: ($) =>
        $.trySend(Clear)
          .to("idle")
          // @ts-expect-error Can't stay even when refused
          .locked(($) => $.stay()),
      // @ts-expect-error Can't wait while restoring
      onRestore: ($) => $.send(Clear).to("idle"),
    }),
  ],
});

test("type checks", () => expect([accepted.name, rejected.name]).toEqual(["accepted", "rejected"]));
