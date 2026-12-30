import { expect, test, vi } from "vitest";
import { DiscardPressed, KeepPressed, RetryPressed, SavePressed } from "../examples/articles/messages.ts";
import { fetchArticles, saveArticle } from "../examples/articles/api.ts";
import { head, router } from "../examples/articles/router.tsx";
import { editing, fetching } from "../examples/articles/scenario.ts";
import { routes } from "../examples/articles/routes.ts";
import type { Article } from "../examples/articles/types.ts";
import { App, Articles, Draft } from "../examples/articles/state.ts";
import { bind, createApp, maybe, replace, type Snapshot } from "../src/index.ts";
import { controlled, reload } from "./helpers.ts";

const items: Article[] = [
  { id: 1, title: "One", body: "Text 1" },
  { id: 2, title: "Two", body: "Text 2" },
];
const list = routes.to("list");
const edit = (id: number) => routes.to("edit", { id: String(id) });

function setup(snapshot?: Snapshot) {
  const fetches = controlled<void, Article[]>();
  const saves = controlled<Article, Article>();
  const services = [replace(fetchArticles, fetches.task), replace(saveArticle, saves.task)];
  const app = createApp({ root: App, router, services, ...(snapshot && { snapshot }) });
  const title = () => app.ask(head).title.replace(" - Telma articles", "");
  return { app, title, fetches: fetches.calls, saves: saves.calls };
}

async function setupAt(route: typeof list) {
  const all = setup();
  all.app.emit(routes.NavigateRequested, route);
  await all.fetches[0]!.ok(items);
  return all;
}

test("opens the page first asked for once loading finishes", async () => {
  const { app, title, fetches } = setup();
  app.emit(routes.NavigateRequested, edit(2));
  expect([app.ask(editing).step, title()]).toEqual(["opening", "Loading…"]);
  await fetches[0]!.fail(new Error());
  expect([app.ask(fetching).step, title()]).toEqual(["failed", "Could not load"]);
  app.emit(RetryPressed);
  await fetches[1]!.ok(items);
  expect(app.ask(Draft)).toEqual({ title: "Two", body: "Text 2" });
  expect(title()).toBe("Editing “Two”");
});

test("the title follows the page", async () => {
  const { app, title } = await setupAt(list);
  expect(title()).toBe("All articles");
  for (const path of ["/nothing/here", "/articles/9"]) {
    app.emit(routes.NavigateRequested, routes.parse(new URL(path, "http://a")));
    expect(title()).toBe("Not found");
  }
});

test("an article that does not exist is reported without leaving the page", async () => {
  const { app } = await setupAt(edit(9));
  expect(app.ask(editing).step).toBe("missing");
  expect(app.ask(routes.current)).toEqual(edit(9));
});

test("without changes, moves straight to another article and replaces the draft", async () => {
  const { app } = await setupAt(edit(1));
  app.emit(routes.NavigateRequested, edit(2));
  expect(app.ask(routes.current)).toEqual(edit(2));
  expect(app.ask(Draft).title).toBe("Two");
});

test("with changes, asks first, then keeps the draft on continuing or moves on discarding", async () => {
  const { app } = await setupAt(edit(1));
  app.input(bind(Draft, "title"), "Changed");
  app.emit(routes.NavigateRequested, edit(2));
  expect(app.ask(editing).step).toBe("confirming");
  expect(app.ask(routes.current)).toEqual(edit(1));
  app.emit(KeepPressed);
  expect(app.ask(Draft).title).toBe("Changed");

  app.emit(routes.NavigateRequested, edit(2));
  app.emit(DiscardPressed);
  expect(app.ask(routes.current)).toEqual(edit(2));
  expect(app.ask(Draft).title).toBe("Two");
  expect(app.ask(Articles).items![0]!.title).toBe("One");
});

test("while saving, neither editing nor moving is possible, and a failure returns to editing with the draft kept", async () => {
  const { app, saves } = await setupAt(edit(1));
  app.input(bind(Draft, "title"), "Changed");
  app.emit(SavePressed);
  app.input(bind(Draft, "title"), "Ignored");
  app.emit(routes.NavigateRequested, list);
  expect(app.ask(routes.current)).toEqual(edit(1));
  expect(saves[0]!.args).toEqual({ id: 1, title: "Changed", body: "Text 1" });

  await saves[0]!.fail(new Error());
  expect(app.ask(editing)).toMatchObject({ step: "editing", data: { error: "Could not save" } });
  expect(app.ask(Draft).title).toBe("Changed");

  app.emit(SavePressed);
  await saves[1]!.ok(saves[1]!.args);
  // The list opens once its view is loaded.
  await vi.waitFor(() => expect(app.ask(routes.current)).toEqual(list));
  expect(app.ask(Articles).items![0]!.title).toBe("Changed");
  expect([app.ask(maybe(Draft)), app.ask(maybe(editing))]).toEqual([null, null]);
});

test("state saved during the confirmation can be restored along with the draft", async () => {
  const first = await setupAt(edit(1));
  first.app.input(bind(Draft, "title"), "Changed");
  first.app.emit(routes.NavigateRequested, list);
  const { app } = setup(reload(first.app.snapshot()));
  expect(app.ask(editing).step).toBe("confirming");
  app.emit(KeepPressed);
  expect(app.ask(Draft).title).toBe("Changed");
});
