// Reading state through ask, and telling what was read so that it can be read again when that changes.
import type { IsEditable, IsLocked, Maybe, Query } from "../define/query.ts";
import type { Scenario } from "../define/scenario.ts";
import type { Source } from "../define/source.ts";
import type { Store } from "../define/store.ts";
import { assertWithin, encodeKey } from "./paths.ts";
import type { Structure } from "./structure.ts";
import type { Snapshot } from "./types.ts";

type Target = Store<any> | Scenario<any>;

/** Something that was read. Two with the same id are the same thing; the id is only compared, never taken apart. */
export type Dep = { readonly id: string } & (
  | { readonly kind: "state" | "position"; readonly path: string }
  | Derivation
);

/** Something determined by positions alone. */
type Derivation = { readonly id: string } & (
  | { readonly kind: "isLocked" | "isEditable"; readonly target: Store<any> }
  /** Where target is now. item is the key of the one to choose from those run by callEach. */
  | { readonly kind: "place"; readonly target: Target; readonly item: string | undefined }
);

export type Track = (dep: Dep, value: unknown) => void;
type Deps = Map<string, { readonly dep: Dep; readonly value: unknown }>;

export const isDerivation = (dep: Dep): dep is Derivation => dep.kind !== "state" && dep.kind !== "position";
export const stateDep = (path: string): Dep => ({ kind: "state", id: `state ${path}`, path });
export const positionDep = (path: string): Dep => ({ kind: "position", id: `position ${path}`, path });

export type Reading = ReturnType<typeof createReading>;

export function createReading(structure: Structure, roots: readonly Scenario<any>[]) {
  const { permanent, derivedOf, placesOf, findPath, pathOf, lockHolder, refusalOf } = structure;
  const queryCache = new WeakMap<Query<any>, { deps: Deps; value: unknown }>();
  /** For stores that live as long as the app, which are read the most. */
  const permanentDeps = new Map([...permanent.values()].map((path) => [path, stateDep(path)]));
  /** A number for each definition, to tell apart those with the same name. */
  const numbers = new WeakMap<Target, number>();
  let count = 0;

  function numberOf(target: Target): number {
    let number = numbers.get(target);
    if (number === undefined) numbers.set(target, (number = count++));
    return number;
  }

  const checkDep = (kind: "isLocked" | "isEditable", target: Store<any>): Derivation => ({
    kind,
    id: `${kind} ${numberOf(target)}`,
    target,
  });

  const placeDep = (target: Target, item: string | undefined): Derivation => ({
    kind: "place",
    id: item === undefined ? `place ${numberOf(target)}` : `place ${numberOf(target)} ${item}`,
    target,
    item,
  });

  function valueOf(dep: Dep, from: Snapshot): unknown {
    if (isDerivation(dep)) return derive(dep, from);
    return dep.kind === "state" ? from.stores[dep.path] : from.scenarios[dep.path];
  }

  /** Finds a value determined by positions. If positions change but this value doesn't, its readers aren't affected. */
  function derive(dep: Derivation, from: Snapshot): unknown {
    const { values } = derivedOf(from);
    if (values.has(dep.id)) return values.get(dep.id);
    let value: unknown;
    if (dep.kind === "place") value = locate(dep.target, from, dep.item);
    else {
      const path = findPath(from, dep.target);
      if (path === undefined) value = false;
      else value = dep.kind === "isLocked" ? lockHolder(from, path) !== undefined : refusalOf(from, path) === null;
    }
    values.set(dep.id, value);
    return value;
  }

  /** The path of something that exists only during a step. If it can't be narrowed to one, returns why. */
  function locate(
    target: Target,
    from: Snapshot,
    item: string | undefined,
  ): string | undefined | { readonly reason: string } {
    if (target.kind === "store") return findPath(from, target);
    const places = placesOf(from, target);
    if (item === undefined && places && places.byKey.size > 0) {
      return {
        reason: `"${target.name}" is run by callEach. Choose which one to read with maybe(${target.name}, key)`,
      };
    }
    const matches = (item === undefined ? places?.single : places?.byKey.get(item)) ?? [];
    if (matches.length > 1) {
      return {
        reason: `Scenario "${target.name}" is running in more than one place, so it is unclear which one to read`,
      };
    }
    return matches[0]?.path;
  }

  /** The path to read from now. undefined if it doesn't exist. */
  function pathTo(target: Target, from: Snapshot, track?: Track, key?: string | number): string | undefined {
    if (target.kind === "store") {
      const path = permanent.get(target);
      if (path !== undefined) return path;
    } else if (key === undefined && roots.includes(target)) {
      return target.name;
    }
    const place = placeDep(target, key === undefined ? undefined : encodeKey(key));
    const located = derive(place, from) as ReturnType<typeof locate>;
    track?.(place, located);
    if (typeof located === "object") throw new Error(located.reason);
    return located;
  }

  /** Reads the state of a store or the position of a scenario. undefined if it doesn't exist. */
  function find(target: Target, from: Snapshot, track?: Track, key?: string | number): unknown {
    const path = pathTo(target, from, track, key);
    if (path === undefined) return undefined;
    const isStore = target.kind === "store";
    const value = isStore ? from.stores[path] : from.scenarios[path];
    track?.(isStore ? (permanentDeps.get(path) ?? stateDep(path)) : positionDep(path), value);
    return value;
  }

  function read(source: Source<any>, from: Snapshot, track?: Track): any {
    switch (source.kind) {
      case "isLocked":
      case "isEditable": {
        const dep = checkDep(source.kind, (source as IsLocked | IsEditable).target);
        const value = derive(dep, from);
        track?.(dep, value);
        return value;
      }
      case "maybe":
        return find((source as Maybe<any>).source, from, track, (source as Maybe<any>).key) ?? null;
      case "store":
      case "scenario": {
        const target = source as Target;
        const value = find(target, from, track);
        if (value === undefined) {
          throw new Error(
            `"${target.name}" does not exist right now. Use maybe() to read something that may not exist`,
          );
        }
        return value;
      }
      case "query":
        return readQuery(source as Query<any>, from, track);
    }
  }

  function isUnchanged(deps: Deps, from: Snapshot): boolean {
    for (const { dep, value } of deps.values()) if (valueOf(dep, from) !== value) return false;
    return true;
  }

  function readQuery(query: Query<any>, from: Snapshot, track?: Track): unknown {
    let cached = queryCache.get(query);
    if (!cached || !isUnchanged(cached.deps, from)) {
      const deps: Deps = new Map();
      const collect: Track = (dep, value) => deps.set(dep.id, { dep, value });
      let value: unknown;
      try {
        value = query.compute(read(query.owner, from, collect), (inner) => {
          const path = findPath(from, ownerOf(inner));
          if (path !== undefined) assertWithin(pathOf(from, query.owner), path, "A query");
          return read(inner, from, collect);
        });
      } catch (error) {
        // Report the dependencies even on failure, so that it is computed again when what it read changes.
        if (track) for (const { dep, value } of deps.values()) track(dep, value);
        throw error;
      }
      cached = { deps, value };
      queryCache.set(query, cached);
    }
    if (track) for (const { dep, value } of cached.deps.values()) track(dep, value);
    return cached.value;
  }

  return { read, valueOf };
}

function ownerOf(source: Source<any>): Store<any> {
  switch (source.kind) {
    case "store":
      return source as Store<any>;
    case "isLocked":
    case "isEditable":
      return (source as IsLocked | IsEditable).target;
    case "maybe":
      return ownerOf((source as Maybe<any>).source);
    case "query":
    case "scenario":
      return (source as Query<any> | Scenario<any>).owner;
  }
}
