// Defining views.
import { build, building, tracking, UNTRACKED } from "./drawing.ts";
import { drawings, drawNewest } from "./hot.ts";
import type { Received, Rendered, View, ViewContext } from "./types.ts";

/** Defines a view. In JSX, use it as `<Name ... />`. */
export function view<P extends object = {}>(
  render: (context: ViewContext, props: P & Received) => Rendered,
): (props: P) => Rendered {
  const draw =
    (props: P): View =>
    (scope) => {
      const { app } = scope;
      const context: ViewContext = {
        ask(source) {
          if (tracking) return tracking(source);
          if (building > 0) {
            throw new Error(UNTRACKED);
          }
          return app.ask(source);
        },
        emit: (event, ...args) => app.emit(event, ...args),
      };
      return build(() => viewIn(render(context, props as P & Received))(scope));
    };
  const create = (props: P) => rendered((scope) => drawNewest(create, scope, props));
  drawings.set(create, draw);
  return create;
}

/** A View made from a JSX expression. Marked to tell it apart from other functions. */
const views = new WeakSet<object>();

/** While making a page on the server, the files whose views are in it. */
let shown: Set<string> | null = null;

export function collectFiles<T>(files: Set<string>, body: () => T): T {
  shown = files;
  try {
    return body();
  } finally {
    shown = null;
  }
}

/** The compiler gives file only when building for the server. */
export function rendered(view: View, file?: string): Rendered {
  if (file) shown?.add(file);
  views.add(view);
  return view as View & Rendered;
}

/** Rendered is really a View. The opposite of rendered. */
export const viewIn = (view: Rendered | View): View => view as View;

export const isRendered = (value: unknown): boolean => typeof value === "function" && views.has(value);
