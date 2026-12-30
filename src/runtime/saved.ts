// Fitting saved data to the current definitions, and the notes in it that make this possible.
import { freeze } from "immer";
import type { Scenario } from "../define/scenario.ts";
import type { Store } from "../define/store.ts";
import { assertPlain, clonePlain } from "../plain.ts";
import { childPath } from "./paths.ts";
import { frozenCopy, startOf } from "./state.ts";
import type { Structure } from "./structure.ts";
import type { AnyPosition, Snapshot, SnapshotMeta } from "./types.ts";

export function createSaved(structure: Structure, roots: readonly Scenario<any>[]) {
  const { permanent, waitsOf, ownedBy, instancesOf, childrenIn, childrenOf } = structure;

  /** The stores that exist now, and their initial state. */
  function storesIn(from: Snapshot): { store: Store<any>; path: string; state: unknown }[] {
    return [
      ...[...permanent].map(([store, path]) => ({ store, path, state: store.initial })),
      ...instancesOf(from).flatMap((i) => ownedBy(i.scenario, i.position)),
    ];
  }

  function metaOf(from: Snapshot): SnapshotMeta | null {
    const stores: Record<string, number> = {};
    const scenarios: Record<string, number> = {};
    const unset: Record<string, readonly string[]> = {};
    for (const { store, path, state } of storesIn(from)) {
      if (store.migrations.length > 0) stores[path] = store.migrations.length;
      const current = from.stores[path] as Record<string, unknown>;
      const missing = Object.keys(state as object).filter((key) => current[key] === undefined);
      if (missing.length > 0 && !Array.isArray(state)) unset[path] = missing;
    }
    for (const { path, scenario } of instancesOf(from)) {
      if (scenario.migrations.length > 0) scenarios[path] = scenario.migrations.length;
    }
    const filled = Object.entries({ stores, scenarios, unset }).filter(([, record]) => Object.keys(record).length > 0);
    return filled.length > 0 ? freeze(Object.fromEntries(filled), true) : null;
  }

  /**
   * Fits saved data to the current definitions. Old shapes are converted with migrate; missing stores, fields
   * and scenarios are filled in with their initial state; stores and scenarios no longer defined are dropped.
   */
  function loadSnapshot(input: Snapshot): { snapshot: Snapshot; started: Set<string> } {
    assertObject(input.stores, "stores in the saved data");
    assertObject(input.scenarios, "scenarios in the saved data");
    const saved: { stores: Record<string, any>; scenarios: Record<string, any> } = clonePlain({
      stores: input.stores,
      scenarios: input.scenarios,
    });
    assertPlain(saved, "snapshot");
    const { meta = {} } = input;
    const stores: Record<string, unknown> = {};
    const scenarios: Record<string, AnyPosition> = {};
    const started = new Set<string>();

    const loadStore = (store: Store<any>, path: string, initial: object) => {
      if (!Object.hasOwn(saved.stores, path)) {
        stores[path] = frozenCopy(initial, path);
        return;
      }
      const old = saved.stores[path];
      const unset = meta.unset?.[path];
      if (unset) {
        assertObject(old, `The state of store "${path}"`);
        for (const key of unset) (old as Record<string, unknown>)[key] = undefined;
      }
      const state = migrated(store.migrations, old, meta.stores?.[path], `store "${path}"`);
      assertObject(state, `The state of store "${path}"`);
      if (Array.isArray(state) !== Array.isArray(initial)) {
        throw new Error(`The state of store "${path}" should ${Array.isArray(initial) ? "" : "not "}be an array`);
      }
      const filled = Array.isArray(state) ? state : { ...initial, ...state };
      stores[path] = frozenCopy(filled, path);
    };

    const loadScenario = (scenario: Scenario<any>, path: string, input?: object) => {
      if (Object.hasOwn(scenarios, path)) {
        throw new Error(`Duplicate scenario path: "${path}"`);
      }
      const isSaved = Object.hasOwn(saved.scenarios, path);
      let position: AnyPosition;
      if (isSaved) {
        const what = `scenario "${path}"`;
        const old = saved.scenarios[path];
        const next = migrated(scenario.migrations, old, meta.scenarios?.[path], what) as AnyPosition;
        assertObject(next, `The position of ${what}`);
        assertObject(next.data, `The data of ${what}`);
        if (!Object.hasOwn(scenario.steps, next.step)) {
          throw new Error(
            `"${scenario.name}" has no step "${next.step}". ` +
              "To load old saved data, write a conversion in the scenario's migrate",
          );
        }
        position = freeze({ step: next.step, data: frozenCopy(next.data, `${path}.${next.step}`) });
      } else {
        position = startOf(scenario, input);
        started.add(path);
        // Don't take over the state of something else that was there before.
        for (const owned of ownedBy(scenario, position)) delete saved.stores[owned.path];
      }
      scenarios[path] = position;
      for (const { store, path, state } of ownedBy(scenario, position)) {
        loadStore(store, path, state as object);
      }
      for (const wait of waitsOf(scenario, position)) {
        if (wait.kind === "call") {
          loadScenario(wait.scenario, childPath(path, wait.scenario.name), wait.input);
        } else if (wait.kind === "callEach") {
          // Differences from the current items are settled when restoring.
          for (const [child] of childrenOf(savedChildren, path, wait)) loadScenario(wait.scenario, child);
        }
      }
    };

    const savedChildren = childrenIn(saved);
    for (const [store, path] of permanent) loadStore(store, path, store.initial);
    for (const scenario of roots) loadScenario(scenario, scenario.name);
    return { snapshot: { stores, scenarios }, started };
  }

  return { metaOf, loadSnapshot };
}

/** Whether the same fields are undefined, so that the metadata stays the same. */
export function hasSameUnset(before: unknown, after: unknown): boolean {
  const [a, b] = [before, after] as Record<string, unknown>[];
  if (Array.isArray(a) && Array.isArray(b)) return true;
  return [...Object.keys(a!), ...Object.keys(b!)].every((key) => (a![key] === undefined) === (b![key] === undefined));
}

/** Applies every conversion after version from to a value saved in that version. */
function migrated(
  migrations: readonly ((old: any) => unknown)[],
  value: unknown,
  from: number = 0,
  what: string,
): unknown {
  if (!Number.isInteger(from) || from < 0 || from > migrations.length) {
    throw new Error(
      `Cannot load ${what}: it was saved in version ${from}, which is newer than the current definition (version ${migrations.length})`,
    );
  }
  return migrations.slice(from).reduce((old, migrate, i) => {
    try {
      return migrate(old);
    } catch (cause) {
      throw new Error(`Could not convert ${what} from version ${from + i} to ${from + i + 1}`, { cause });
    }
  }, value);
}

function assertObject(value: unknown, what: string): asserts value is object {
  if (typeof value !== "object" || value === null) {
    throw new Error(`${what} is not an object`);
  }
}
