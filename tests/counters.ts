// A small app shared by tests: two stores with a number each, and a scenario that locks one of them.
import { command, createApp, event, lock, scenario, store, when, type AppOptions } from "../src/index.ts";

export const A = store("a", { state: { n: 0 } });
export const B = store("b", { state: { n: 0 } });
export const Root = store("root", { children: [A, B] });
export const AddA = command("AddA", A, (s, n: number) => {
  s.n += n;
});
export const AddB = command("AddB", B, (s, n: number) => {
  s.n += n;
});
export const Go = event("Go");
export const Stop = event("Stop");

export const Hold = event("Hold");
export const Release = event("Release");
export const holder = scenario<{ idle: {}; holding: {} }>("holder", Root, "idle", {
  idle: () => [when(Hold).do(($) => $.to("holding"))],
  holding: () => [lock(A), when(Release).do(($) => $.to("idle"))],
});

export const create = (options: Partial<AppOptions> = {}) => createApp({ root: Root, ...options });
