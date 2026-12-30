import { marked } from "./source.ts";
import type { Path } from "../path.ts";
import type { Store } from "./store.ts";

declare const boundType: unique symbol;

/** A field of a store to connect to an input. */
export interface Binding<T extends string | boolean> {
  readonly kind: "bind";
  readonly store: Store<any>;
  readonly path: Path;
  readonly [boundType]: T;
}

/** Whether a value can be connected directly. Limited to string and boolean so that any input fits. */
type IsBindable<T> = string extends T
  ? [T] extends [string]
    ? true
    : false
  : boolean extends T
    ? [T] extends [boolean]
      ? true
      : false
    : false;

type IsNullable<T> = null extends T ? true : undefined extends T ? true : false;

/** Paths within the state to fields that can be connected. Cut off by the length of Left so that types containing themselves terminate. */
type PathsOf<S, Left extends readonly unknown[] = [1, 1, 1, 1, 1, 1]> =
  IsNullable<S> extends true
    ? never
    : IsBindable<S> extends true
      ? []
      : Left extends readonly [unknown, ...infer Rest]
        ? [S] extends [readonly (infer E)[]]
          ? [E] extends [{ id: infer I extends string | number }]
            ? [id: I, ...Exclude<PathsOf<E, Rest>, readonly ["id"]>]
            : never
          : [S] extends [object]
            ? string extends keyof S
              ? [key: string, ...PathsOf<S[keyof S], Rest>]
              : { [K in keyof S & string]-?: [K, ...PathsOf<S[K], Rest>] }[keyof S & string]
            : never
        : never;

type ValueAt<S, P> = P extends readonly [infer K, ...infer Rest]
  ? S extends readonly (infer E)[]
    ? ValueAt<E, Rest>
    : K extends keyof S
      ? ValueAt<S[K], Rest>
      : never
  : S;

type BindingAt<S, P> = Binding<[ValueAt<S, P>] extends [string] ? string : boolean>;

/**
 * Connects a field of a store with an input's `value`, `checked` and so on, in both directions.
 * `path` is the way through the state: list field names for nested objects, and give the `id` for array items.
 * Input is accepted only during steps that contain `editable(store)`.
 */
export function bind<S, const P extends PathsOf<S>>(store: Store<S>, ...path: P): BindingAt<S, P> {
  return marked<BindingAt<S, P>>({ kind: "bind", store, path });
}
