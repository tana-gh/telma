// Paths are how saved data names things: "checkout/login" for a scenario called by another, "board/saving[key]"
// for one run by callEach, and "app/cart" for a store. This is the only place that builds them or takes them apart.

/** The scenario and store of the router. "@" keeps them apart from what apps define. */
export const ROUTER = "@router";
export const ROUTING = "@routing";

export const childPath = (parent: string, name: string): string => `${parent}/${name}`;

/** base is the path shared by everything the same callEach runs, made with childPath. */
export const itemPath = (base: string, key: string): string => `${base}[${key}]`;

/** Encodes a key so that it can't be confused with path separators. */
export const encodeKey = (key: string | number): string => String(key).replace(/[%/,[\]]/g, encodeURIComponent);

/** The opposite of itemPath. null if path isn't one run by callEach. Those they call aren't either. */
export function splitItem(path: string): { readonly base: string; readonly key: string } | null {
  if (!path.endsWith("]")) return null;
  const open = path.lastIndexOf("[");
  return { base: path.slice(0, open), key: path.slice(open + 1, -1) };
}

/**
 * Whether path is run by callEach, or is called by something that is.
 * The router runs scenarios like callEach does, but each only once at a time, so those don't count.
 */
export const isInItem = (path: string): boolean =>
  (path.startsWith(`${ROUTER}/`) ? path.slice(path.indexOf("/", ROUTER.length + 1) + 1 || path.length) : path).includes(
    "[",
  );

/** The name of the scenario or store at path, without the item's key. */
export const nameAt = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\[.*$/, "");

export const isWithin = (base: string, path: string): boolean => path === base || path.startsWith(`${base}/`);

/** Whether the two are caller and callee. They aren't blocked by each other's locks. */
export const isLineage = (a: string, b: string): boolean => isWithin(a, b) || isWithin(b, a);

/** path and everything it is in, from the inside out. */
export function* selfAndAncestors(path: string): Generator<string> {
  for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) yield path.slice(0, end);
}

export function assertWithin(base: string, path: string, who: string): void {
  // The page concerns the whole app, wherever the scenario or query belongs.
  if (path !== ROUTING && !isWithin(base, path)) {
    throw new Error(`${who} cannot access "${path}", which is outside "${base}"`);
  }
}
