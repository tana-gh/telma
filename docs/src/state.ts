import { command, query, store } from "telmajs";
import type { PackageManager } from "./site.ts";

export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

/** What the reader has chosen. Kept in the browser. */
export const Preferences = store("preferences", {
  state: { theme: "dark" as Theme, packageManager: "npm" as PackageManager },
});
export type PreferencesState = { theme: Theme; packageManager: PackageManager };

/** Exists only while the search is open. */
export const Query = store("query", { state: { text: "", selected: null as string | null } });

/** What an example running in a frame sends. */
export interface DemoReport {
  /** The steps each scenario is in: more than one if callEach runs it several times. */
  steps: Record<string, string[]>;
  /** What moved last, and why. */
  moved: string | null;
  height: number;
}
/** The examples shown so far. moved stays until the next move. */
export const Demos = store("demos", { state: { running: {} as Record<string, DemoReport> } });

/** The long code that is shown whole. */
export const Expanded = store("expanded", { state: { ids: [] as string[] } });

export const App = store("app", { children: [Preferences, Demos, Expanded] });

export const SetPreferences = command(
  "SetPreferences",
  Preferences,
  (state, changes: Partial<PreferencesState>) => void Object.assign(state, changes),
);
export const RecordDemo = command("RecordDemo", Demos, (state, sent: { name: string; report: DemoReport }) => {
  const { name, report } = sent;
  state.running[name] = { ...report, moved: report.moved ?? state.running[name]?.moved ?? null };
});
export const Expand = command("Expand", Expanded, (state, id: string) => {
  state.ids.push(id);
});
export const Select = command("Select", Query, (state, id: string) => {
  state.selected = id;
});

export const otherTheme = query(Preferences, ({ theme }): Theme => (theme === "dark" ? "light" : "dark"));
