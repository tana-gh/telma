/** A path within a store's state. Array items are found by id, everything else by field name. */
export type Path = readonly (string | number)[];

type Index = ReadonlyMap<unknown, unknown>;
/** Committed arrays are never modified, so an index by id can be remembered. */
const indexes = new WeakMap<readonly unknown[], Index>();

const idOf = (item: unknown): unknown =>
  typeof item === "object" && item !== null ? (item as { id?: unknown }).id : undefined;

function indexOf(items: readonly unknown[]): Index {
  let index = indexes.get(items);
  if (!index) {
    const found = new Map<unknown, unknown>();
    // If an id appears more than once, use the first.
    for (const item of items) if (!found.has(idOf(item))) found.set(idOf(item), item);
    indexes.set(items, (index = found));
  }
  return index;
}

const has = (value: unknown, key: string | number): value is Record<string | number, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.hasOwn(value, key);

/** Reads from committed state. Gives undefined if an item or field along the way is missing. */
export function valueAt(state: unknown, path: Path): unknown {
  let value = state;
  for (const key of path) {
    if (Array.isArray(value)) value = indexOf(value).get(key);
    else if (has(value, key)) value = value[key];
    else return undefined;
  }
  return value;
}

/** Writes to state that is being modified. If there is nowhere to write, does nothing and returns false. */
export function setAt(draft: unknown, path: Path, value: unknown): boolean {
  let holder = draft;
  for (const key of path.slice(0, -1)) {
    if (Array.isArray(holder)) holder = holder.find((item) => idOf(item) === key);
    else if (has(holder, key)) holder = holder[key];
    else return false;
  }
  const last = path.at(-1);
  if (last === undefined || !has(holder, last)) return false;
  holder[last] = value;
  return true;
}
