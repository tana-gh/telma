import { marked } from "./source.ts";
import type { Draft } from "immer";
import { chosen, type CommandEach, type StoreEach } from "./each.ts";
import type { Store } from "./store.ts";

export declare const payloadType: unique symbol;

/** A definition made with `command`. P is the type of the value sent with it. */
export interface Command<P> {
  readonly kind: "command";
  readonly name: string;
  readonly owner: Store<any>;
  readonly apply: (draft: any, payload: any) => void;
  readonly [payloadType]: P;
}

/** A definition made with `event`. P is the type of the value sent with it. */
export interface EventMessage<P> {
  readonly kind: "event";
  readonly name: string;
  readonly [payloadType]: P;
}

/** Anything that can be sent. */
export type Message<P> = Command<P> | EventMessage<P>;
export type Args<P> = [P] extends [void] ? [] : [payload: P];

/**
 * A request to change the state of one store. `apply` receives a draft of the state, so change it directly,
 * as in `s.count += 1`. If a lock refuses the command, `apply` isn't called.
 */
export function command<S, P = void>(
  name: string,
  owner: Store<S>,
  apply: (state: Draft<S>, payload: P) => void,
): Command<P>;
/**
 * A request to change the state of one of a `storeEach`. Choose the target with `at(command, key)` before sending it.
 * `apply` receives a draft of the state, so change it directly.
 */
export function command<S, K extends readonly string[], P = void>(
  name: string,
  owner: StoreEach<S, K>,
  apply: (state: Draft<S>, payload: P) => void,
): CommandEach<P, K>;
export function command(
  name: string,
  owner: Store<any> | StoreEach<any>,
  apply: (state: any, payload: any) => void,
): any {
  if (owner.kind === "store") return { kind: "command", name, owner, apply };
  const choose = chosen((keys) => ({ kind: "command", name, owner: owner.choose(keys), apply }));
  return { kind: "commandEach", name, owner, choose };
}

/** Something that happened. The sender doesn't know who will react. */
export function event<P = void>(name: string): EventMessage<P> {
  return marked<EventMessage<P>>({ kind: "event", name });
}
