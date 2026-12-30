// What is determined by definitions and positions: which scenarios are running, where stores are placed,
// and what is locked. Nothing here depends on which snapshot the app is at now.
import type { CallEach } from "../define/call.ts";
import type { Scenario } from "../define/scenario.ts";
import { end } from "../define/step.ts";
import type { StoreEach } from "../define/each.ts";
import type { Store } from "../define/store.ts";
import type { Wait } from "../define/wait.ts";
import { assertWithin, childPath, isLineage, ROUTING, selfAndAncestors, splitItem } from "./paths.ts";
import type { Change, Transaction } from "./transaction.ts";
import type { AnyPosition, Blocked, Snapshot } from "./types.ts";

/** A running scenario. Even with the same definition, each place it is called from is a separate instance. */
export interface Instance {
  readonly path: string;
  readonly scenario: Scenario<any>;
  readonly position: AnyPosition;
  readonly parent: Instance | null;
  /** If run by callEach, the item's key. `null` if the router runs it. */
  readonly key: string | null;
}

interface Derived {
  instances: readonly Instance[] | null;
  byPath: ReadonlyMap<string, Instance> | null;
  /** Finds instances by their definition. */
  places: ReadonlyMap<Scenario<any>, Places> | null;
  /** The instances whose step contains callEach. */
  callers: readonly Instance[] | null;
  /** Locations and whether things are locked, by the id of the Dep. Filled in when read. */
  readonly values: Map<string, unknown>;
  owned: ReadonlyMap<Store<any>, string> | null;
  locks: Holders | null;
  editables: Holders | null;
  children: Children | null;
}

interface Places {
  /** Those not run by callEach. */
  readonly single: Instance[];
  readonly byKey: Map<string, Instance[]>;
}

/** Paths and item keys of what callEach is running. Looked up by "caller's path/scenario name". */
export type Children = ReadonlyMap<string, Siblings>;
type Siblings = readonly (readonly [path: string, key: string])[];

/** For each target path, the paths of the scenarios that wrote lock (or editable) for it. */
type Holders = ReadonlyMap<string, readonly string[]>;

interface Owned {
  readonly store: Store<any>;
  readonly path: string;
  readonly state: unknown;
  readonly span: object | undefined;
  readonly key: string | number | undefined;
}

export type Structure = ReturnType<typeof createStructure>;

export function createStructure(root: Store<any>, roots: readonly Scenario<any>[], routing?: Store<any>) {
  /** Stores that live as long as the app. */
  const permanent: ReadonlyMap<Store<any>, string> = new Map([
    ...collectPaths(root, root.name),
    ...(routing ? [[routing, ROUTING] as const] : []),
  ]);
  /** Stores that a step has placed at least once. Tells late operations apart from mistakes in definitions. */
  const everOwned = new WeakSet<Store<any> | StoreEach<any>>();
  const waitCache = new WeakMap<AnyPosition, readonly Wait<any>[]>();
  const ownedCache = new WeakMap<AnyPosition, readonly Owned[]>();
  const derivedCache = new WeakMap<object, Derived>();
  /** Maps of children made during the commit in progress. */
  let editableChildren = new WeakSet<Children>();

  function waitsOf(scenario: Scenario<any>, position: AnyPosition): readonly Wait<any>[] {
    let waits = waitCache.get(position);
    if (!waits) {
      if (!Object.hasOwn(scenario.steps, position.step)) {
        throw new Error(`"${scenario.name}" has no step "${position.step}"`);
      }
      const step = scenario.steps[position.step]!;
      waits = step === end ? [] : (step as (data: any) => readonly Wait<any>[])(position.data);
      waitCache.set(position, waits);
    }
    return waits;
  }

  const noneDerived = (): Derived => ({
    instances: null,
    byPath: null,
    places: null,
    callers: null,
    values: new Map(),
    owned: null,
    locks: null,
    editables: null,
    children: null,
  });

  /** What is determined by positions. Partway through a commit, put discards what a change may affect. */
  function derivedOf({ scenarios }: Pick<Snapshot, "scenarios">): Derived {
    let derived = derivedCache.get(scenarios);
    if (!derived) derivedCache.set(scenarios, (derived = noneDerived()));
    return derived;
  }

  /** What of derived stays right when the position at path changes. */
  function carriedOver(
    derived: Derived,
    path: string,
    before: AnyPosition | undefined,
    after: AnyPosition | undefined,
  ): Derived {
    const next = noneDerived();
    const isSamePaths = (before === undefined) === (after === undefined) || splitItem(path) === null;
    next.children = isSamePaths ? derived.children : withChild(derived.children, path, after !== undefined);
    const [old, now] = [before, after].map((position) => (position ? waitCache.get(position) : []));
    if (!old || !now) return next;
    const has = (kind: Wait<any>["kind"]) => old.some((w) => w.kind === kind) || now.some((w) => w.kind === kind);
    const owns = (waits: readonly Wait<any>[]) => waits.flatMap((w) => (w.kind === "own" ? [w.store] : []));
    const [oldOwns, nowOwns] = [owns(old), owns(now)];
    if (oldOwns.length !== nowOwns.length || oldOwns.some((store, i) => store !== nowOwns[i])) return next;
    next.owned = derived.owned;
    if (!has("lock")) next.locks = derived.locks;
    if (!has("editable")) next.editables = derived.editables;
    return next;
  }

  function write({ record, path }: Pick<Change, "record" | "path">, value: unknown, tx: Transaction): void {
    const derived = record === "scenarios" ? derivedOf(tx) : null;
    const before = tx[record][path];
    if (tx[record] === tx.base[record]) (tx as any)[record] = { ...tx.base[record] };
    const target = tx[record] as Record<string, unknown>;
    if (value === undefined) delete target[path];
    else target[path] = value;
    if (derived)
      derivedCache.set(tx.scenarios, carriedOver(derived, path, before as AnyPosition, value as AnyPosition));
  }

  /** Changes the state of a store or the position of a scenario. undefined removes it. */
  function put(tx: Transaction, record: Change["record"], path: string, value: unknown): void {
    const change: Change = { record, path, before: tx[record][path] };
    tx.log.push(change);
    write(change, value, tx);
  }

  /** Undoes everything put has changed since the log had this length. */
  function undo(tx: Transaction, length: number): void {
    const seen = { stores: new Set<string>(), scenarios: new Set<string>() };
    // The first change of each holds what it was. Going forward also puts removed ones back in their order.
    for (const change of tx.log.slice(length)) {
      if (seen[change.record].has(change.path)) continue;
      seen[change.record].add(change.path);
      write(change, change.before, tx);
    }
  }

  /** The running scenarios. Callers come first. */
  function instancesOf(from: Snapshot): readonly Instance[] {
    const derived = derivedOf(from);
    if (derived.instances) return derived.instances;
    const found: Instance[] = [];
    for (const scenario of roots) collectInstances(from, scenario.name, scenario, null, found);
    return (derived.instances = found);
  }

  function collectInstances(
    from: Snapshot,
    path: string,
    scenario: Scenario<any>,
    parent: Instance | null,
    found: Instance[],
    key: string | null = null,
    children: Children | null = null,
  ): void {
    const position = from.scenarios[path];
    if (!position) throw new Error(`Scenario "${path}" has no position`);
    const instance: Instance = { path, scenario, position, parent, key };
    found.push(instance);
    for (const wait of waitsOf(scenario, position)) {
      if (wait.kind === "call") {
        collectInstances(from, childPath(path, wait.scenario.name), wait.scenario, instance, found, null, children);
      } else if (wait.kind === "callEach") {
        children ??= childrenIn(from);
        for (const [childPath, key] of childrenOf(children, path, wait)) {
          collectInstances(from, childPath, wait.scenario, instance, found, wait.isPage ? null : key, children);
        }
      }
    }
  }

  function placesOf(from: Snapshot, scenario: Scenario<any>): Places | undefined {
    const derived = derivedOf(from);
    if (!derived.places) {
      const places = new Map<Scenario<any>, Places>();
      for (const instance of instancesOf(from)) {
        let found = places.get(instance.scenario);
        if (!found) places.set(instance.scenario, (found = { single: [], byKey: new Map() }));
        if (instance.key === null) found.single.push(instance);
        else {
          const same = found.byKey.get(instance.key);
          if (same) same.push(instance);
          else found.byKey.set(instance.key, [instance]);
        }
      }
      derived.places = places;
    }
    return derived.places.get(scenario);
  }

  const callersIn = (from: Snapshot): readonly Instance[] =>
    (derivedOf(from).callers ??= instancesOf(from).filter(({ scenario, position }) =>
      waitsOf(scenario, position).some((wait) => wait.kind === "callEach"),
    ));

  /** Adds or removes one child, so that a commit that moves many doesn't look through every path each time. */
  function withChild(children: Children | null, path: string, exists: boolean): Children | null {
    if (!children) return null;
    const { base, key } = splitItem(path)!;
    // Those of a snapshot must not change, so copy the map the first time. The lists are replaced, never changed.
    const next = editableChildren.has(children) ? (children as Map<string, Siblings>) : new Map(children);
    editableChildren.add(next);
    const siblings = next.get(base) ?? [];
    next.set(base, exists ? [...siblings, [path, key]] : siblings.filter(([other]) => other !== path));
    return next;
  }

  function childrenIn(from: Pick<Snapshot, "scenarios">): Children {
    const derived = derivedOf(from);
    if (derived.children) return derived.children;
    const children = new Map<string, [string, string][]>();
    for (const path of Object.keys(from.scenarios)) {
      const item = splitItem(path);
      if (!item) continue;
      const { base, key } = item;
      const child: [string, string] = [path, key];
      const siblings = children.get(base);
      if (siblings) siblings.push(child);
      else children.set(base, [child]);
    }
    return (derived.children = children);
  }

  const childrenOf = (children: Children, path: string, { scenario }: CallEach) =>
    children.get(childPath(path, scenario.name)) ?? [];

  function permanentPath(store: Store<any>): string {
    const path = permanent.get(store);
    if (path === undefined) {
      throw new Error(`Store "${store.name}" is not included in the root of createApp`);
    }
    return path;
  }

  /** The stores that a step holds, and their descendants. */
  function ownedBy(scenario: Scenario<any>, position: AnyPosition): readonly Owned[] {
    let owned = ownedCache.get(position);
    if (!owned) ownedCache.set(position, (owned = collectOwned(scenario, position)));
    return owned;
  }

  function collectOwned(scenario: Scenario<any>, position: AnyPosition): Owned[] {
    return waitsOf(scenario, position).flatMap((wait) => {
      if (wait.kind !== "own") return [];
      const base = childPath(permanentPath(scenario.owner), wait.store.name);
      return [...collectPaths(wait.store, base)].map(([store, path]) => {
        everOwned.add(store.each ?? store);
        const state = store === wait.store ? wait.state : store.initial;
        return { store, path, state, span: wait.span, key: wait.key };
      });
    });
  }

  function findPath(from: Snapshot, store: Store<any>): string | undefined {
    const path = permanent.get(store);
    if (path !== undefined) return path;
    return (derivedOf(from).owned ??= ownedIn(from)).get(store);
  }

  const ownPath = ({ scenario, position }: Instance, store: Store<any>) =>
    ownedBy(scenario, position).find((owned) => owned.store === store)?.path;

  function ownedIn(from: Snapshot): ReadonlyMap<Store<any>, string> {
    const found = new Map<Store<any>, string>();
    for (const { scenario, position } of instancesOf(from)) {
      for (const { store, path } of ownedBy(scenario, position)) if (!found.has(store)) found.set(store, path);
    }
    return found;
  }

  function pathOf(from: Snapshot, store: Store<any>): string {
    const path = findPath(from, store);
    if (path === undefined) throw new Error(`Store "${store.name}" does not exist right now`);
    return path;
  }

  /**
   * undefined before a step has placed it or after it is gone. An error for stores that are never placed.
   * Those chosen with at count as placed once any from the same definition has been.
   */
  function findKnown(from: Snapshot, store: Store<any>): string | undefined {
    const path = findPath(from, store);
    return path === undefined && !everOwned.has(store.each ?? store) ? pathOf(from, store) : path;
  }

  /** The target paths of the lock or editable written in that step. */
  function targetsOf(from: Snapshot, instance: Instance, kind: "lock" | "editable"): string[] {
    return waitsOf(instance.scenario, instance.position).flatMap((wait) =>
      // Usually it is a store the step placed itself, so check those first.
      wait.kind === kind ? [ownPath(instance, wait.target) ?? pathOf(from, wait.target)] : [],
    );
  }

  function holdersIn(from: Snapshot, kind: "lock" | "editable"): Holders {
    const derived = derivedOf(from);
    const cached = kind === "lock" ? derived.locks : derived.editables;
    if (cached) return cached;
    const found = new Map<string, string[]>();
    for (const instance of instancesOf(from)) {
      for (const target of targetsOf(from, instance, kind)) {
        const holders = found.get(target);
        if (holders) holders.push(instance.path);
        else found.set(target, [instance.path]);
      }
    }
    return (derived[kind === "lock" ? "locks" : "editables"] = found);
  }

  /** The paths of the scenarios that target this path or one of its ancestors. */
  function* holdersOf(holders: Holders, target: string): Generator<string> {
    if (holders.size === 0) return;
    for (const path of selfAndAncestors(target)) yield* holders.get(path) ?? [];
  }

  /** The path of a scenario that is locking target. Excludes the sender's callers and callees. */
  function lockHolder(from: Snapshot, target: string, sender?: string): string | undefined {
    for (const holder of holdersOf(holdersIn(from, "lock"), target)) {
      if (sender === undefined || !isLineage(holder, sender)) return holder;
    }
    return undefined;
  }

  /** Why input to target isn't accepted. null if it is. */
  function refusalOf(from: Snapshot, target: string): Blocked | null {
    let refusal: Blocked = { reason: "readonly" };
    for (const path of holdersOf(holdersIn(from, "editable"), target)) {
      const by = lockHolder(from, target, path);
      if (by === undefined) return null;
      refusal = { reason: "locked", by };
    }
    return refusal;
  }

  /** Handing over partway through a commit is allowed; overlaps at the end of the commit are an error. */
  function assertStructure(from: Snapshot): void {
    const locks = holdersIn(from, "lock");
    const checked = new Set<string>();
    const owned = new Set<Store<any>>();
    for (const instance of instancesOf(from)) {
      const { path: holder, scenario, position } = instance;
      for (const { store } of ownedBy(scenario, position)) {
        if (permanent.has(store) || owned.has(store)) {
          throw new Error(`Store "${store.name}" is placed in more than one location`);
        }
        owned.add(store);
      }
      for (const target of targetsOf(from, instance, "lock")) {
        assertWithin(permanentPath(scenario.owner), target, `Scenario "${holder}"`);
        // Checking from the descendant's side finds an overlap with a lock on an ancestor, whichever comes first.
        for (const other of holdersOf(locks, target)) {
          if (isLineage(other, holder)) continue;
          const [first, second] = checked.has(other) ? [other, holder] : [holder, other];
          throw new Error(`"${first}" and "${second}" tried to lock "${target}" at the same time`);
        }
      }
      checked.add(holder);
      for (const target of targetsOf(from, instance, "editable")) {
        assertWithin(permanentPath(scenario.owner), target, `Scenario "${holder}"`);
      }
      for (const wait of waitsOf(scenario, position)) {
        if (wait.kind !== "value") continue;
        const { condition } = wait;
        if (condition.kind === "unlocked") findKnown(from, condition.target);
        else if (condition.kind === "test" && condition.source.kind === "store")
          findKnown(from, condition.source as Store<any>);
      }
    }
  }

  function instanceAt(from: Snapshot, path: string): Instance {
    const derived = derivedOf(from);
    derived.byPath ??= new Map(instancesOf(from).map((instance) => [instance.path, instance]));
    return derived.byPath.get(path)!;
  }

  /** Call this when a commit ends. What it changed belongs to a snapshot from now on. */
  function seal(): void {
    editableChildren = new WeakSet();
  }

  return {
    permanent,
    derivedOf,
    put,
    undo,
    seal,
    waitsOf,
    instancesOf,
    instanceAt,
    collectInstances,
    placesOf,
    callersIn,
    childrenIn,
    childrenOf,
    permanentPath,
    ownedBy,
    findPath,
    pathOf,
    findKnown,
    lockHolder,
    refusalOf,
    assertStructure,
  };
}

function collectPaths(root: Store<any>, rootPath: string): Map<Store<any>, string> {
  const paths = new Map<Store<any>, string>();
  const used = new Set<string>();
  const visit = (store: Store<any>, path: string) => {
    if (paths.has(store)) throw new Error(`Store "${store.name}" is placed in more than one location`);
    if (used.has(path)) throw new Error(`Duplicate store path: "${path}"`);
    paths.set(store, path);
    used.add(path);
    for (const child of store.children) visit(child, childPath(path, child.name));
  };
  visit(root, rootPath);
  return paths;
}
