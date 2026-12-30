import type { StoreEach } from "./each.ts";
import type { Migrate, Migration } from "./migrate.ts";
import { marked, type Source } from "./source.ts";

/** A definition made with `store`. S is the type of its state. The state itself is held by the app. */
export interface Store<S> extends Source<S> {
  readonly kind: "store";
  readonly name: string;
  readonly initial: S;
  readonly children: readonly Store<any>[];
  readonly migrations: readonly Migration[];
  /** The `storeEach` definition it was chosen from. Any number can be placed from one definition. */
  readonly each?: StoreEach<any>;
}

/**
 * A store that owns state. Give it children to split the state up.
 *
 * The state is always an object, so put a value that may be missing in a field: `{ user: null as User | null }`.
 * Leave `state` out for a store that only groups its children.
 *
 * Each time the shape of the state changes, append a conversion from the previous shape to `migrate`.
 * The length of the list is the version number, so never remove or reorder what you have added.
 * If you only added fields, you don't need one: they are filled in with their initial values.
 */
export function store<S extends object = {}, const F extends readonly Migration[] = readonly Migration[]>(
  name: string,
  config: {
    state?: S;
    children?: readonly Store<any>[];
    migrate?: Migrate<S, F>;
  } = {},
): Store<S> {
  assertStoreName(name);
  return marked<Store<S>>({
    kind: "store",
    name,
    initial: config.state ?? {},
    children: config.children ?? [],
    migrations: config.migrate ?? [],
  });
}

export function assertStoreName(name: string): void {
  if (name === "" || /[/[\]]/.test(name)) {
    throw new Error(`A store name cannot be empty or contain "/", "[" or "]": "${name}"`);
  }
}
