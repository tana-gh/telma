// A small app shared by tests: a list of ids to run scenarios for, a log, and a scenario that locks them.
import { command, createApp, event, lock, query, scenario, store, when, type AppOptions } from "../src/index.ts";

export const List = store("list", { state: { ids: [] as string[], log: [] as string[] } });
export const Root = store("root", { children: [List] });
export const SetIds = command("SetIds", List, (s, ids: string[]) => void (s.ids = ids));
export const Log = command("Log", List, (s, text: string) => void s.log.push(text));
export const Remove = command("Remove", List, (s, id: string) => void (s.ids = s.ids.filter((x) => x !== id)));
export const items = query(List, (s) => s.ids);

export const Locked = event("Locked");
export const Unlocked = event("Unlocked");
export const locker = scenario<{ idle: {}; held: {} }>("locker", Root, "idle", {
  idle: () => [when(Locked).do(($) => $.to("held"))],
  held: () => [lock(List), when(Unlocked).do(($) => $.to("idle"))],
});

/** Also collects the errors reported to onError. */
export const start = (options: Omit<AppOptions, "root">) => {
  const errors: unknown[] = [];
  const app = createApp({ root: Root, onError: (e) => errors.push(e), ...options });
  return { app, errors };
};
