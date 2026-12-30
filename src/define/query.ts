import type { Scenario } from "./scenario.ts";
import { marked, type Ask, type Source } from "./source.ts";
import type { Position } from "./step.ts";
import type { Store } from "./store.ts";

/** A definition made with `query`. T is the type of the value it gives. */
export interface Query<T> extends Source<T> {
  readonly kind: "query";
  readonly owner: Store<any>;
  readonly compute: (state: any, ask: Ask) => T;
}

/**
 * A value derived from state. It is computed again only when something it read has changed.
 * It can read only `owner` and its descendants; reading any other store with `ask` is an error at runtime.
 * To read several stores, pass a parent of all of them as `owner`. The current page of a router can be read from any query.
 */
export function query<S, T>(owner: Store<S>, compute: (state: S, ask: Ask) => T): Query<T> {
  return marked<Query<T>>({ kind: "query", owner, compute });
}

/** What `maybe` returns. */
export interface Maybe<T> extends Source<T | null> {
  readonly kind: "maybe";
  readonly source: Store<T> | Scenario<any>;
  /** Which of the instances run by `callEach` to read. */
  readonly key?: string | number;
}

/**
 * Reads a store that exists only during a step. Gives `null` if it doesn't exist.
 */
export function maybe<T>(source: Store<T>): Maybe<T>;
/**
 * Reads the position of a scenario that may not be running. Gives `null` if it isn't.
 * If `callEach` runs it, choose which one to read by its key.
 */
export function maybe<S>(source: Scenario<S>, key?: string | number): Maybe<Position<S>>;
export function maybe(source: Store<any> | Scenario<any>, key?: string | number): Maybe<any> {
  return marked<Maybe<any>>({ kind: "maybe", source, ...(key !== undefined && { key }) });
}

/** What `isEditable` returns. */
export interface IsEditable extends Source<boolean> {
  readonly kind: "isEditable";
  readonly target: Store<any>;
}

/** Whether inputs connected with `bind` can change `target` right now. */
export function isEditable(target: Store<any>): IsEditable {
  return marked<IsEditable>({ kind: "isEditable", target });
}

/** What `isLocked` returns. */
export interface IsLocked extends Source<boolean> {
  readonly kind: "isLocked";
  readonly target: Store<any>;
}

/** Whether any scenario is locking `target`. */
export function isLocked(target: Store<any>): IsLocked {
  return marked<IsLocked>({ kind: "isLocked", target });
}
