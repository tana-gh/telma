import { expect, test } from "vitest";
import { createApp, end, scenario, store, when, type End, type Start } from "../src/index.ts";
import { view } from "../src/dom.ts";
import { createRouter, defineRoutes, goTo, preload, type Page } from "../src/router.ts";

// Mistakes that the types find. The code isn't run.
const routes = defineRoutes({
  path: "/",
  children: { home: { path: "" }, users: { path: "users/:user", children: { post: { path: ":post" } } } },
});
const Root = store("root", {});
const V = view(() => null as never);
const taking = scenario<{ a: Start<{ user: string }>; z: End }>("taking", Root, "a", { a: () => [], z: end });
const demanding = scenario<{ a: Start<{ slug: string }> }>("demanding", Root, "a", { a: () => [] });
const fine = { missing: V, children: { home: { view: V }, users: { children: { post: { view: V } } } } };

export function mistakes() {
  routes.url("home");
  routes.url("home", {}, { hash: "x" });
  routes.url("users.post", { user: "a", post: "b" });
  // @ts-expect-error There is no such page
  routes.url("user.post", { user: "a", post: "b" });
  // @ts-expect-error A node with children isn't a page
  routes.url("users", { user: "a" });
  // @ts-expect-error Params are missing
  routes.url("users.post");
  // @ts-expect-error post is missing
  routes.url("users.post", { user: "a" });

  const page = null as unknown as Page<typeof routes.tree>;
  if (page.name === "users.post") page.params.post.trim();
  // @ts-expect-error Only pages under users have it
  void page.params.post;
  when(routes.Navigated).do(($, to) => {
    if (to.name === "missing") to.params.path.trim();
    return $.stay();
  });

  scenario<{ a: {}; b: { n: number } }>("going", Root, "a", {
    a: () => [
      goTo(routes.to("home"), { ok: ($) => $.to("b", { n: 1 }), fail: ($) => $.to("a") }),
      // @ts-expect-error fail is required
      goTo(routes.to("home"), { ok: ($) => $.to("a") }),
      // @ts-expect-error b needs n
      goTo(routes.to("home"), { ok: ($) => $.to("b"), fail: ($) => $.to("a") }),
      // @ts-expect-error A page is needed, not its name
      goTo("home", { ok: ($) => $.to("a"), fail: ($) => $.to("a") }),
    ],
    b: () => [
      preload(routes.to("home")),
      // @ts-expect-error A page is needed, not its name
      preload("home"),
    ],
  });

  createRouter(routes, fine);
  createRouter(routes, {
    ...fine,
    children: { ...fine.children, users: { ...fine.children.users, scenarios: [taking] } },
  });
  const { home } = fine.children;
  createRouter(routes, {
    ...fine,
    redirect: (ask, page) => (page.name === "home" && ask(Root) ? "wait" : null),
    children: {
      ...fine.children,
      home: { ...home, redirect: () => routes.to("users.post", { user: "a", post: "b" }) },
    },
  });
  // @ts-expect-error It must say explicitly that nothing is to be done
  createRouter(routes, { ...fine, redirect: () => {} });
  // @ts-expect-error A page is needed, not its name
  createRouter(routes, { ...fine, redirect: () => "home" });
  // @ts-expect-error missing is required
  createRouter(routes, { children: fine.children });
  // @ts-expect-error The view of home is missing
  createRouter(routes, { ...fine, children: { users: fine.children.users } });
  // @ts-expect-error A page needs a view
  createRouter(routes, { ...fine, children: { ...fine.children, home: {} } });
  const { users } = fine.children;
  const wrong: Parameters<typeof createRouter<typeof routes.tree>>[1]["children"]["users"] = {
    ...users,
    // @ts-expect-error users has user, not slug
    scenarios: [demanding],
  };
  void wrong;
  // @ts-expect-error Nothing at the top has user
  createRouter(routes, { ...fine, scenarios: [taking] });
  // @ts-expect-error What createRouter returns is needed, not the routes
  createApp({ root: Root, router: routes });
}

test("types are checked by pnpm typecheck", () => {
  expect(mistakes).toBeTypeOf("function");
});
