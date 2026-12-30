import type { Source } from "./source.ts";
import type { Store } from "./store.ts";

/** Something that can be checked at any time while it holds. Unlike an event, which exists only for a moment, it survives being saved. */
export type Condition =
  | Unlocked
  | Time
  | { readonly kind: "test"; readonly source: Source<any>; readonly test: (value: any) => boolean };

/** What `unlocked` returns. */
export interface Unlocked {
  readonly kind: "unlocked";
  readonly target: Store<any>;
}

/** A condition on time. `elapsed` is milliseconds since entering the step; `reached` is a point in time. */
export type Time =
  | { readonly kind: "elapsed"; readonly ms: number }
  | { readonly kind: "reached"; readonly time: number };

/**
 * That `target` is not locked. Pass it to `when` to wait for it. Locks held by the scenario itself, its caller
 * or its callees don't count. To wait in order to send a command, use `onEnter` and `send`.
 */
export function unlocked(target: Store<any>): Unlocked {
  return { kind: "unlocked", target };
}

/**
 * That `ms` milliseconds have passed since entering the step. Pass it to `when` to wait for it.
 * Moving to another step, or restoring from saved state, starts the count again.
 */
export function elapsed(ms: number): Time {
  assertNumber(ms, "elapsed");
  return { kind: "elapsed", ms };
}

/**
 * That the clock has reached `time`. Pass it to `when` to wait for it. If you keep a time based on
 * `$.now()` in the step's data, it stays the same across steps and after restoring.
 */
export function reached(time: number): Time {
  assertNumber(time, "reached");
  return { kind: "reached", time };
}

function assertNumber(value: number, name: string): void {
  if (Number.isNaN(value)) throw new Error(`The value passed to ${name} is NaN`);
}
