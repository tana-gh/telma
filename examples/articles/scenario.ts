// Scenarios: what to wait for, and which step to go to when it happens.
import { editable, end, own, run, scenario, when, type Context, type End, type Start } from "telmajs";
import { goTo, preload, type Page } from "telmajs/router";
import { Articles, App, Draft } from "./state.ts";
import { SetArticles, PutArticle, SavePressed, RetryPressed, DiscardPressed, KeepPressed } from "./messages.ts";
import { routes } from "./routes.ts";
import type { Article } from "./types.ts";
import { fetchArticles, saveArticle } from "./api.ts";

type Fetching = { loading: {}; failed: {}; ready: {} };

/** Gets the articles. Runs on every page. */
export const fetching = scenario<Fetching>("fetching", App, "loading", {
  loading: () => [
    run(fetchArticles, undefined, {
      ok: ($, items) => $.send(SetArticles, items).to("ready"),
      fail: ($) => $.to("failed"),
      onRestore: "rerun",
    }),
  ],
  failed: () => [when(RetryPressed).do(($) => $.to("loading"))],
  ready: () => [],
});

type Editing = {
  opening: Start<{ id: string }>;
  missing: { id: string };
  editing: { original: Article; error?: string };
  confirming: { original: Article; next: Page<typeof routes.tree> };
  saving: { original: Article; article: Article };
  leaving: { original: Article };
  left: End;
};

function isDirty($: Context<Editing>, original: Article): boolean {
  const { title, body } = $.ask(Draft);
  return title !== original.title || body !== original.body;
}

/** Edits one article. Runs only on its page: it ends on leaving, and starts anew for another article. */
export const editing = scenario<Editing>("editing", App, "opening", ({ during }) => ({
  opening: ({ id }) => [
    when(Articles, ({ items }) => items !== null).do(($, { items }) => {
      const original = items!.find((article) => String(article.id) === id);
      return original ? $.to("editing", { original }) : $.to("missing", { id });
    }),
  ],

  missing: () => [],

  ...during(({ original: { title, body } }) => [own(Draft, { title, body })], {
    editing: ({ original }) => [
      editable(Draft),
      when(routes.NavigateRequested).do(($, next) =>
        isDirty($, original) ? $.to("confirming", { original, next }) : $.sendOrSkip(routes.Navigate, next),
      ),
      when(SavePressed).do(($) => $.to("saving", { original, article: { ...original, ...$.ask(Draft) } })),
    ],

    confirming: ({ original, next }) => [
      when(DiscardPressed).do(($) => $.sendOrSkip(routes.Navigate, next)),
      when(KeepPressed).do(($) => $.to("editing", { original })),
      when(routes.NavigateRequested).do(($, next) => $.to("confirming", { original, next })),
    ],

    saving: ({ original, article }) => [
      preload(routes.to("list")),
      run(saveArticle, article, {
        ok: ($, saved) => $.send(PutArticle, saved).to("leaving", { original: saved }),
        fail: ($) => $.to("editing", { original, error: "Could not save" }),
        onRestore: "rerun",
      }),
      // Without this, a link would leave the page while saving.
      when(routes.NavigateRequested).do(($) => $.stay()),
    ],

    leaving: ({ original }) => [
      goTo(routes.to("list"), {
        ok: ($) => $.to("left"),
        fail: ($) => $.to("editing", { original, error: "Saved, but could not open the list" }),
      }),
    ],
  }),

  left: end,
}));
