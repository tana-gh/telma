// Everything the reader can do other than moving between pages.
import { editable, elapsed, event, maybe, own, query, run, scenario, type Scenario, when } from "telmajs";
import { routes } from "./pages.ts";
import { find, loadSearch, type Found } from "./search.ts";
import type { PackageManager } from "./site.ts";
import {
  App,
  type DemoReport,
  Expand,
  otherTheme,
  type PreferencesState,
  Query,
  RecordDemo,
  Select,
  SetPreferences,
} from "./state.ts";

// ---- Preferences ----

export const PreferencesFound = event<Partial<PreferencesState>>("PreferencesFound");
export const ThemePressed = event("ThemePressed");
export const PackageManagerChosen = event<PackageManager>("PackageManagerChosen");

const preferences = scenario<{ ready: {} }>("preferences", App, "ready", {
  ready: () => [
    when(PreferencesFound).do(($, saved) => $.sendOrSkip(SetPreferences, saved)),
    when(ThemePressed).do(($) => $.sendOrSkip(SetPreferences, { theme: $.ask(otherTheme) })),
    when(PackageManagerChosen).do(($, packageManager) => $.sendOrSkip(SetPreferences, { packageManager })),
  ],
});

// ---- The menu on narrow screens ----

export const MenuPressed = event("MenuPressed");
export const MenuDismissed = event("MenuDismissed");

export const menu = scenario<{ closed: {}; open: {} }>("menu", App, "closed", {
  closed: () => [when(MenuPressed).do(($) => $.to("open"))],
  open: () => [
    when(MenuPressed).do(($) => $.to("closed")),
    when(MenuDismissed).do(($) => $.to("closed")),
    when(routes.Navigated).do(($) => $.to("closed")),
  ],
});

// ---- Copying code ----

export const CopyPressed = event<{ id: string; text: string }>("CopyPressed");

type Copying = {
  idle: {};
  copying: { id: string; text: string };
  copied: { id: string };
  failed: { id: string };
};

export const copying = scenario<Copying>("copying", App, "idle", ({ during }) =>
  during(() => [when(CopyPressed).do(($, pressed) => $.to("copying", pressed))], {
    idle: () => [],
    copying: ({ id, text }) => [
      run(
        ({ text }: { text: string }) => navigator.clipboard.writeText(text),
        { text },
        {
          ok: ($) => $.to("copied", { id }),
          fail: ($) => $.to("failed", { id }),
          onRestore: ($) => $.to("idle"),
        },
      ),
    ],
    copied: () => [when(elapsed(2000)).do(($) => $.to("idle"))],
    failed: () => [when(elapsed(2000)).do(($) => $.to("idle"))],
  }),
);

// ---- Examples ----

export const DemoReported = event<{ name: string; report: DemoReport }>("DemoReported");
export const CodeExpanded = event<string>("CodeExpanded");

const demos = scenario<{ ready: {} }>("demos", App, "ready", {
  ready: () => [
    when(DemoReported).do(($, sent) => $.sendOrSkip(RecordDemo, sent)),
    when(CodeExpanded).do(($, id) => $.sendOrSkip(Expand, id)),
  ],
});

// ---- Search ----

export const SearchRequested = event("SearchRequested");
export const SearchDismissed = event("SearchDismissed");
/** Moves the selection by this many results. */
export const SelectionMoved = event<number>("SelectionMoved");

/** Reads the scenario too, since what has been loaded isn't part of the state. */
export const results = query(App, (_, ask): Found[] =>
  ask(search).step === "ready" ? find(ask(maybe(Query))?.text ?? "") : [],
);
/** The result that Enter follows. */
export const selected = query(App, (_, ask): Found | null => {
  const all = ask(results);
  return all.find(({ id }) => id === ask(maybe(Query))?.selected) ?? all[0] ?? null;
});

type Search = { closed: {}; loading: {}; ready: {}; failed: {} };

export const search: Scenario<Search> = scenario<Search>("search", App, "closed", ({ during }) => ({
  closed: () => [when(SearchRequested).do(($) => $.to("loading"))],

  // What is typed while loading is kept.
  ...during(
    () => [
      own(Query),
      editable(Query),
      when(SearchDismissed).do(($) => $.to("closed")),
      when(routes.Navigated).do(($) => $.to("closed")),
    ],
    {
      loading: () => [
        run(
          loadSearch,
          {},
          {
            ok: ($) => $.to("ready"),
            fail: ($) => $.to("failed"),
            onRestore: "rerun",
          },
        ),
      ],
      ready: () => [
        when(SelectionMoved).do(($, by) => {
          const all = $.ask(results);
          const current = $.ask(selected);
          if (!current) return $.stay();
          const index = (all.indexOf(current) + by + all.length) % all.length;
          return $.sendOrSkip(Select, all[index]!.id);
        }),
      ],
      failed: () => [],
    },
  ),
}));

export const scenarios = [preferences, menu, copying, demos, search];
