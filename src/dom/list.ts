// Parts that repeat: <For>.
import type { Ask } from "../define/source.ts";
import { accessor, adopting, build, cursor, moveCursor, serving } from "./drawing.ts";
import { adoptInside, closeOf, FRAGMENT, isMark, nodesOf, type Range, rangeOf, removeRange } from "./nodes.ts";
import { openingOf } from "./regions.ts";
import { disposeOnError } from "./scope.ts";
import type { Rendered, Scope, View } from "./types.ts";
import { viewIn } from "./view.ts";

export function each<T>(
  scope: Scope,
  anchor: Node,
  compute: (ask: Ask) => readonly T[],
  keyOf: (item: T) => string | number,
  render: (item: () => T) => Rendered | View,
): void {
  interface Row {
    item: T;
    readonly scope: Scope;
    range: Range;
  }
  let rows = new Map<string | number, Row>();
  const open = openingOf(anchor);
  if (open && adopting) anchor = closeOf(open);

  const update = (next: ReadonlyMap<string | number, T>) => {
    for (const [key, item] of next) {
      const row = rows.get(key)!;
      if (Object.is(row.item, item)) continue;
      row.item = item;
      row.scope.refresh();
    }
  };

  const apply = (items: readonly T[]) => {
    const parent = anchor.parentNode!;
    const next = new Map<string | number, T>();
    for (const item of items) {
      const key = keyOf(item);
      if (next.has(key)) throw new Error(`Duplicate key in a list: "${key}"`);
      next.set(key, item);
    }
    if (hasSameKeys(rows, next)) {
      update(next);
      return;
    }
    // Build everything new first, so that an error leaves the list as it was.
    const created = new Map<string | number, { row: Row; node: Node }>();
    try {
      for (const [key, item] of next) {
        if (rows.has(key)) continue;
        const inner = scope.child();
        const row: Row = { item, scope: inner, range: null as unknown as Range };
        const node = build(() => disposeOnError(inner, () => viewIn(render(accessor(() => row.item)))(inner)));
        row.range = rangeOf(node);
        created.set(key, { row, node });
        if (adopting) dropSeparator();
      }
    } catch (error) {
      for (const { row } of created.values()) row.scope.dispose();
      throw error;
    }

    for (const [key, row] of rows) {
      if (next.has(key)) continue;
      row.scope.dispose();
      removeRange(row.range);
      rows.delete(key);
    }
    if (created.size === 0 && hasSameKeys(rows, next)) {
      update(next);
      return;
    }
    const positions = new Map([...rows.keys()].map((key, i) => [key, i]));
    const previous = rows;
    rows = new Map([...next.keys()].map((key) => [key, created.get(key)?.row ?? previous.get(key)!]));

    if (adopting) return;
    if (serving) {
      for (const { node } of created.values()) {
        const isSeries = node.nodeType === FRAGMENT;
        parent.insertBefore(node, anchor);
        if (isSeries) parent.insertBefore(serving.createComment(SEPARATOR), anchor);
      }
      return;
    }

    // Moving an element makes it lose focus, so give it back afterwards.
    const focused = document.activeElement;
    // Moving also resets scrolling and the like, so leave as many rows as possible where they are.
    const staying = longestIncreasing([...next.keys()].flatMap((key) => positions.get(key) ?? []));
    let after = anchor;
    for (const [key, { range }] of [...rows].reverse()) {
      const made = created.get(key);
      if (made) parent.insertBefore(made.node, after);
      else if (!staying.has(positions.get(key)!)) {
        for (const node of nodesOf(range)) parent.insertBefore(node, after);
      }
      after = range.first;
    }
    if (focused instanceof HTMLElement && focused !== document.activeElement && parent.contains(focused)) {
      focused.focus({ preventScroll: true });
    }

    update(next);
  };
  scope.watch(compute, (items) => {
    if (adopting) adoptInside(open, () => apply(items));
    else apply(items);
  });
}

/** Whether the two have the same keys in the same order. */
function hasSameKeys(a: ReadonlyMap<unknown, unknown>, b: ReadonlyMap<unknown, unknown>): boolean {
  if (a.size !== b.size) return false;
  const others = b.keys();
  for (const key of a.keys()) if (key !== others.next().value) return false;
  return true;
}

/** The largest set of values that are already in increasing order. No value appears twice. */
function longestIncreasing(values: readonly number[]): ReadonlySet<number> {
  /** The index of the smallest value that ends an increasing run of each length. */
  const ends: number[] = [];
  /** For each index, the index before it in its run. */
  const before: number[] = [];
  values.forEach((value, i) => {
    let low = 0;
    let high = ends.length;
    // Rows are usually in order already.
    if (high > 0 && values[ends[high - 1]!]! < value) low = high;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[ends[middle]!]! < value) low = middle + 1;
      else high = middle;
    }
    before.push(low > 0 ? ends[low - 1]! : -1);
    ends[low] = i;
  });
  const found = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) found.add(values[i]!);
  return found;
}

/** Comes after a row that is a series, so that text in neighboring rows doesn't merge. */
const SEPARATOR = ",";

function dropSeparator(): void {
  const separator = cursor;
  if (!isMark(separator, SEPARATOR)) return;
  moveCursor(separator.nextSibling);
  separator.remove();
}
