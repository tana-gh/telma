import type { App, Watcher } from "../app.ts";
import type { Ask } from "../define/source.ts";
import { trackWith, update } from "./drawing.ts";
import type { Scope } from "./types.ts";

export function createScope(app: App, onDispose?: () => void, depth = 0): Scope {
  const watchers = new Set<Watcher>();
  const children = new Set<Scope>();
  const cleanups: (() => void)[] = [];
  const scope: Scope = {
    app,
    depth,
    watch(compute, apply) {
      const tracked = (ask: Ask) => trackWith(ask, () => compute(ask));
      watchers.add(app.watch(tracked, (value) => update(() => apply(value))));
    },
    child() {
      const child = createScope(app, () => children.delete(child), scope.depth);
      children.add(child);
      return child;
    },
    onDispose(cleanup) {
      cleanups.push(cleanup);
    },
    refresh() {
      for (const watcher of [...watchers]) watcher.refresh();
      for (const child of [...children]) child.refresh();
    },
    dispose() {
      for (const watcher of watchers) watcher.dispose();
      watchers.clear();
      for (const child of [...children]) child.dispose();
      for (const cleanup of cleanups.splice(0)) cleanup();
      onDispose?.();
    },
  };
  return scope;
}

/** Ends what was already subscribed if building the contents of scope fails partway. */
export function disposeOnError<T>(scope: Scope, body: () => T): T {
  try {
    return body();
  } catch (error) {
    scope.dispose();
    throw error;
  }
}
