import { encodeKey } from "../runtime/paths.ts";
import type { Command, payloadType } from "./message.ts";
import type { Migrate, Migration } from "./migrate.ts";
import { marked, type valueType } from "./source.ts";
import { assertStoreName, type Store } from "./store.ts";

/** Returns the same object for the same keys as long as anything refers to it. To remember one beyond that, use its definition. */
interface Chosen<T> {
  readonly choose: (keys: readonly (string | number)[]) => T;
}

/** A definition for placing any number of stores of the same shape. It can't be read or written until `at` chooses one. */
export interface StoreEach<S, K extends readonly string[] = readonly string[]> extends Chosen<Store<S>> {
  readonly kind: "storeEach";
  readonly name: string;
  readonly keys: K;
  readonly [valueType]: S;
}

/** A command that changes the state of a `storeEach`. Choose the target with `at` before sending it. */
export interface CommandEach<P, K extends readonly string[] = readonly string[]> extends Chosen<Command<P>> {
  readonly kind: "commandEach";
  readonly name: string;
  readonly owner: StoreEach<any, K>;
  readonly [payloadType]: P;
}

export function chosen<T extends object>(
  create: (keys: readonly (string | number)[], id: string) => T,
): Chosen<T>["choose"] {
  // On a server definitions live as long as the process, so forget the ones nothing refers to anymore.
  const found = new Map<string, WeakRef<T>>();
  const registry = new FinalizationRegistry<string>((id) => {
    // Another may have been created for the same keys in the meantime.
    if (!found.get(id)?.deref()) found.delete(id);
  });
  return (keys) => {
    const id = keys.map(encodeKey).join(",");
    const known = found.get(id)?.deref();
    if (known) return known;
    const one = create(keys, id);
    found.set(id, new WeakRef(one));
    registry.register(one, id);
    return one;
  };
}

/**
 * A definition for placing one store of the same shape per item. Choose one with `at(definition, key)` and place it with `own`.
 * If there are two or more keys, list their names in `keys`. Pass them to `at` in this order.
 *
 * ```ts
 * const Draft = storeEach("draft", { state: { text: "" } });
 * const row = scenario<{ editing: Start<{ id: string }> }>("row", App, "editing", {
 *   editing: ({ id }) => [own(at(Draft, id)), editable(at(Draft, id))],
 * });
 * ```
 */
export function storeEach<
  S extends object,
  const K extends readonly [string, ...string[]] = readonly ["key"],
  const F extends readonly Migration[] = readonly Migration[],
>(name: string, config: { state: S; keys?: K; migrate?: Migrate<S, F> }): StoreEach<S, K> {
  assertStoreName(name);
  const { keys = ["key"], state, migrate = [] } = config;
  const each: StoreEach<S, K> = marked<StoreEach<S, K>>({
    kind: "storeEach",
    name,
    keys,
    choose: chosen((given, id) => {
      if (given.length !== keys.length) {
        throw new Error(`"${name}" takes ${keys.length} key(s) (${keys.join(", ")})`);
      }
      return { kind: "store", name: `${name}[${id}]`, initial: state, children: [], migrations: migrate, each };
    }),
  });
  return each;
}

type KeysOf<K extends readonly string[]> = { readonly [I in keyof K]: string | number };

/** Chooses the store for the given keys from a `storeEach` definition. Use it as an ordinary store. */
export function at<S, K extends readonly string[]>(each: StoreEach<S, K>, ...keys: KeysOf<K>): Store<S>;
/** Chooses the command for the given keys from one defined for a `storeEach`. Send it like any other. */
export function at<P, K extends readonly string[]>(each: CommandEach<P, K>, ...keys: KeysOf<K>): Command<P>;
export function at(each: Chosen<any>, ...keys: (string | number)[]): any {
  return each.choose(keys);
}
