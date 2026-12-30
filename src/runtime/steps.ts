// Entering and leaving steps, along with the stores they place and the scenarios they call.
import type { CallEach } from "../define/call.ts";
import type { Scenario } from "../define/scenario.ts";
import { MAX_ENTERS } from "./limits.ts";
import { assertWithin, childPath, encodeKey, isInItem, itemPath } from "./paths.ts";
import type { Reading } from "./reading.ts";
import { frozenCopy, startOf } from "./state.ts";
import type { Children, Instance, Structure } from "./structure.ts";
import type { Transaction } from "./transaction.ts";
import type { AnyPosition } from "./types.ts";

export type Steps = ReturnType<typeof createSteps>;

export function createSteps(structure: Structure, { read }: Reading) {
  const { put, waitsOf, ownedBy, permanentPath, collectInstances, callersIn, childrenIn, childrenOf } = structure;
  /** The items that each callEach was last matched to. */
  const synced = new WeakMap<CallEach, unknown>();

  function enter(
    tx: Transaction,
    path: string,
    scenario: Scenario<any>,
    position: AnyPosition,
    kept?: ReadonlySet<string>,
  ): void {
    waitsOf(scenario, position);
    put(tx, "scenarios", path, position);
    for (const { store, path: storePath, state } of ownedBy(scenario, position)) {
      if (isInItem(path) && !store.each) {
        throw new Error(
          `"${path}" is run by callEach, so own cannot place store "${store.name}". To place one per item, define it with storeEach and choose one with at`,
        );
      }
      if (kept?.has(storePath)) continue;
      if (Object.hasOwn(tx.stores, storePath)) {
        throw new Error(`Duplicate store path: "${storePath}"`);
      }
      put(tx, "stores", storePath, frozenCopy(state, storePath));
    }
    for (const wait of waitsOf(scenario, position)) {
      if (wait.kind !== "call") continue;
      const child = wait.scenario;
      const called = childPath(path, child.name);
      if (Object.hasOwn(tx.scenarios, called)) {
        throw new Error(`"${path}" calls "${child.name}" more than once in one step`);
      }
      assertWithin(permanentPath(scenario.owner), permanentPath(child.owner), `Scenario "${path}"`);
      tx.moves.push({ scenario: called, from: null, to: child.start });
      enter(tx, called, child, startOf(child, wait.input));
    }
  }

  /** Removes the stores a step holds and the scenarios it called. If moving, the scenario itself stays for enter to replace. */
  function leave(
    tx: Transaction,
    { path, scenario, parent }: Instance,
    kept: ReadonlySet<string>,
    { moving, children = null }: { moving: boolean; children?: Children | null },
  ): void {
    const leaving: Instance[] = [];
    collectInstances(tx, path, scenario, parent, leaving, null, children);
    for (const instance of leaving) {
      for (const owned of ownedBy(instance.scenario, instance.position)) {
        if (!kept.has(owned.path)) put(tx, "stores", owned.path, undefined);
      }
      if (!moving || instance.path !== path) put(tx, "scenarios", instance.path, undefined);
    }
  }

  /** Paths of the stores to keep as they are, because both ends of the move are in the same during. */
  function keptBetween(scenario: Scenario<any>, from: AnyPosition, to: AnyPosition): Set<string> {
    const before = ownedBy(scenario, from);
    return new Set(
      ownedBy(scenario, to)
        .filter(
          ({ path, span, key }) => span && before.some((o) => o.path === path && o.span === span && o.key === key),
        )
        .map(({ path }) => path),
    );
  }

  /**
   * Adds and removes what callEach runs to match the current items.
   * What was started may itself contain callEach, so repeat until nothing changes.
   */
  function syncEach(tx: Transaction): void {
    for (let count = 0, changed = true; changed; count++) {
      if (count > MAX_ENTERS) throw new Error("callEach keeps adding or removing scenarios without end");
      changed = false;
      // Callers are checked first, so changes along the way don't affect the children of those not yet checked.
      const callers = callersIn(tx);
      if (callers.length === 0) return;
      const children = childrenIn(tx);
      for (const instance of callers) {
        const { path, scenario, position } = instance;
        for (const wait of waitsOf(scenario, position)) {
          // It may be gone because of changes made for one checked earlier.
          if (wait.kind !== "callEach" || tx.scenarios[path] !== position) continue;
          const child = wait.scenario;
          const items = read(wait.items, tx) as readonly unknown[];
          const last = tx.synced.findLast(([other]) => other === wait);
          if ((last ? last[1] : synced.get(wait)) === items) continue;
          tx.synced.push([wait, items]);
          const wanted = new Map<string, unknown>();
          for (const item of items) {
            const key = encodeKey(wait.key(item));
            const one = itemPath(childPath(path, child.name), key);
            if (wanted.has(one)) throw new Error(`Duplicate key in callEach of "${path}": "${key}"`);
            wanted.set(one, item);
          }
          for (const [one, key] of childrenOf(children, path, wait)) {
            if (wanted.delete(one)) continue;
            const childPosition = tx.scenarios[one]!;
            leave(tx, { path: one, scenario: child, position: childPosition, parent: instance, key }, new Set(), {
              moving: false,
              children,
            });
            changed = true;
          }
          for (const [one, item] of wanted) {
            assertWithin(permanentPath(scenario.owner), permanentPath(child.owner), `Scenario "${path}"`);
            tx.moves.push({ scenario: one, from: null, to: child.start });
            enter(tx, one, child, startOf(child, wait.input(item)));
            changed = true;
          }
        }
      }
    }
  }

  /** Call this once tx is committed. */
  function keepSynced(tx: Transaction): void {
    for (const [wait, items] of tx.synced) synced.set(wait, items);
  }

  return { enter, leave, keptBetween, syncEach, keepSynced };
}
