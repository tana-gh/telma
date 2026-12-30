import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import * as articlesMessages from "../examples/articles/messages.ts";
import { fetchArticles, saveArticle } from "../examples/articles/api.ts";
import { router } from "../examples/articles/router.tsx";
import { editing } from "../examples/articles/scenario.ts";
import { routes } from "../examples/articles/routes.ts";
import * as articlesState from "../examples/articles/state.ts";
import * as reauthApi from "../examples/reauth/api.ts";
import * as reauthMessages from "../examples/reauth/messages.ts";
import * as reauthScenario from "../examples/reauth/scenario.ts";
import * as reauthState from "../examples/reauth/state.ts";
import { SessionExpired } from "../examples/reauth/types.ts";
import { analyze, type Flow } from "../src/devtools/flow.ts";
import { render, renderScenario } from "../src/devtools/render.ts";
import { bind, createApp, maybe, replace, secret, type App } from "../src/index.ts";
import { pickFrom } from "./helpers.ts";

const articles = { ...articlesState, ...articlesMessages };
const reauth = { ...reauthState, ...reauthMessages, ...reauthApi, ...reauthScenario };
const filesOf = (example: string) => ["state", "messages", "scenario"].map((name) => `examples/${example}/${name}.ts`);

// ---- Comparing with what actually happens ----

/** Checks that every move that happened is in flow, and that every move in flow happened. */
function compare(flow: Flow, histories: App["history"][], never: readonly string[] = []): void {
  const describe = (scenario: string, from: string, to: string | null, sends: string[]) =>
    `${scenario}: ${from} -> ${to} [${sends}]`;
  const expected = new Set(
    flow.scenarios.flatMap(({ name, steps }) =>
      steps.flatMap((step) =>
        step.edges
          .filter(({ on, to }) => to !== null && !(on.kind === "run" && on.outcome === "restore"))
          .map(({ to, sends }) =>
            describe(
              name,
              step.name,
              to,
              sends.map((m) => m.name),
            ),
          ),
      ),
    ),
  );
  const happened = new Set(
    histories.flat().flatMap(({ cause, messages, moves }) => {
      const sends = messages.map((m) => m.name);
      if (cause.type === "send" || cause.type === "emit") sends.shift();
      return moves
        .filter(({ from }) => from !== null)
        .map(({ scenario, from, to }) =>
          describe(
            scenario
              .replace(/\[.*\]/, "")
              .split("/")
              .at(-1)!,
            from!,
            to,
            sends,
          ),
        );
    }),
  );
  expect([...happened, ...never].sort()).toEqual([...expected].sort());
}

test("articles example: the analyzed moves match those seen while acting at random", async () => {
  const histories = [];
  for (let seed = 1; seed <= 30; seed++) {
    const pick = pickFrom(seed);
    const items = [1, 2].map((id) => ({ id, title: `${id}`, body: "" }));
    const waiting: ((ok: boolean) => void)[] = [];
    const later = <T>(value: T) =>
      new Promise<T>((resolve, reject) => {
        waiting.push((ok) => (ok ? resolve(value) : reject(new Error())));
      });
    const services = [replace(fetchArticles, () => later(items)), replace(saveArticle, (article) => later(article))];
    const app = createApp({ root: articles.App, router, services });
    for (let i = 0; i < 80; i++) {
      const pages = [
        routes.to("list"),
        routes.to("edit", { id: "1" }),
        routes.to("edit", { id: "2" }),
        routes.to("edit", { id: "9" }),
      ];
      const step = app.ask(maybe(editing))?.step;
      pick([
        () => app.emit(routes.NavigateRequested, pick(pages)),
        () => app.emit(pick([articles.SavePressed, articles.RetryPressed])),
        () => app.emit(pick([articles.DiscardPressed, articles.KeepPressed])),
        () => step === "editing" && app.input(bind(articles.Draft, "title"), `${i}`),
        () => waiting.splice(0).forEach((settle) => settle(pick([true, false]))),
      ])();
      await new Promise((resolve) => setImmediate(resolve));
    }
    histories.push(app.history);
    app.dispose();
  }
  // The file with the view of the list can always be read here.
  compare(analyze(filesOf("articles")), histories, ["editing: leaving -> editing []"]);
});

test("reauth example: the analyzed moves match those seen while acting at random", async () => {
  const histories = [];
  for (let seed = 1; seed <= 30; seed++) {
    const pick = pickFrom(seed);
    const waiting: ((error: Error | null) => void)[] = [];
    const later = <T>(value: T) =>
      new Promise<T>((resolve, reject) => {
        waiting.push((error) => (error ? reject(error) : resolve(value)));
      });
    const { checkout } = reauth;
    const app = createApp({
      root: reauth.App,
      scenarios: [checkout, reauth.refresh, reauth.coupon],
      services: [
        replace(reauth.pay, () => later({ receipt: "r" })),
        replace(reauth.verify, () => later(undefined)),
        replace(reauth.fetchPrices, () => later({})),
      ],
    });
    for (let i = 0; i < 80; i++) {
      const { step } = app.ask(checkout);
      pick([
        () => app.emit(pick([reauth.AddPressed, reauth.CheckoutPressed, reauth.RefreshPressed, reauth.CouponPressed])),
        () => app.emit(pick([reauth.LoginSubmitted, reauth.LoginSubmitted, reauth.LoginCancelled])),
        () => step === "reauth" && app.emit(reauth.CodeTyped, secret("1")),
        () => waiting.splice(0).forEach((settle) => settle(pick([null, new Error(), new SessionExpired()]))),
      ])();
      await new Promise((resolve) => setImmediate(resolve));
    }
    histories.push(app.history);
    app.dispose();
  }
  compare(analyze(filesOf("reauth")), histories);
});

// ---- Different ways of writing ----

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

function analyzed(files: string | Record<string, string>): Flow {
  const dir = mkdtempSync(join(tmpdir(), "telma-flow-"));
  directories.push(dir);
  const all = typeof files === "string" ? { "main.tsx": files } : files;
  const paths = Object.entries(all).map(([name, text]) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  });
  return analyze(paths);
}

const HEAD = `
  import { call, command, end, event, isLocked, lock, maybe, own, query, run, scenario, store, when } from "telmajs";
  import { view } from "telmajs/dom";
  const M = store("m", { state: { n: 0 } });
  const A = command("A", M, () => {});
  const B = command("B", M, () => {});
  const X = event("X");
  const Y = event("Y");
`;

/** Returns the paths out of step a as "trigger -> destination [sent]". */
function edgesOf(flow: Flow, at = "a"): string[] {
  const step = flow.scenarios[0]!.steps.find(({ name }) => name === at)!;
  return step.edges
    .map(({ on, to, sends }) => {
      const cause =
        on.kind === "event" ? on.message.name : on.kind === "call" ? on.exit : on.kind === "run" ? on.outcome : on.kind;
      return `${cause} -> ${to ?? "stays"} [${sends.map((m) => m.name)}]`;
    })
    .sort();
}
const handler = (body: string, before = "") =>
  analyzed(`${HEAD}${before}
    scenario("s", M, "a", { a: () => [when(X).do(${body})], b: () => [], c: () => [] });`);

describe("paths through handlers", () => {
  test.each<[string, string, string[], string?]>([
    [
      "sends of different branches are not mixed",
      `($) => $.ask(M).n ? $.trySend(A).to("b") : $.to("c")`,
      ["X -> b [A]", "X -> c []"],
    ],
    [
      "an early return",
      `($) => { if ($.ask(M).n) return; $.trySend(A); return $.to("b"); }`,
      ["X -> b [A]", "X -> stays []"],
    ],
    [
      "&& and conditions inside expressions",
      `($) => { $.ask(M).n && $.trySend(A); return $.to($.now() ? "b" : "c"); }`,
      ["X -> b [A]", "X -> b []", "X -> c [A]", "X -> c []"],
    ],
    [
      "a destructured $",
      `({ trySend, to, ask }) => { trySend(ask(M).n ? A : B); return to("b"); }`,
      ["X -> b [A]", "X -> b [B]"],
    ],
    [
      "fallthrough and break in switch",
      `($, v) => {
      switch (v) { case 1: $.trySend(A); case 2: $.trySend(B); break; default: return $.to("c"); }
      return $.to("b");
    }`,
      ["X -> b [A,B]", "X -> b [B]", "X -> c []"],
    ],
    [
      "try and throw",
      `($) => {
      try { if ($.ask(M).n) throw 0; $.trySend(A); } catch { return $.to("c"); }
      if ($.now()) throw new Error();
      return $.to("b");
    }`,
      ["X -> b [A]", "X -> c [A]", "X -> c []"],
    ],
    [
      "loops and forEach",
      `($, list) => { list.forEach((i) => $.trySend(A)); for (const i of list) $.trySend(B); }`,
      ["X -> stays [A,B]", "X -> stays [A]", "X -> stays [B]", "X -> stays []"],
    ],
    ["a send that may be skipped", `($) => $.ask(M).n ? $.sendOrSkip(A) : $.to("b")`, ["X -> stays [A]", "X -> b []"]],
    [
      "$ and a destination passed to a helper",
      `($) => go($.trySend(A), "b")`,
      ["X -> b [A,B]"],
      `const go = ($, step) => { const next = () => $.to(step); $.trySend(B); return next(); };`,
    ],
    [
      "when refused, starts over from the beginning of the handler",
      `($, v) => v.ok ? $.trySend(A).to("b").locked(($) => $.trySend(B).stay().locked(($) => $.to("c"))) : $.stay()`,
      ["X -> b [A]", "X -> c []", "X -> stays [B]", "X -> stays []"],
    ],
    [
      "when refused, what was sent before trySend is undone too",
      `($) => { $.emit(Y); return $.trySend(A).to("b").locked(($) => $.to("c")); }`,
      ["X -> b [Y,A]", "X -> c []"],
    ],
    ["emit and send", `($) => $.send(A).emit(Y).to("b")`, ["X -> b [A,Y]"]],
    [
      "a recursive helper",
      `loop`,
      ["X -> b []", "X -> stays []"],
      `function loop($) { return $.ask(M).n ? loop($) : $.to("b"); }`,
    ],
  ])("%s", (_, body, expected, before) => {
    const flow = handler(body, before);
    expect(edgesOf(flow)).toEqual([...expected].sort());
    expect(flow.unread).toEqual([]);
  });

  test.each([
    ["a computed destination", `($, name) => $.to(name)`, "step to move to: `name`"],
    ["$ passed to an external function", `($) => outside($)`, "where `$` is passed"],
    ["$ put into an object", `($) => outside({ $ })`, "where `$` is passed"],
    ["an unknown message", `($, m) => $.trySend(m)`, "message `m`"],
    ["an external handler", `outside`, "handler `outside`"],
  ])("reports the location of %s", (_, body, message) => {
    const flow = handler(body, `import { outside } from "elsewhere";`);
    expect(flow.unread.map(({ text }) => text).join("\n")).toContain(message);
    expect(flow.unread[0]!.location).toMatch(/main\.tsx:10$/);
  });
});

describe("conditions of paths", () => {
  const conditionsOf = (flow: Flow) =>
    Object.fromEntries(flow.scenarios[0]!.steps[0]!.edges.map(({ to, when }) => [to ?? "stays", when]));

  test.each<[string, string, Record<string, string | null>, string?]>([
    [
      "if and negation",
      `($, v) => { if (!v.ok) return $.to("b"); return $.to("c"); }`,
      {
        b: "!v.ok",
        c: "v.ok",
      },
    ],
    ["negated equality", `($, v) => (v.n !== 1 ? $.to("b") : $.to("c"))`, { b: "v.n !== 1", c: "v.n === 1" }],
    [
      "leaves out branches that do not affect the result",
      `($, v) => { if (v.log) print(v); return v.ok ? $.to("b") : $.to("c"); }`,
      {
        b: "v.ok",
        c: "!v.ok",
      },
    ],
    [
      "joins branches with the same result using or",
      `($, v) => (v.x ? $.to("b") : v.y ? $.to("c") : $.to("b"))`,
      {
        b: "v.x || !v.y",
        c: "!v.x && v.y",
      },
    ],
    [
      "switch",
      `($, v) => {
      switch (v.k) { case "p": case "q": return $.to("b"); case "r": return; default: return $.to("c"); }
    }`,
      {
        b: `v.k === "p" || v.k === "q"`,
        stays: `v.k === "r"`,
        c: `v.k !== "p" && v.k !== "q" && v.k !== "r"`,
      },
    ],
    [
      "?? and exceptions",
      `($, v) => { try { v.f ?? $.to("b"); } catch { $.to("c"); } }`,
      {
        b: "v.f == null",
        stays: "v.f != null",
        c: "throws",
      },
    ],
    [
      "constants inside the handler keep their names",
      `($, v) => { const ok = v.a.b; return ok ? $.to("b") : $.to("c"); }`,
      {
        b: "ok",
        c: "!ok",
      },
    ],
    [
      "inside helpers, uses the caller's names",
      `($, next) => go($, next.id, (v) => v)`,
      {
        b: "$.ask(M).items.find((id) => id === next.id) && next.id > 1",
        c: "!($.ask(M).items.find((id) => id === next.id) && next.id > 1)",
      },
      `const go = (c, id, f) => {
      const item = c.ask(M).items.find((id_) => id_ === id);
      return item && id > 1 ? c.to("b") : c.to("c");
    };`,
    ],
    [
      "gives up on too many combinations",
      `($, v) => {
      if ((v.a && v.b) !== (v.c && v.d)) return $.to("b");
      if (v.p) { if (v.q) return $.to("c"); if (v.r) return; if (v.s) return $.to("c"); }
      else { if (v.t) return $.to("c"); if (v.u) return; if (v.w) return $.to("c"); if (v.x) return; if (v.y) return $.to("c"); }
    }`,
      { b: "(v.a && v.b) !== (v.c && v.d)", c: null, stays: null },
    ],
  ])("%s", (_, body, expected, before) => {
    const conditions = conditionsOf(handler(body, before));
    const actual = Object.fromEntries(
      Object.entries(conditions).map(([to, when]) => [to, when && when.replace("(id_) => id_", "(id) => id")]),
    );
    expect(actual).toEqual(expected);
  });

  test("in randomly generated handlers, the conditions match what actually happens", () => {
    const VARIABLES = ["p", "q", "r", "s"];
    const pick = pickFrom(7);
    const test = (depth: number): string =>
      depth === 0 || pick([0, 1])
        ? pick([...VARIABLES, ...VARIABLES.map((v) => `!${v}`), "p === q", "r !== s"])
        : `(${test(depth - 1)} ${pick(["&&", "||"])} ${test(depth - 1)})`;
    const effect = () => pick(["$.trySend(A)", "$.trySend(B)", "0"]);
    const leave = () => pick([`return $.to("b");`, `return $.to("c");`, "return;", "throw 0;"]);
    const body = (depth: number): string => {
      const one = (): string =>
        pick([
          () => `${effect()};`,
          () => `${test(1)} ${pick(["&&", "||"])} ${effect()};`,
          () => `if (${test(1)}) ${depth > 0 ? `{ ${body(depth - 1)} }` : leave()}`,
          () => `if (${test(1)}) { ${effect()}; } else { ${depth > 0 ? body(depth - 1) : leave()} }`,
          () => `switch (p) { case q: ${effect()}; ${pick(["break;", ""])} case r: ${leave()} default: ${effect()}; }`,
          () => `${test(1)} ? ${effect()} : ${effect()};`,
        ])();
      return `${one()} ${one()} ${pick([leave(), ""])}`;
    };

    const source = Array.from({ length: 150 }, () => body(2));
    const flow = analyzed(
      HEAD +
        source
          .map(
            (text, i) =>
              `scenario("s${i}", M, "a", { a: () => [when(X).do(($) => { ${text} })], b: () => [], c: () => [] });`,
          )
          .join("\n"),
    );
    let checked = 0;
    source.forEach((text, i) => {
      const { edges } = flow.scenarios[i]!.steps[0]!;
      const handle = new Function("$", "A", "B", ...VARIABLES, text);
      const holds = edges.map(({ when }) =>
        when === null ? null : (new Function(...VARIABLES, `return !!(${when || "true"})`) as Function),
      );
      for (let bits = 0; bits < 16; bits++) {
        const values = VARIABLES.map((_, n) => Boolean(bits & (1 << n)));
        const sends: string[] = [];
        let to: string | null = null;
        const $ = { trySend: (m: string) => void sends.push(m), to: (step: string) => (to = step) };
        let threw = false;
        try {
          handle($, "A", "B", ...values);
        } catch {
          threw = true;
        }
        edges.forEach((edge, n) => {
          const expected = !threw && edge.to === to && `${edge.sends.map((m) => m.name)}` === `${sends}`;
          if (holds[n] === null) return;
          checked++;
          expect(holds[n]!(...values), `${text}\n${edge.when}\n${values}`).toBe(expected);
        });
        // Whatever happened must fit one of the paths.
        if (!threw) {
          expect(
            edges.some((e) => e.to === to && `${e.sends.map((m) => m.name)}` === `${sends}`),
            text,
          ).toBe(true);
        }
      }
    });
    expect(checked).toBeGreaterThan(5000);
  });
});

test("the path taken when refused gets a condition", () => {
  const flow = handler(`($, v) => v.ok ? $.trySend(A).to("b").locked(($) => $.to("c")) : $.stay()`);
  const { edges } = flow.scenarios[0]!.steps[0]!;
  expect(edges.map(({ to, when }) => [to, when])).toEqual([
    ["b", "v.ok"],
    ["c", "v.ok && refused"],
    [null, "!v.ok"],
  ]);
  expect(flow.unsettled).toEqual([]);
});

test("reads onEnter, and lists a trySend that leads nowhere", () => {
  const flow = analyzed(`${HEAD} import { onEnter } from "telmajs";
    scenario("s", M, "a", {
      a: () => [onEnter(($) => { $.trySend(A); return $.to("b"); })],
      b: () => [onEnter(($) => $.send(A).to("a"))],
    });`);
  const [a, b] = flow.scenarios[0]!.steps;
  expect(a!.edges).toMatchObject([{ on: { kind: "enter" }, to: "b", sends: [{ name: "A" }] }]);
  expect(b!.edges).toMatchObject([{ on: { kind: "enter" }, to: "a" }]);
  expect(flow.unread).toEqual([]);
  expect(flow.unsettled).toHaveLength(1);
  expect(render(flow)).toMatch(/If a lock refuses `\$\.trySend\(A\)` \(.*main\.tsx:\d+\)/);
});

test("writes conditions on values with the name of what they read", () => {
  const flow = analyzed(`${HEAD} import { query, maybe } from "telmajs";
    const total = query(M, (s) => s.n);
    const isBig = (n) => { return n > 100; };
    const Add = command("Add", M, (s) => { s.n++; });
    scenario("s", M, "a", {
      a: ({ goal }) => [
        when(total, (t) => t >= goal).do(($, t) => (t > 50 ? $.to("b") : $.to("c"))),
        when(total, isBig).do(($) => $.to("b")),
        when(maybe(M), (m) => { return m !== null; }).do(($) => $.to("c")),
      ],
      b: () => [], c: () => [],
    });
    const V = view(({ emit }) => <button onClick={() => emit(X)} />);`);
  expect(flow.unread).toEqual([]);
  expect(flow.scenarios[0]!.steps[0]!.edges.map(({ on, to, when }) => [on.kind, to, when])).toEqual([
    ["value", "b", "total >= goal && t > 50"],
    ["value", "c", "total >= goal && !(t > 50)"],
    ["value", "b", "isBig(total)"],
    ["value", "c", null],
  ]);
  expect(renderScenario(flow.scenarios[0]!)).toContain("condition met [isBig(total)]");
  // A command that changes the value makes it move on.
  expect(render(flow)).toMatch(/### Add[^#]*the position of `s`/);
});

test("long conditions become numbered notes below the diagram", () => {
  const names = Array.from({ length: 12 }, (_, i) => `condition${i}IsMet`);
  const text = renderScenario(
    handler(`($, v) => (${names.map((name) => `v.${name}`).join(" && ")} ? $.to("b") : $.to("c"))`).scenarios[0]!,
  );
  expect(text).toMatch(/- condition 1: .*condition0IsMet.*condition11IsMet/);
});

test("a when without do is listed among what could not be read", () => {
  const flow = analyzed(`${HEAD} scenario("s", M, "a", { a: () => [when(X)] });`);
  expect(flow.unread).toHaveLength(1);
});

test("reads what is left when something is missing in an array", () => {
  const flow = analyzed(`${HEAD} import { createRouter, defineRoutes } from "telmajs/router";
    const Top = store("top", { children: [, M] });
    const s = scenario("s", Top, "a", { a: () => [, when(X).do(($) => $.to("b"))], b: () => [] });
    createRouter(defineRoutes({ path: "/", children: {} }), { scenarios: [, s], children: {} });`);
  expect(flow.unread).toEqual([]);
  expect(edgesOf(flow)).toHaveLength(1);
});

test("services go by their own names, as in the history", () => {
  const flow = analyzed(`${HEAD} import { listen, run, service } from "telmajs";
    const pay = service("payment", async () => {});
    const plain = async () => {};
    const exits = { ok: ($) => $.to("a"), fail: ($) => $.to("a"), onRestore: "rerun" };
    scenario("s", M, "a", { a: () => [
      run(pay, 1, exits), run(plain, 1, exits), run(service("inline", plain), 1, exits),
      listen(service("ticks", plain), () => 1, { next: ($) => $.stay(), fail: ($) => $.to("a") }),
    ] });`);
  expect(flow.unread).toEqual([]);
  expect(flow.scenarios[0]!.steps[0]).toMatchObject({ runs: ["payment", "plain", "inline"], listens: ["ticks"] });
});

test("reads unlocked", () => {
  const flow = analyzed(`${HEAD} import { unlocked } from "telmajs";
    scenario("s", M, "a", { a: () => [when(unlocked(M)).do(($) => $.to("b"))], b: () => [] });`);
  expect(flow.unread).toEqual([]);
  expect(renderScenario(flow.scenarios[0]!)).toContain('s0 -->|"m unlocked"| s1');
});

describe("the structure of scenarios", () => {
  test("reads branches, spreads and helpers in what a step waits for, and nested during", () => {
    const flow = analyzed(`${HEAD}
      const N = store("n");
      const back = (to) => [when(Y).do(($) => $.to(to))];
      scenario("s", M, "a", ({ during }) => ({
        a: ({ v }) => {
          if (v) return back("b");
          return [v ? when(X).do(($) => $.to("c")) : lock(M), ...back("d")];
        },
        ...during(() => [lock(M)], {
          b: () => [],
          ...during(() => [own(N), when(X).do(($) => $.to("a"))], { c: () => [] }),
        }),
        d: end,
      }));`);
    const { steps } = flow.scenarios[0]!;
    expect(edgesOf(flow)).toEqual(["X -> c []", "Y -> b []", "Y -> d []"]);
    expect(edgesOf(flow, "c")).toEqual(["X -> a []"]);
    const held = steps.map((s) => [s.name, [...s.locks, ...s.owns].map((m) => m.name).join(), s.end]);
    expect(held).toEqual([
      ["a", "m", false],
      ["b", "m", false],
      ["c", "m,n", false],
      ["d", "", true],
    ]);
    expect(flow.unread).toEqual([]);
  });

  test("finds called scenarios both from values and from types", () => {
    const flow = analyzed({
      "parts/child.ts": `import * as t from "telmajs"; import { M } from "./m";
        export type Child = { a: {}; z: t.End };
        export const childWith = () => t.scenario<Child>("child", M, "a", { a: () => [], z: t.end });`,
      "parts/m.ts": `import { store } from "telmajs"; export const M = store("m");`,
      "parts/index.ts": `export * from "./child"; export { M as Root } from "./m";`,
      "main.ts": `import { call, scenario, type Scenario } from "telmajs";
        import { childWith, Root, type Child } from "./parts";
        const exits = { z: ($) => $.to("a") };
        const p1 = (c: ReturnType<typeof childWith>) => scenario("p1", Root, "a", { a: () => [call(c, exits)] });
        const p2 = (c: Scenario<Child>) => scenario("p2", Root, "a", { a: () => [call(c, { v: 1 }, exits)] });
        const c = childWith();
        scenario("p3", Root, "a", { a: () => [call(c, exits)] });`,
    });
    expect(flow.unread).toEqual([]);
    const child = flow.scenarios.find(({ name }) => name === "child")!;
    for (const name of ["p1", "p2", "p3"]) {
      const parent = flow.scenarios.find((s) => s.name === name)!;
      expect(parent.steps[0]!.calls).toEqual([{ name: "child", items: null, scenario: child }]);
      expect(parent.steps[0]!.edges).toMatchObject([{ on: { exit: "z" }, to: "a" }]);
      expect(parent.owner).toBe(child.owner);
    }
  });
});

describe("what could not be read is reported", () => {
  const step = (waits: string) => `scenario("s", M, "a", { a: () => ${waits}, b: () => [] });`;
  test.each([
    ["the store of a lock", step("[lock(unknown)]"), "Cannot tell which store `lock(unknown)` refers to"],
    ["the store of unlocked", step(`[when(unlocked(unknown)).do(($) => $.to("b"))]`), "refers to"],
    ["the scenario of a call", step("[call(unknown, {}, {})]"), "Cannot tell what scenario `unknown` is"],
    ["a wait", step("[unknown]"), "Cannot read `unknown`, which a waits for"],
    ["what a step waits for", `scenario("s", M, "a", { a: unknown });`, "Cannot read the contents of step a"],
    ["a step's name", `scenario("s", M, "a", { [unknown]: () => [] });`, "Cannot tell what step name `unknown` is"],
    [
      "part of the steps",
      `scenario("s", M, "a", { a: () => [], ...unknown });`,
      "Cannot read the step definitions `unknown`",
    ],
    ["the steps", `scenario("s", M, "a", unknown);`, "Cannot read the ste"],
    ["what follows a run", step("[run(task, {}, unknown)]"), "Cannot read what happens after run finishes"],
    [
      "one of the ends of a run",
      step(`[run(task, {}, { ...unknown, ok: ($) => $.to("b") })]`),
      "which handles the end of run",
    ],
    ["the handler", step("[when(X).do(unknown)]"), "Cannot follow the body of handler `unknown`"],
    [
      "the handler of locked",
      step("[when(X).do(($) => $.trySend(A).stay().locked(unknown))]"),
      "Cannot follow the body of handler `unknown`",
    ],
    ["a child store", `const P = store("p", { children: [unknown] });`, "Cannot tell what child store `unknown` is"],
    [
      "the child stores",
      `const P = store("p", { children: unknown });`,
      "children can only be read when the array is written in place",
    ],
    ["the body of a view", "const V = view(unknown);", "Cannot read the body of view V"],
    ["what a view reads", "const V = view(({ ask }) => <p>{ask(unknown)}</p>);", "Cannot tell what `unknown` reads"],
    [
      "the store of isLocked",
      "const V = view(({ ask }) => <p>{ask(isLocked(unknown))}</p>);",
      "Cannot tell which store",
    ],
    ["the store of bind", `const V = view(() => <input value={bind(unknown, "n")} />);`, "binds to"],
    ["where ask goes", "const V = view(({ ask }) => <p>{unknown(ask)}</p>);", "Cannot follow where `ask` is passed"],
    [
      "too many branches",
      step(`[when(X).do(($, v) => { ${"if (v()) $.emit(X); else $.emit(Y); ".repeat(9)} return $.to("b"); })]`),
      "Too many branches",
    ],
  ])("%s", (_, code, message) => {
    const { unread } = analyzed(`${HEAD} import { bind, call, lock, run, unlocked } from "telmajs"; ${code}`);
    expect(unread.map(({ text }) => text)).toContainEqual(expect.stringContaining(message));
  });
});

describe("effects", () => {
  const sectionOf = (flow: Flow, name: string) =>
    render(flow)
      .split(/^##+ /m)
      .find((section) => section.startsWith(`${name}\n`))!;

  test("finds the state a view reads through queries and helpers", () => {
    const flow = analyzed(`${HEAD}
      const half = (s) => s.n / 2;
      const direct = query(M, (s) => half(s));
      const nested = query(M, (_, ask) => ask(direct));
      const constant = query(M, () => 1);
      const read = (ask) => ask(nested);
      const V1 = view(({ ask }) => <p>{read(ask)}</p>);
      const V2 = view((v) => <p onClick={() => v.emit(X)}>{v.ask(constant)}</p>);
      const V3 = view<{ m: string }>(({ ask, emit }, { m }) => { const go = () => emit(X); return <V2 on={go} b={Y} />; });
      const V4 = view(({ ask }) => <p>{ask(isLocked(M))}{ask(maybe(M)).n}</p>);`);
    expect(flow.unread).toEqual([]);
    const reads = flow.views.map((v) => [v.name, v.reads.stores.size, v.reads.locks.size]);
    expect(reads).toEqual([
      ["V1", 1, 0],
      ["V2", 0, 0],
      ["V3", 0, 0],
      ["V4", 1, 1],
    ]);
    expect(sectionOf(flow, "X")).toContain("Sent by:\n  - `V2`\n  - `V3`\n");
    expect(sectionOf(flow, "A")).toContain("Views affected: `V1`, `V4`");
    expect(sectionOf(flow, "Y")).toContain("Sent by: `V3` (passed on)");
  });

  test("includes what the caller does after an exit is reached", () => {
    const flow = analyze([...filesOf("reauth"), "examples/reauth/view.tsx"]);
    const section = sectionOf(flow, "LoginCancelled");
    expect(section).toContain("`login` at `asking` → `cancelled`, then `checkout` at `reauth` → `idle`");
    expect(section).toContain("the lock on `cart`");
    expect(section).toContain("`CartView`");
  });

  test("shows the location of sends outside views too", () => {
    const flow = analyzed(`${HEAD} import { syncUrl } from "telmajs/url"; syncUrl(app, { request: X });`);
    expect(sectionOf(flow, "X")).toMatch(/Sent by: .*main\.tsx:\d+ \(`syncUrl`\)/);
    expect(flow.unread).toEqual([]);
  });

  test("lists the effects of input connected with bind, and inputs that accept nothing", () => {
    const flow = analyzed(`${HEAD} import { bind, editable, isEditable } from "telmajs";
      const P = store("p", { children: [M] });
      const Lost = store("lost", { state: { t: "" } });
      const field = bind(Lost, "t");
      const V1 = view(() => <input value={bind(M, "n")} />);
      const V2 = view(({ ask }) => <p>{ask(M).n}</p>);
      const V3 = view(() => <input value={field} />);
      const V4 = view(({ ask }) => <button disabled={!ask(isEditable(M))} />);
      scenario("s", P, "a", {
        a: () => [editable(P), when(X).do(($) => $.to("b"))],
        b: () => [when(M, (m) => m.n > 1).do(($) => $.to("a"))],
      });`);
    expect(flow.unread).toEqual([]);
    const section = sectionOf(flow, "Input to m");
    expect(section).toContain("Entered in: `V1`");
    expect(section).toContain("Accepted by: `s` at `a`");
    expect(section).toContain("the position of `s`");
    expect(sectionOf(flow, "X")).toContain("whether `p` accepts input");
    expect(sectionOf(flow, "X")).toContain("Views affected: `V1`, `V4`");
    expect(renderScenario(flow.scenarios[0]!)).toContain("editable p");
    expect(render(flow)).toContain("`lost` is connected to an input with bind, but");
    expect(render(flow)).not.toContain("`m` is connected");
  });

  test("follows commands sent on the way, and what depends on positions, locks and own", () => {
    const flow = analyzed(`${HEAD} import { own } from "telmajs";
      const N = store("n", { state: { n: 0 } });
      const Other = store("other", { state: { n: 0 } });
      const Form = store("form", { state: { n: 0 } });
      const P = store("p", { children: [M, N, Other] });
      const AddN = command("AddN", N, (s) => { s.n++; });
      const AddOther = command("AddOther", Other, (s) => { s.n++; });
      const first = scenario("first", P, "a", {
        a: () => [when(X).do(($) => $.sendOrSkip(AddN))],
      });
      const second = scenario("second", P, "a", {
        a: () => [when(N, (n) => n.n > 1).do(($) => $.to("b"))],
        b: () => [own(Form)],
      });
      const third = scenario("third", P, "a", {
        a: () => [when(second, (p) => p.step === "b").do(($) => $.send(AddOther).to("b"))],
        b: () => [],
      });
      const V1 = view(({ ask }) => <p>{ask(N).n}</p>);
      const V2 = view(({ ask }) => <p>{ask(maybe(Form))?.n}</p>);
      const V3 = view(({ ask }) => <p>{ask(third).step}</p>);
      const V4 = view(({ ask }) => <p>{ask(Other).n}</p>);
      const V5 = view(({ ask }) => <p>{ask(M).n}</p>);`);
    expect(flow.unread).toEqual([]);
    const section = sectionOf(flow, "X");
    for (const part of [
      "`n`",
      "whether `form` exists",
      "the position of `second`",
      "the position of `third`",
      "`other`",
    ]) {
      expect(section).toContain(part);
    }
    expect(/Views affected: (.*)/.exec(section)![1]!.split(", ").sort()).toEqual(["`V1`", "`V2`", "`V3`", "`V4`"]);
  });

  test("lists unused messages and unreachable steps", () => {
    const flow = handler(`($) => $.to("b")`);
    const section = sectionOf(flow, "Things to check");
    expect(section).toMatch(/`Y` \(.*\) is never sent/);
    expect(section).toMatch(/No scenario waits for `Y` \(.*\)/);
    expect(section).not.toMatch(/waits for `X`/);
    expect(section).toMatch(/Nothing moves to `c` of/);
    expect(section).not.toMatch(/moves to `b`/);
  });
});

describe("events that many steps wait for", () => {
  const steps = (...names: string[]) =>
    names.map((name, i) => `${name}: () => [when(X).do(($) => $.to("${names[i + 1] ?? name}"))]`).join(", ");

  test("the diagram keeps only enough to show the way, and a table lists every path", () => {
    const flow = analyzed(`${HEAD} import { editable } from "telmajs";
      const Draft = store("draft", { state: { title: "" } });
      const NavigateRequested = event("NavigateRequested");
      const open = ($, route) => {
        if (route.page !== "edit") return $.to("browsing", { route });
        const original = $.ask(M).items.find((a) => a.id === route.id);
        return original ? $.to("editing", { original }) : $.to("missing", { id: route.id });
      };
      const isDirty = ($, original) => $.ask(Draft).title !== original.title;
      scenario("editing", M, "starting", ({ during }) => ({
        starting: () => [when(NavigateRequested).do(($, route) => $.to("loading", { route }))],
        loading: ({ route }) => [
          run(fetchArticles, undefined, { ok: ($) => open($, route), fail: ($) => $.to("failed", { route }), onRestore: "rerun" }),
          when(NavigateRequested).do(($, next) => $.to("loading", { route: next })),
        ],
        failed: () => [when(NavigateRequested).do(($, next) => $.to("loading", { route: next }))],
        browsing: () => [when(NavigateRequested).do(open)],
        missing: () => [when(NavigateRequested).do(open)],
        ...during(({ original }) => [own(Draft)], {
          editing: ({ original }) => [
            when(NavigateRequested).do(($, next) =>
              isDirty($, original) ? $.to("confirming", { original, next }) : open($, next),
            ),
            when(X).do(($) => $.to("saving", { original })),
          ],
          confirming: ({ original }) => [
            when(Y).do(($) => $.to("editing", { original })),
            when(NavigateRequested).do(($, next) => $.to("confirming", { original, next })),
          ],
          saving: () => [when(Y).do(($) => $.to("browsing", {}))],
        }),
      }));`);
    const text = renderScenario(flow.scenarios[0]!);
    const [diagram, table] = [text.split("```")[1]!, text.split("```")[2]!];
    expect(diagram.match(/NavigateRequested/g)).toHaveLength(2); // starting -> loading and editing -> confirming
    expect(table).toContain("Steps that do not wait for it: `saving`.");
    expect(table).toContain("| `starting`, `loading`, `failed` |  | `loading` |");
    expect(table).toContain('| `browsing`, `missing` | `route.page !== "edit"` | `browsing` |');
    expect(table).toContain('!isDirty($, original) && next.page !== "edit"` | `browsing` |');
  });

  test("up to three are all drawn in the diagram", () => {
    const flow = analyzed(`${HEAD} scenario("s", M, "a", { ${steps("a", "b", "c")} });`);
    expect(renderScenario(flow.scenarios[0]!)).not.toContain("| --- |");
  });

  test("vertical bars inside the table are told apart from separators", () => {
    const flow = analyzed(`${HEAD} scenario("s", M, "a", { ${steps("a", "b", "c")},
      d: () => [when(X).do(($, v) => { if (v.p || v.q) { $.trySend(A); return $.to("a"); } })] });`);
    expect(renderScenario(flow.scenarios[0]!)).toContain("| `d` | `v.p \\|\\| v.q` | `a` | `A` |");
  });
});

test("the diagram", () => {
  const flow = analyze(filesOf("reauth"));
  const checkout = flow.scenarios.find(({ name }) => name === "checkout")!;
  expect(renderScenario(checkout)).toMatchInlineSnapshot(`
    "\`\`\`mermaid
    flowchart TD
      s0(["idle"])
      s3((("done")))
      subgraph g1["lock cart"]
        s1["paying<br/>run pay"]
        s2["reauth<br/>own loginForm<br/>call login"]
      end
      s0 -.->|"AddPressed / AddItem"| s0
      s0 -->|"CheckoutPressed"| s1
      s1 -->|"pay succeeded / ClearCart"| s3
      s1 -->|"pay failed [error instanceof SessionExpired]"| s2
      s1 -->|"pay failed [!(error instanceof SessionExpired)]"| s0
      s2 -->|"login ended in done"| s1
      s2 -->|"login ended in cancelled"| s0
    \`\`\`"
  `);
});

test("storeEach and at are read as one definition", () => {
  const flow =
    analyzed(`import { at, bind, callEach, command, editable, event, isLocked, lock, own, query, scenario, store, storeEach, when } from "telmajs";
    import { view } from "telmajs/dom";
    const List = store("list", { state: { items: [] } });
    const Draft = storeEach("draft", { keys: ["a", "b"], state: { text: "" } });
    const Clear = command("Clear", Draft, (s) => { s.text = ""; });
    const Go = event("Go");
    const row = scenario("row", List, "open", {
      open: ({ a, b }) => {
        const draft = at(Draft, a, b);
        return [own(draft), editable(draft), when(Go).do(($) => $.send(at(Clear, a, b)).to("shut"))];
      },
      shut: ({ a, b }) => [own(at(Draft, a, b)), lock(at(Draft, a, b))],
    });
    scenario("all", List, "on", { on: () => [callEach(row, query(List, (s) => s.items), { key: (i) => i.a })] });
    const V1 = view(({ ask }, { a, b }) => <p>{ask(at(Draft, a, b)).text}</p>);
    const V2 = view((_, { a, b }) => <input value={bind(at(Draft, a, b), "text")} />);
    const V3 = view(({ ask, emit }, { a, b }) => <button disabled={ask(isLocked(at(Draft, a, b)))} onClick={() => emit(Go)} />);`);
  expect(flow.unread).toEqual([]);
  expect(flow.scenarios[0]!.steps[0]!.edges).toMatchObject([{ to: "shut", sends: [{ name: "Clear" }] }]);
  const text = render(flow);
  expect(text).toMatch(/### Clear\n[^#]*Sent by: `row` at `open` \(Go\)\n[^#]*Views affected: `V1`, `V2`/);
  expect(text).toMatch(/### Go\n[^#]*the lock on `draft`[^#]*`V3`/);
  expect(text).toMatch(/### Input to draft\n[^#]*Accepted by: `row` at `open`/);
  expect(text.split("## Things to check")[1]).not.toContain("Navigat");
});

test("reads parallel scenarios, series of values and conditions on time, and reports mistakes with callEach", () => {
  const flow = analyzed({
    "main.ts": `import { call, callEach, command, elapsed, event, listen, maybe, own, query, reached, scenario, store, view, when, end } from "telmajs";
      const Ops = store("ops", { state: { ids: [], at: 0 } });
      const Form = store("form");
      const App = store("app", { children: [Ops] });
      const Add = command("Add", Ops, (s, id) => { s.ids.push(id); });
      const ids = query(Ops, (s) => s.ids);
      const inner = scenario("inner", App, "x", { x: () => [own(Form)] });
      const job = scenario("job", App, "a", { a: () => [call(inner, {})] });
      const WAIT = 3000;
      const feed = scenario("feed", App, "on", {
        on: () => [
          callEach(job, ids, { key: (id) => id }),
          listen(socket, (ask) => ask(Ops).at, {
            next: ($, id) => $.send(Add, id).stay(),
            fail: ($) => $.to("off", { until: $.now() + 5 }),
          }),
        ],
        off: ({ until }) => [
          when(elapsed(WAIT)).do(($) => $.to("on")),
          when(reached(until)).do(($) => $.to("on")),
        ],
      });
      const Good = view(({ ask }, { id }) => ask(maybe(job, id))?.step);
      const Bad = view(({ ask }) => ask(maybe(job))?.step);`,
  });
  expect(flow.unread).toEqual([]);
  const text = render(flow);
  for (const part of [
    "callEach job",
    "listen socket",
    '|"socket value / Add"|',
    '|"socket failed"|',
    " reached",
    " ms passed",
    "- the set of running `job`",
  ]) {
    expect(text).toContain(part);
  }
  const found = text.slice(text.indexOf("## Things to check"));
  expect(found).toContain("own cannot place `form`");
  expect(found.match(/maybe\(job, key\)/g)).toHaveLength(1);
});

test("follows scenarios returned together by a function, from the types of a view's props", () => {
  const flow = analyzed({
    "all.ts": `import { event, scenario, store, when } from "telmajs";
      export const M = store("m");
      export const E = event("E");
      export function allWith() {
        const one = scenario("one", M, "a", { a: () => [when(E).do(($) => $.to("a"))] });
        const two = scenario("two", M, "a", { a: () => [] });
        return { one, two };
      }`,
    "view.tsx": `import { view } from "telmajs/dom";
      import { allWith } from "./all";
      type All = ReturnType<typeof allWith>;
      type Extra = { label: string };
      export const Part = view<Pick<All, "one"> & Extra>(({ ask }, { one, label }) => <p>{ask(one).step}{label}</p>);
      export const Whole = view<All>(({ ask }, all) => <p>{ask(all.two).step}</p>);`,
  });
  expect(flow.unread).toEqual([]);
  const reads = flow.views.map(({ name, reads }) => [name, [...reads.scenarios].map((s) => s.name)]);
  expect(reads).toEqual([
    ["Part", ["one"]],
    ["Whole", ["two"]],
  ]);
});

test("reads routes, the messages of the router, and the scenarios of pages", () => {
  const flow = analyzed(`${HEAD}
    import { defineRoutes, createRouter, goTo, preload } from "telmajs/router";
    const routes = defineRoutes({ path: "/", children: { home: { path: "" }, edit: { path: ":id" } } });
    const always = scenario("always", M, "a", { a: () => [when(routes.Navigated).do(($) => $.stay())] });
    const editing = scenario("editing", M, "a", {
      a: () => [when(routes.NavigateRequested).do(($, next) => $.to("asking", { next }))],
      asking: ({ next }) => [when(X).do(($) => $.sendOrSkip(routes.Navigate, next)), when(Y).do(($) => $.to("going", { next })), preload(next), preload(routes.to("edit", { id: "1" }))],
      going: ({ next }) => [goTo(next, { ok: ($) => $.to("a"), fail: ($) => $.to("back") })],
      back: () => [goTo(routes.to("home"), { ok: ($) => $.to("a"), fail: ($) => $.to("back") })],
    });
    const Layout = view(({ ask, emit }) => <button onClick={() => emit(X)}>{ask(routes.current)?.name}</button>);
    const Edit = view(({ ask }) => <p>{ask(editing).step}</p>);
    createRouter(routes, {
      view: Layout, scenarios: [always], missing: Layout,
      children: { home: { view: Layout }, edit: { view: () => import("./edit.tsx"), scenarios: [editing] } },
    });`);
  expect(flow.unread).toEqual([]);
  const text = render(flow);
  const about = (name: string) => text.split(`\n### ${name}\n`).at(-1)!.split("\n##")[0]!;
  expect(about("NavigateRequested")).toMatch(/Sent by: the router\n- Awaited by: `editing` at `a` → `asking`/);
  expect(about("Navigate")).toContain("the page\n  - whether `editing` is running\n- Views affected: `Layout`, `Edit`");
  expect(about("X")).toContain("the page (Navigate)");
  const going = flow.scenarios.find(({ name }) => name === "editing")!.steps.slice(2);
  expect(going.map(({ goesTo }) => goesTo)).toEqual([["next"], ["home"]]);
  expect(going.map(({ edges }) => edges.map(({ to, sends }) => [to, sends.map(({ name }) => name)]))).toEqual([
    [
      ["a", ["Navigate"]],
      ["back", []],
    ],
    [
      ["a", ["Navigate"]],
      ["back", []],
    ],
  ]);
  expect(flow.scenarios.flatMap(({ steps }) => steps.flatMap(({ preloads }) => preloads))).toEqual(["next", "edit"]);
  expect(text).toContain("preload edit");
  expect(text).toContain("home failed to load");
  expect(text).not.toContain("whether `always` is running");
  expect(text.split("## Things to check")[1]).not.toContain("Navigat");
});
