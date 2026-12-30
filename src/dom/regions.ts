// Parts whose contents change as a whole: <Show> and <Switch>.
import type { Ask } from "../define/source.ts";
import { accessor, adopting, build, cursor, Mismatch, moveCursor, serving } from "./drawing.ts";
import { adoptInside, closeOf, endOf, isOpen, make, type Range, rangeOf, removeRange, seriesOf } from "./nodes.ts";
import { disposeOnError } from "./scope.ts";
import { insert } from "./template.ts";
import type { Children, Rendered, Scope, View } from "./types.ts";
import { isRendered, viewIn } from "./view.ts";

/** For a part whose contents change. On the server, encloses it; when adopting, returns its "[". */
export function openingOf(anchor: Node): Comment | null {
  if (serving) {
    const open = serving.createComment("[");
    anchor.parentNode!.insertBefore(open, anchor);
    anchor.nodeValue = "]";
    return open;
  }
  if (!adopting) return null;
  if (!isOpen(anchor)) throw new Mismatch("the start of a part is missing");
  return anchor;
}

type Render = (value: () => any) => Rendered | View;

/**
 * Puts one display right before anchor, reused as long as key stays the same.
 * kind tells which of several displays it is, to notice when the HTML from the server shows a different one.
 */
function region<T>(
  scope: Scope,
  anchor: Node,
  compute: (ask: Ask) => T,
  describe: (result: T) => { key: unknown; value: unknown; render: Render | null; kind?: number },
): void {
  const open = openingOf(anchor);
  if (open && adopting) anchor = closeOf(open);
  let current: { key: unknown; value: unknown; scope: Scope; range: Range } | null = null;
  scope.watch(compute, (result) => {
    const { key, value, render, kind = 0 } = describe(result);
    if (current && render && Object.is(current.key, key)) {
      current.value = value;
      current.scope.refresh();
      return;
    }
    if (current) {
      current.scope.dispose();
      removeRange(current.range);
      current = null;
    }
    const mark = `[${render ? kind : ""}`;
    if (serving) open!.nodeValue = mark;
    else if (adopting && open!.nodeValue !== mark) throw new Mismatch("a different part is shown");
    if (!render) return;
    const inner = scope.child();
    const next = { key, value, scope: inner, range: null as unknown as Range };
    const create = () => build(() => disposeOnError(inner, () => viewIn(render(accessor(() => next.value)))(inner)));
    if (adopting) {
      adoptInside(open, () => (next.range = rangeOf(create())));
      current = next;
      return;
    }
    const node = create();
    next.range = rangeOf(node);
    current = next;
    anchor.parentNode!.insertBefore(node, anchor);
  });
}

export function show(
  scope: Scope,
  anchor: Node,
  compute: (ask: Ask) => unknown,
  children: Render | Children,
  keyOf: (value: any) => unknown = () => true,
): void {
  const render: Render =
    typeof children === "function" && !isRendered(children)
      ? (children as Render)
      : () => (inner) => {
          if (adopting) {
            const first = cursor;
            if (!first) throw new Mismatch("some elements are missing");
            const last = endOf(first);
            moveCursor(last.nextSibling);
            insert(inner, first as ChildNode, children);
            return seriesOf(first, last);
          }
          const holder = make().createDocumentFragment();
          const marker = make().createComment("");
          holder.append(marker);
          insert(inner, marker, children);
          return holder;
        };
  region(scope, anchor, compute, (value) =>
    value ? { key: keyOf(value), value, render } : { key: null, value, render: null },
  );
}

export function steps(
  scope: Scope,
  anchor: Node,
  compute: (ask: Ask) => { readonly step: string; readonly data: unknown } | string,
  written: Readonly<Record<string, Render | string | null>>,
): void {
  // A string can be anything, including names that every object has, such as "constructor".
  const cases = new Map(Object.entries(written));
  /** Follows the names of other steps to find the step that really has a display. */
  const resolve = (step: string): string => {
    const visited = new Set<string>();
    let at = step;
    for (let next = cases.get(at); typeof next === "string"; next = cases.get(at)) {
      visited.add(at);
      if (visited.has(next)) {
        throw new Error(
          `Steps of <Switch> refer to each other, so there is nothing to show: ${[...visited].join(" -> ")} -> ${next}`,
        );
      }
      at = next;
    }
    return at;
  };
  const names = [...cases.keys()];
  for (const name of names) resolve(name);

  region(scope, anchor, compute, (on) => {
    const key = resolve(typeof on === "string" ? on : on.step);
    return {
      key,
      value: typeof on === "string" ? on : on.data,
      render: (cases.get(key) as Render | null | undefined) ?? null,
      kind: names.indexOf(key),
    };
  });
}
