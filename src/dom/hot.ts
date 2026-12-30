// Replacing views in place during development.
import { adopting, update } from "./drawing.ts";
import { rangeOf, seriesOf } from "./nodes.ts";
import type { Scope, View } from "./types.ts";

/** Groups the definitions of one view from before and after changes. */
interface Family {
  draw: (props: any) => View;
  /** For each place it is shown, a function that redraws it. The value is a number that is smaller for outer ones. */
  readonly redraws: Map<() => void, number>;
}

export const drawings = new WeakMap<object, (props: any) => View>();

const families = new WeakMap<object, Family>();

let drawn = 0;

/** Draws a view, by its newest definition if hot has replaced it. */
export function drawNewest(create: object, scope: Scope, props: unknown): Node {
  const family = families.get(create);
  return family ? replaceable(scope, family, props) : drawings.get(create)!(props)(scope);
}

/** Puts markers before and after, so that only what is between them can be redrawn. */
function replaceable(scope: Scope, family: Family, props: unknown): Node {
  const start = document.createComment("");
  const end = document.createComment("");
  // Take a number before the views inside do.
  const order = drawn++;
  let inner: Scope;
  const draw = () => {
    inner = scope.child();
    end.parentNode!.insertBefore(family.draw(props)(inner), end);
  };
  const redraw = () =>
    update(() => {
      inner.dispose();
      while (start.nextSibling !== end) start.nextSibling!.remove();
      draw();
    });
  family.redraws.set(redraw, order);
  scope.onDispose(() => family.redraws.delete(redraw));
  if (adopting) {
    inner = scope.child();
    const { first, last } = rangeOf(family.draw(props)(inner));
    (first as ChildNode).before(start);
    (last as ChildNode).after(end);
    return seriesOf(start, end);
  }
  const holder = document.createDocumentFragment();
  holder.append(start, end);
  draw();
  return holder;
}

interface HotContext {
  readonly data: { families?: Record<string, Family>; exported?: readonly string[] };
  invalidate(): void;
}

/** Called by the compiler at the end of the file, in development only. From the second time on, redraws the views being shown with their new definitions. */
export function hot(context: HotContext, views: Readonly<Record<string, object>>, exported: readonly string[]): void {
  const { data } = context;
  const previous = data.families ?? {};
  const lost = data.exported?.some((name) => !exported.includes(name)) ?? false;
  const next: Record<string, Family> = {};
  for (const [name, create] of Object.entries(views)) {
    const draw = drawings.get(create)!;
    const family = previous[name] ?? { draw, redraws: new Map() };
    family.draw = draw;
    families.set(create, family);
    next[name] = family;
  }
  data.families = next;
  data.exported = exported;
  if (lost) {
    // Another file may be using a view that no longer exists.
    context.invalidate();
    return;
  }
  // Redraw from the outside. Inner ones are then created anew and drop out of the list.
  Object.values(next)
    .flatMap((family) => [...family.redraws].map(([redraw, order]) => ({ family, redraw, order })))
    .sort((a, b) => a.order - b.order)
    .forEach(({ family, redraw }) => {
      if (!family.redraws.has(redraw)) return;
      try {
        redraw();
      } catch (error) {
        console.error(error);
      }
    });
}
