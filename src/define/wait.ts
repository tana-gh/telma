import type { Call, CallEach } from "./call.ts";
import type { Condition, Time, Unlocked } from "./condition.ts";
import type { SendContext, EventContext } from "./context.ts";
import type { EventMessage } from "./message.ts";
import type { GoTo, Preload } from "./router.ts";
import type { Source } from "./source.ts";
import type { Moved, Stayed } from "./step.ts";
import type { Store } from "./store.ts";
import type { Listen, Run } from "./task.ts";

/** What a step can contain: the values that `when`, `run`, `lock` and so on return. */
export type Wait<S> =
  | When<S>
  | WhenTrue<S>
  | Enter<S>
  | Run<S>
  | GoTo<S>
  | Preload
  | Listen<S>
  | Lock
  | Editable
  | Own
  | Call<S>
  | CallEach;

/** What `when` returns for an event, once `do` is written. */
export interface When<S> {
  readonly kind: "when";
  readonly event: EventMessage<any>;
  readonly handle: ($: EventContext<S>, payload: any) => Moved | Stayed;
}

/** What `when` returns for a condition, once `do` is written. */
export interface WhenTrue<S> {
  /** A `when` that waits for a condition rather than an event. */
  readonly kind: "value";
  readonly condition: Condition;
  readonly handle: ($: SendContext<S>, value: any) => Moved;
}

/** What follows `when`. It becomes something to wait for once `do` is written. */
export interface OnEvent<P> {
  /** Return `$.stay()` to stay in the same step. */
  do<S>(handle: ($: EventContext<S>, payload: P) => Moved | Stayed): When<S>;
}

/** What follows `when`. It becomes something to wait for once `do` is written. */
export interface OnCondition<T> {
  /** The condition keeps holding, so the handler can't stay. It must move to the next step. */
  do<S>(handle: ($: SendContext<S>, value: T) => Moved): WhenTrue<S>;
}

/**
 * Runs when the event happens.
 *
 * ```ts
 * idle: () => [when(BuyPressed).do(($) => $.to("paying", { amount: $.ask(total) }))],
 * ```
 */
export function when<P>(event: EventMessage<P>): OnEvent<P>;
/** Runs if the lock is released or the time has come. If that already holds on entering the step, runs right away. */
export function when(condition: Unlocked | Time): OnCondition<void>;
/**
 * Runs if the value of `source` satisfies `test`. If it already does on entering the step, runs right away.
 * It is checked after each commit, so values that exist only partway through a commit don't trigger it.
 * If `test` is a type guard, the handler receives the narrowed type.
 */
export function when<T, U extends T>(source: Source<T>, test: (value: T) => value is U): OnCondition<U>;
/**
 * Runs if the value of `source` satisfies `test`. If it already does on entering the step, runs right away.
 * It is checked after each commit, so values that exist only partway through a commit don't trigger it.
 *
 * ```ts
 * filling: () => [when(total, (t) => t >= 100).do(($) => $.to("full"))],
 * ```
 */
export function when<T>(source: Source<T>, test: (value: T) => boolean): OnCondition<T>;
export function when(
  on: EventMessage<any> | Unlocked | Time | Source<any>,
  test?: (value: any) => boolean,
): OnEvent<any> | OnCondition<any> {
  if (on.kind === "event") return { do: (handle: any): When<any> => ({ kind: "when", event: on, handle }) };
  const condition: Condition =
    on.kind === "unlocked" || on.kind === "elapsed" || on.kind === "reached"
      ? on
      : { kind: "test", source: on, test: test! };
  return { do: (handle: any): WhenTrue<any> => ({ kind: "value", condition, handle }) };
}

/** What `onEnter` returns. */
export interface Enter<S> {
  readonly kind: "enter";
  readonly handle: ($: SendContext<S>) => Moved;
}

/**
 * Runs as soon as the step is entered. Combined with `send`, it can wait for a lock to be released.
 * If the state is saved while waiting, it runs again after restoring.
 */
export function onEnter<S>(handle: ($: SendContext<S>) => Moved): Enter<S> {
  return { kind: "enter", handle };
}

/** What `lock` returns. */
export interface Lock {
  readonly kind: "lock";
  readonly target: Store<any>;
}

/**
 * During this step, refuses commands to `target` and its descendants. Only this scenario, its callers
 * and the scenarios it calls may still send them. Released automatically when the step is left.
 */
export function lock(target: Store<any>): Lock {
  return { kind: "lock", target };
}

/** What `editable` returns. */
export interface Editable {
  readonly kind: "editable";
  readonly target: Store<any>;
}

/**
 * During this step, inputs connected with `bind` can change the values of `target` and its descendants.
 * If no current step says so, input is not accepted.
 */
export function editable(target: Store<any>): Editable {
  return { kind: "editable", target };
}

/** What `own` returns. */
export interface Own {
  readonly kind: "own";
  readonly store: Store<any>;
  readonly state: unknown;
  readonly key?: string | number;
  /** If wrapped in `during`, identifies that group. */
  readonly span?: object;
}

/**
 * Places a store that exists only during this step, as a child of the scenario's owner.
 * Moving to the same step again also recreates it from its initial state.
 * When wrapped in `during`, the same store is kept while moving within the group.
 * With `key`, it is recreated when the key changes, even within the group.
 */
export function own<S>(
  store: Store<S>,
  state: NoInfer<S> = store.initial,
  { key }: { key?: string | number } = {},
): Own {
  return { kind: "own", store, state, ...(key !== undefined && { key }) };
}
