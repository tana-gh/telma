import { expect, test } from "vitest";
import { createApp, store, type Snapshot } from "../src/index.ts";
import { create } from "./counters.ts";

import { Root as ListRoot } from "./items.ts";

test("data that is not shaped like a snapshot is rejected", () => {
  expect(() => create({ snapshot: { stores: {} } as any })).toThrow("scenarios");
  expect(() => create({ snapshot: { stores: { root: 1 }, scenarios: {} } })).toThrow('"root"');
});

test("a saved store that isn't an object is reported as such, even with fields that were undefined", () => {
  const snapshot = {
    stores: { root: {}, "root/list": null },
    scenarios: {},
    meta: { unset: { "root/list": ["ids"] } },
  };
  expect(() => createApp({ root: ListRoot, snapshot: snapshot as unknown as Snapshot })).toThrow(
    'The state of store "root/list" is not an object',
  );
});

test("a saved store that is an array, or should be one, is reported as such", () => {
  const load = (initial: object, saved: object) =>
    createApp({ root: store("s", { state: initial }), snapshot: { stores: { s: saved }, scenarios: {} } });
  expect(() => load({ n: 0 }, [])).toThrow('The state of store "s" should not be an array');
  expect(() => load([0], { n: 0 })).toThrow('The state of store "s" should be an array');
  expect(load([0], [1, 2]).snapshot().stores.s).toEqual([1, 2]);
});
