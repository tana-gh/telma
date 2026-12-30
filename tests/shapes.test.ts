import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { codeFiles } from "../src/devtools/files.ts";
import { compareLock, EMPTY_LOCK, readLock, type Lock } from "../src/devtools/shapes.ts";
import { readSaved } from "../src/devtools/saved.ts";
import { flatten, mismatches, parse, print, type ObjectShape, type Shape } from "../src/devtools/shape.ts";
import { randomFrom } from "./helpers.ts";

const ROOT = resolve(import.meta.dirname, "..");
// Some take seconds even on their own, and several times that when everything runs at once.
vi.setConfig({ testTimeout: 60_000 });

// ---- Comparing shapes ----

const differences = (from: string, to: string, fill = false) =>
  mismatches(parse(from), parse(to), { fill }).map(({ path }) => path);

describe("comparing shapes", () => {
  test.each([
    "string",
    "-1",
    '"a | b"',
    "Secret",
    "never",
    "{}",
    "`id-${string}`",
    "(null | string)[]",
    "[string, number?, ...boolean[]]",
    "{ [key: string]: number[] }",
    '{ "a-b"?: string; c: { d: 1 | 2 } }',
    "{ children: Recursive<2>[]; name: string }",
    "Recursive<2>[] | number | string | { [key: string]: Recursive<2> }",
  ])("reading and writing %s gives back the same", (text) => {
    expect(print(parse(text))).toBe(text);
  });

  test.each([
    ['"a"', "string"],
    ["1", "1 | 2"],
    ["boolean", "false | true"],
    ["string", "null | string"],
    ["{ a: string; b: string }", "{ a: string }"],
    ["{ a: 1 }", "{ a?: number }"],
    ["{ a: 1 }", "{ [key: string]: number }"],
    ["[1, 2]", "number[]"],
    ["[1]", "[number, string?]"],
    ["{ a: 1 }", "{ a: unknown }"],
    ["{ next?: Recursive<1> }", "{ next?: { next?: Recursive<1> } }"],
  ])("%s can be read as %s", (from, to) => expect(differences(from, to)).toEqual([]));

  test.each([
    ["string", '"a"', ""],
    ["1 | 3", "1 | 2", ""],
    ["{ a?: 1 }", "{ a: 1 }", "a"],
    ["{}", "{ a: 1 }", "a"],
    ["{ a: string }", "{ a: Secret }", "a"],
    ["{ a: { b: string }[] }", "{ a: { b: number }[] }", "a[].b"],
    ["{ a: 1; b: string }", "{ [key: string]: number }", "b"],
    ["{ [key: string]: 1 }", "{ a: 1 }", "a"],
    ["number[]", "[number]", ""],
    ["[1, 2]", "[1]", ""],
    ["{ a: unknown }", "{ a: string }", "a"],
    ["{ next?: Recursive<1>; v: 1 }", "{ next?: Recursive<1>; v: 2 }", "v"],
    ['{ k: "a"; v: 1 }', '{ k: "a"; v: 2 } | { k: "b" }', "v"],
  ])("%s cannot be read as %s", (from, to, path) => {
    expect(differences(from, to)).toContain(path);
  });

  test("missing fields are filled in only at the outermost level", () => {
    expect(differences("{ a: {} }", "{ a: { c: 1 }; b: 1 }", true)).toEqual(["a.c"]);
    expect(differences("{ b?: 1 }", "{ b: 1 }", true)).toEqual(["b"]);
  });

  test("when a shape is judged readable, every value of that shape can be read", () => {
    const random = randomFrom(7);
    const pick = <T>(items: readonly T[]) => items[random(items.length)]!;
    const LEAVES = ["string", "number", "boolean", "null", '"a"', '"b"', "1", "true"];
    const make = (depth: number): Shape => {
      switch (depth === 0 ? 0 : random(7)) {
        case 1:
          return { kind: "array", item: make(depth - 1) };
        case 2:
          return { kind: "union", members: flatten([make(depth - 1), make(depth - 1)]) };
        case 3:
        case 4: {
          const fields: ObjectShape["fields"] = new Map();
          for (const name of ["a", "b"]) {
            if (random(3) > 0) fields.set(name, { shape: make(depth - 1), optional: random(3) === 0 });
          }
          return { kind: "object", fields, rest: random(4) === 0 ? make(depth - 1) : null };
        }
        case 5:
          return {
            kind: "tuple",
            items: [
              { shape: make(depth - 1), mode: "" },
              ...(random(2) ? [{ shape: make(depth - 1), mode: pick(["", "?", "..."] as const) }] : []),
            ],
          };
        default:
          return { kind: "leaf", text: pick(LEAVES) };
      }
    };
    const valueOf = (shape: Shape): unknown => {
      switch (shape.kind) {
        case "leaf":
          if (shape.text === "string") return pick(["a", "b", "c"]);
          if (shape.text === "number") return pick([1, 2]);
          return shape.text === "boolean" ? random(2) === 0 : JSON.parse(shape.text);
        case "array":
          return Array.from({ length: random(3) }, () => valueOf(shape.item));
        case "union":
          return valueOf(pick(shape.members));
        case "tuple":
          return shape.items.flatMap(({ shape, mode }) =>
            Array.from({ length: mode === "" ? 1 : random(mode === "?" ? 2 : 3) }, () => valueOf(shape)),
          );
        case "object": {
          const value: Record<string, unknown> = {};
          if (shape.rest && random(2)) value[pick(["a", "b", "z"])] = valueOf(shape.rest);
          for (const [name, field] of shape.fields) {
            delete value[name];
            if (!field.optional || random(2)) value[name] = valueOf(field.shape);
          }
          return value;
        }
      }
    };
    // Extra fields may remain.
    const reads = (value: any, shape: Shape): boolean => {
      switch (shape.kind) {
        case "leaf":
          return ["string", "number", "boolean"].includes(shape.text)
            ? typeof value === shape.text
            : value === JSON.parse(shape.text);
        case "array":
          return Array.isArray(value) && value.every((v) => reads(v, shape.item));
        case "union":
          return shape.members.some((m) => reads(value, m));
        case "tuple": {
          if (!Array.isArray(value)) return false;
          const last = shape.items.at(-1)!;
          return (
            (last.mode === "..." || value.length <= shape.items.length) &&
            shape.items.every(({ mode }, i) => mode !== "" || i < value.length) &&
            value.every((v, i) => reads(v, (shape.items[i] ?? last).shape))
          );
        }
        case "object":
          if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
          return (
            [...shape.fields].every(([name, f]) => (name in value ? reads(value[name], f.shape) : f.optional)) &&
            Object.entries(value).every(([name, v]) => shape.fields.has(name) || !shape.rest || reads(v, shape.rest))
          );
      }
    };

    let compatible = 0;
    let rejected = 0;
    for (let i = 0; i < 40000; i++) {
      const [from, to] = [make(1 + random(2)), make(1 + random(2))];
      expect(mismatches(from, from)).toEqual([]);
      expect(print(parse(print(from)))).toBe(print(from));
      const values = Array.from({ length: 12 }, () => valueOf(from));
      const bad = values.find((value) => !reads(value, to));
      if (mismatches(from, to).length > 0) {
        rejected++;
        continue;
      }
      compatible++;
      if (bad !== undefined) throw new Error(`${print(from)} → ${print(to)}: ${JSON.stringify(bad)}`);
    }
    expect(compatible).toBeGreaterThan(1000);
    expect(rejected).toBeGreaterThan(1000);
  });
});

// ---- Reading from code ----

let base: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "telma-shapes-"));
  mkdirSync(join(base, "node_modules"));
  symlinkSync(ROOT, join(base, "node_modules/telmajs"));
  writeFileSync(
    join(base, "tsconfig.json"),
    JSON.stringify({ extends: join(ROOT, "tsconfig.json"), compilerOptions: { types: [] }, include: ["**/*.ts"] }),
  );
});
afterAll(() => rmSync(base, { recursive: true }));

let count = 0;
function project(code: string, dir = join(base, `app${count++}`)): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "app.ts"),
    `import { end, scenario, secret, store, type End, type Position, type Secret, type Start } from "telmajs";\n${code}`,
  );
  return dir;
}
const read = (code: string) => readSaved(codeFiles(project(code)));
const shapes = (code: string) =>
  Object.fromEntries(read(code).definitions.map(({ name, shape }) => [name, print(shape)]));

describe("reading from code", () => {
  test("turns many kinds of types into the shapes that are actually saved", () => {
    const types: Record<string, [type: string, shape: string]> = {
      alias: ["Item[]", "{ id: string; price?: number }[]"],
      readonly: ["readonly Readonly<Item>[]", "{ id: string; price?: number }[]"],
      optional: ["{ a: string | undefined; b?: null }", "{ a?: string; b?: null }"],
      boolean: ["boolean | null", "boolean | null"],
      literal: ['"a" | 1 | false', '"a" | 1 | false'],
      brand: ['string & { __brand: "Id" }', "string"],
      template: ["`id-${string}`", "`id-${string}`"],
      record: ["Record<string, number>", "{ [key: string]: number }"],
      keys: ['Record<"x" | "y-z", 1>', '{ x: 1; "y-z": 1 }'],
      tuple: ["[string, number?, ...Item[]]", "[string, number?, ...{ id: string; price?: number }[]]"],
      secret: ["Secret<{ token: string }>", "Secret"],
      merged: ["Item & { extra: 1 }", "{ extra: 1; id: string; price?: number }"],
      underscored: ["{ __a: 1 }", "{ __a: 1 }"],
      tree: ["Tree", "{ children: Recursive<2>[]; next?: Recursive<1> }"],
      json: ["Json", "Recursive<2>[] | null | string | { [key: string]: Recursive<2> }"],
    };
    const code = Object.entries(types)
      .map(([name, [type]]) => `${name}: ${type};`)
      .join("\n");
    const { definitions, errors, notices } = read(`
      // Non-ASCII comments must not shift positions: 日本語 🍣
      interface Item { id: string; price?: number }
      interface Tree { children: Tree[]; next?: Tree }
      type Json = null | string | Json[] | { [key: string]: Json };
      type All = { ${code} };
      export const M = store("m", { state: {} as All });
    `);
    expect([errors, notices]).toEqual([[], []]);
    const { fields } = definitions[0]!.shape as ObjectShape;
    const actual = Object.fromEntries([...fields].map(([name, { shape }]) => [name, print(shape)]));
    const expected = Object.fromEntries(Object.entries(types).map(([name, [, shape]]) => [name, print(parse(shape))]));
    expect(actual).toEqual(expected);
  });

  test("reads the data of each step, with Start and End removed", () => {
    const code = `
      type Pay = { ask: Start<{ user: string }>; send: { key: Secret<string> }; done: End<{ id: number }> };
      const App = store("app", { state: { count: 0, name: "" } });
      export const pay = scenario<Pay>("pay", App, "ask", {
        ask: () => [], send: () => [], done: end,
      });`;
    const { stores, scenarios } = compareLock(EMPTY_LOCK, read(code).definitions).next;
    expect(stores).toEqual({ app: { version: 0, shape: { count: "number", name: "string" } } });
    expect(scenarios).toEqual({
      pay: {
        version: 0,
        shape: { ask: "{ user: string }", done: "{ id: number }", send: "{ key: Secret }" },
      },
    });
  });

  test("does not silently pass over what cannot be checked", () => {
    const { notices, errors } = read(`
      export const A = store("a", { state: { x: {} as any, at: new Date() } });
      export const make = (name: string) => store(name, { state: { n: 0 } });
      export const B = store("b", { state: {} as { y: Missing } });
      const list = [(old: { n: number }) => ({ n: 0 })] as const;
      export const C = store("c", { state: { n: 0 }, migrate: [...list] });
    `);
    expect(notices.map(({ text }) => text)).toEqual([
      expect.stringContaining("Store `a` at `x`"),
      expect.stringContaining("contains a function"),
      expect.stringContaining("its name is not a string written in place"),
    ]);
    expect(errors.map(({ text }) => text)).toEqual([
      expect.stringContaining("Store `b` at `y`: the type is unknown"),
      expect.stringContaining("write the migrate array in place"),
    ]);
  });

  test("stops instead of recording a wrong shape when null is not told apart", () => {
    const dir = project(state("{ a: string | null }"));
    const config = { extends: "../tsconfig.json", compilerOptions: { strict: false }, include: ["*.ts"] };
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(config));
    expect(() => readSaved(codeFiles(dir))).toThrow("strictNullChecks");
  });

  test("the same type gives the same shape however it is written or ordered", () => {
    const a = shapes(`export const M = store("m", { state: {} as { a: 1 | 2; b: string[] } });`);
    const b = shapes(`type N = 2 | 1; export const M = store("m", { state: {} as { b: Array<string>; a: N } });`);
    expect(a).toEqual(b);
  });
});

// ---- Comparing with the record ----

/** Records published versions in turn, and returns the result of comparing the last one. */
function publish(...versions: string[]) {
  let lock: Lock = EMPTY_LOCK;
  const dir = join(base, `app${count++}`);
  for (const [i, code] of versions.entries()) {
    const saved = readSaved(codeFiles(project(code, dir)));
    expect(saved.errors).toEqual([]);
    const result = compareLock(lock, saved.definitions);
    if (i === versions.length - 1) return result;
    expect(result.errors).toEqual([]);
    lock = readLock(JSON.stringify(result.next));
  }
  throw new Error("There are no versions");
}
const state = (type: string, migrate = "") =>
  `export const M = store("m", { state: {} as ${type}, migrate: [${migrate}] });`;
const steps = (type: string, migrate = "") => `
  type S = ${type};
  const App = store("app");
  export const s = scenario<S>("s", App, "idle" as never, {} as never, { migrate: [${migrate}] });`;

describe("comparing with the record", () => {
  test("says nothing if nothing changed", () => {
    const { errors, changes } = publish(state("{ a: 1 }"), state("{ a: 1 }"));
    expect([errors, changes]).toEqual([[], []]);
  });

  test("just adding a field to the state needs no conversion", () => {
    const { errors, changes } = publish(state("{ a: 1 }"), state("{ a: 1; b: 2 }"));
    expect(errors).toEqual([]);
    expect(changes).toEqual([expect.stringContaining("can still be read as is")]);
  });

  test("changing the type of a field and forgetting migrate is an error that shows where", () => {
    const { errors } = publish(state("{ items: string[] }"), state("{ items: { id: string }[] }"));
    expect(errors).toEqual([expect.stringMatching(/app\.ts:2 Store `m`.*Add a conversion to migrate[^]*`items\[\]`/)]);
  });

  test("adding migrate makes it pass and raises the version", () => {
    const { errors, next } = publish(
      state("{ a: string }"),
      state("{ a: number }", "(old: { a: string }) => ({ a: Number(old.a) })"),
    );
    expect(errors).toEqual([]);
    expect(next.stores.m).toEqual({ version: 1, shape: { a: "number" } });
  });

  test("it is an error if the type of migrate's argument differs from the recorded shape", () => {
    const { errors } = publish(
      state("{ a: string }"),
      state("{ a: number }", "(old: { b: string }) => ({ a: Number(old.b) })"),
    );
    expect(errors).toEqual([expect.stringMatching(/step 1 of migrate[^]*`b`/)]);
  });

  test("removing a published migrate is an error", () => {
    const { errors } = publish(state("{ a: 1 }", "(old: {}) => ({ a: 1 as const })"), state("{ a: 1 }"));
    expect(errors).toEqual([expect.stringContaining("fewer migrate steps than before (1 to 0)")]);
  });

  test("notices when a removed field comes back with a type that does not fit the earlier data", () => {
    const { errors } = publish(state("{ a: 1; b: string }"), state("{ a: 1 }"), state("{ a: 1; b: number }"));
    expect(errors).toEqual([expect.stringContaining("`b`")]);
  });

  test("a field added later may be missing from the data passed to migrate", () => {
    const next = (old: string) => state("{ c: 1 }", `(old: ${old}) => ({ c: 1 as const })`);
    const before = [state("{ a: 1 }"), state("{ a: 1; b: 2 }")];
    expect(publish(...before, next("{ a: 1; b: 2 }")).errors).toEqual([expect.stringContaining("`b`")]);
    expect(publish(...before, next("{ a: 1; b?: 2 }")).errors).toEqual([]);
  });

  test("if a field seems to have been renamed, says that it will not carry over", () => {
    const { errors, changes } = publish(state("{ user: string }"), state("{ name: string }"));
    expect(errors).toEqual([]);
    expect(changes).toEqual([expect.stringContaining("the contents of `user` will not carry over to `name`")]);
  });

  test("just adding a step to a scenario needs no conversion", () => {
    const { errors, next } = publish(steps("{ idle: {} }"), steps("{ idle: {}; more: { n: 1 } }"));
    expect(errors).toEqual([]);
    expect(next.scenarios.s).toEqual({ version: 0, shape: { idle: "{}", more: "{ n: 1 }" } });
  });

  test("step data is not filled in, so even just adding a field is an error", () => {
    const { errors } = publish(
      steps("{ idle: {}; paying: { amount: number } }"),
      steps("{ idle: {}; paying: { amount: number; key: string } }"),
    );
    expect(errors).toEqual([expect.stringContaining("`data.key`")]);
  });

  test("removing a step is an error, and passes with migrate", () => {
    const old = "{ idle: {}; confirming: { n: 1 } }";
    expect(publish(steps(old), steps("{ idle: {} }")).errors).toEqual([expect.stringContaining('"confirming"')]);
    const migrate = `(old: Position<${old}>) => ({ step: "idle", data: {} })`;
    expect(publish(steps(old), steps("{ idle: {} }", migrate)).errors).toEqual([]);
  });

  test("removed definitions stay in the record, so coming back with another shape is noticed", () => {
    const gone = `export const N = store("n");`;
    const { changes, next } = publish(state("{ a: 1 }"), gone);
    expect(changes).toContainEqual(expect.stringContaining("What was saved for it will be dropped"));
    expect(next.stores.m!.removed).toBe(true);
    expect(publish(state("{ a: 1 }"), gone, gone).changes).toEqual([]);
    expect(publish(state("{ a: 1 }"), gone, state("{ a: 2 }")).errors).toHaveLength(1);
    expect(publish(state("{ a: 1 }"), gone, state("{ a: 1 }")).next.stores.m!.removed).toBeUndefined();
  });

  test("stores with the same name but different shapes are reported as impossible to tell apart", () => {
    const { errors } = publish(`${state("{ a: 1 }")} export const M2 = store("m", { state: { b: 1 } });`);
    expect(errors).toEqual([expect.stringContaining("the same name as one with a different shape")]);
  });

  test("storeEach shapes are recorded separately from a store of the same name", () => {
    const each = (type: string, rest = "") =>
      `${state("{ a: 1 }")} import { storeEach } from "telmajs"; export const E = storeEach("m", { keys: ["x", "y"], state: null! as ${type}${rest} });`;
    const { errors, next } = publish(each("{ b: string }"));
    expect(errors).toEqual([]);
    expect(Object.entries(next.stores).map(([name, { shape }]) => [name, shape])).toEqual([
      ["m", { a: "1" }],
      ["m[]", { b: "string" }],
    ]);
    expect(publish(each("{ b: string }"), each("{ b: number }")).errors).toEqual([expect.stringContaining("`m[]`")]);
    expect(
      publish(
        each("{ b: string }"),
        each("{ b: number }", ", migrate: [(old: { b: string }) => ({ b: Number(old.b) })]"),
      ).errors,
    ).toEqual([]);
  });

  test("state that cannot be split into fields can be recorded too", () => {
    for (const type of ["Record<string, number>", "string[]", "Tree", '{ "a?": 1; a: 2 }']) {
      const code = `interface Tree { value: number; children: Tree[] }\n${state(type)}`;
      const { errors, changes } = publish(code, code);
      expect([errors, changes]).toEqual([[], []]);
    }
    expect(publish(state("Record<string, number>"), state("Record<string, string>")).errors).toHaveLength(1);
  });
});

// ---- The command ----

const run = (...args: string[]) =>
  new Promise<{ code: number; output: string }>((done) => {
    execFile(process.execPath, [join(ROOT, "src/devtools/shapes-cli.ts"), ...args], { cwd: ROOT }, (error, out, err) =>
      done({ code: error ? Number(error.code) : 0, output: out + err }),
    );
  });

test("command: records, and on finding a forgotten conversion returns exit code 1 without changing the record", async () => {
  const dir = project(state("{ a: string }"));
  const lock = join(dir, "telma.lock.json");
  expect(await run(dir)).toMatchObject({ code: 1, output: expect.stringContaining("--update") });
  expect(existsSync(lock)).toBe(false);
  expect((await run(dir, "--update")).code).toBe(0);
  expect((await run(dir)).code).toBe(0);

  const before = readFileSync(lock, "utf8");
  project(state("{ a: number }"), dir);
  expect(await run(dir, "--update")).toMatchObject({ code: 1, output: expect.stringContaining("migrate") });
  expect(readFileSync(lock, "utf8")).toBe(before);

  project(state("{ a: string; b: 1 }"), dir);
  expect(await run(dir)).toMatchObject({ code: 1, output: expect.stringContaining("is out of date") });

  writeFileSync(lock, "<<<<<<< HEAD");
  expect(await run(dir, "--update")).toMatchObject({ code: 2 });
  expect((await run(join(dir, "nothing"))).code).toBe(2);
});

test("reads code in every folder, in order, except what is installed, built, hidden or a test", () => {
  const app = join(base, `app${count++}`);
  const write = (path: string) => {
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), "");
  };
  const code = ["a-b/x.ts", "a.ts", "a/b/deep.jsx", "a/x.tsx", "z.js"];
  const others = ["node_modules/m/x.ts", "a/dist/x.js", ".cache/x.ts", "a/types.d.ts", "a/x.test.ts", "a/x.css"];
  for (const path of [...others, ...code].reverse()) write(path);
  expect(codeFiles(app)).toEqual(code.map((path) => join(app, path)));
  expect(codeFiles(join(app, "a/x.test.ts"))).toEqual([join(app, "a/x.test.ts")]);
});

test("command: there is one record per app, so no new one is created if one exists above or below", async () => {
  const app = join(base, `app${count++}`);
  project(state("{ a: string }"), join(app, "src/one"));
  project(`export const N = store("n");`, join(app, "src/two"));
  expect((await run(join(app, "src"), "--update")).code).toBe(0);
  const { stores } = readLock(readFileSync(join(app, "src/telma.lock.json"), "utf8"));
  expect(Object.keys(stores)).toEqual(["m", "n"]);

  for (const other of [app, join(app, "src/one")]) {
    expect(await run(other, "--update")).toMatchObject({
      code: 2,
      output: expect.stringContaining("src/telma.lock.json already exists"),
    });
    expect(existsSync(join(other, "telma.lock.json"))).toBe(false);
  }
  // Records in other repositories don't matter.
  mkdirSync(join(app, "src/one/.git"));
  expect((await run(join(app, "src/one"), "--update")).code).toBe(0);
});

test.each(["reauth", "articles"])("the shapes of the %s example match the record", async (name) => {
  expect(await run(`examples/${name}`)).toMatchObject({ code: 0 });
});
