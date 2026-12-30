import type { Secret } from "../secret.ts";
import type { TryContext, ListenContext, SendContext } from "./context.ts";
import type { Connection, Service, Task } from "./service.ts";
import type { Ask } from "./source.ts";
import type { Moved, Stayed } from "./step.ts";

/** What `run` returns. */
export interface Run<S> {
  readonly kind: "run";
  readonly task: Task<any, unknown> | Service<Task<any, unknown>>;
  readonly args: unknown;
  readonly ok: ($: SendContext<S>, result: any) => Moved;
  readonly fail: ($: SendContext<S>, error: unknown) => Moved;
  readonly onRestore: "rerun" | (($: TryContext<S>) => Moved);
}

/**
 * Whether a type contains a Secret. Checks up to five levels deep.
 * "0 extends 1 & A" holds only when A is any, about which nothing can be told.
 */
type HasSecret<A, Depth extends 0[] = []> = 0 extends 1 & A
  ? false
  : Depth["length"] extends 5
    ? false
    : A extends Secret<any>
      ? true
      : A extends readonly (infer I)[]
        ? HasSecret<I, [...Depth, 0]>
        : A extends object
          ? true extends { [K in keyof A]: HasSecret<A[K], [...Depth, 0]> }[keyof A]
            ? true
            : false
          : false;

/**
 * Runs an async task and waits for it. Leaving the step aborts it through `signal`.
 * `ok` and `fail` must move to the next step, so that finishing is recorded in the state.
 * `onRestore` is what to do when restoring from state that was saved while it was running: `"rerun"` runs
 * the task again with the same arguments, and a function moves to another step instead.
 * Secret values are lost on restore, so `"rerun"` can't be chosen if the arguments contain one.
 *
 * ```ts
 * paying: (payment) => [
 *   run(pay, payment, {
 *     ok: ($, { receipt }) => $.to("done", { receipt }),
 *     fail: ($) => $.to("idle"),
 *     onRestore: "rerun",
 *   }),
 * ],
 * ```
 */
export function run<S, A, R>(
  task: Task<A, R> | Service<Task<A, R>>,
  args: NoInfer<A>,
  handlers: {
    ok: ($: SendContext<S>, result: NoInfer<R>) => Moved;
    fail: ($: SendContext<S>, error: unknown) => Moved;
    onRestore: (true extends HasSecret<A> ? never : "rerun") | (($: TryContext<S>) => Moved);
  },
): Run<S> {
  return { kind: "run", task, args, ...handlers } as Run<S>;
}

/** Where the connecting side of `listen` hands over what arrives. */
export interface Out<T> {
  /** Hands over a value. Values are processed in the order they arrive. */
  readonly next: (value: T) => void;
  /** The connection was lost. Anything handed over after this is ignored. */
  readonly fail: (error?: unknown) => void;
  /** Aborted when the step is left. */
  readonly signal: AbortSignal;
}

/** What `listen` returns. */
export interface Listen<S> {
  readonly kind: "listen";
  readonly source: Connection<any, any> | Service<Connection<any, any>>;
  readonly args: (ask: Ask) => unknown;
  readonly next: ($: ListenContext<S>, value: any) => Moved | Stayed;
  readonly fail: ($: SendContext<S>, error: unknown) => Moved;
}

/**
 * Receives a series of values. Entering the step calls `source` to connect; leaving it calls the function
 * that `source` returned, to disconnect. `next` may stay, but `fail` must move to the next step.
 *
 * `args` is called once, when connecting. It also reconnects after a restore, so if you use `ask` to read
 * how far you got and pass that along, you can pick up where you left off.
 *
 * ```ts
 * listening: () => [
 *   listen(changes, (ask) => ({ since: ask(Saved).until }), {
 *     next: ($, change) => $.send(Merge, change).stay(),
 *     fail: ($) => $.to("waiting"),
 *   }),
 * ],
 * ```
 */
export function listen<S, A, T>(
  source: Connection<A, T> | Service<Connection<A, T>>,
  args: (ask: Ask) => NoInfer<A>,
  handlers: {
    next: ($: ListenContext<S>, value: NoInfer<T>) => Moved | Stayed;
    fail: ($: SendContext<S>, error: unknown) => Moved;
  },
): Listen<S> {
  return { kind: "listen", source, args, ...handlers } as Listen<S>;
}
