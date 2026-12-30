// Between URLs and pages.
import type { Place } from "../scroll.ts";
import type { PageExtra, RouteNode, RouteTree } from "./types.ts";

/** A page without the types that depend on the tree. */
export interface AnyPage extends PageExtra {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
}

/** A node that a page is in. */
export interface Level {
  /** The names from the top, as in "articles.detail". "" for the top itself. */
  readonly node: string;
  /** Differs if a param up to here does. */
  readonly key: string;
  /** The params up to here. */
  readonly params: Readonly<Record<string, string>>;
}

interface Leaf {
  readonly name: string;
  readonly segments: readonly string[];
  /** For each node from the top, its name and the params up to there. */
  readonly nodes: readonly { readonly node: string; readonly params: readonly string[] }[];
}

/** The second argument of `defineRoutes`. */
export interface RouteOptions {
  /** Where the app is placed on the site, such as `import.meta.env.BASE_URL`. By default, the top. */
  base?: string;
  /**
   * `"hash"` puts the page after `#`, as in `/#/articles/1`, for places that can't return the app for every URL.
   * A server never receives that part, so it can't make the HTML of pages. By default, `"path"`.
   */
  mode?: "path" | "hash";
}

export type Table = ReturnType<typeof createTable>;

const split = (path: string): string[] => path.split("/").filter((part) => part !== "");
const isParam = (segment: string): boolean => segment.startsWith(":");

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null; // Not a valid encoding, such as 100%
  }
}

/** Hosts of files answer to /about.html as well as /about, and to /index and /index.html as well as /. */
function withoutFile(parts: readonly (string | null)[]): (string | null)[] {
  const last = parts.at(-1);
  if (last == null) return [...parts];
  const name = last.replace(/\.html$/, "");
  return [...parts.slice(0, -1), ...(name === "index" ? [] : [name])];
}

function leavesOf(route: RouteNode, node: string, outer: readonly string[], above: Leaf["nodes"]): Leaf[] {
  const segments = [...outer, ...split(route.path)];
  const params = segments.filter(isParam).map((segment) => segment.slice(1));
  if (new Set(params).size < params.length) throw new Error(`"${node}" has the same param twice in its path`);
  const nodes = [...above, { node, params }];
  if (!route.children) return [{ name: node, segments, nodes }];
  return Object.entries(route.children).flatMap(([name, child]) => {
    if (name === "" || name.includes("."))
      throw new Error(`The name of a page cannot be empty or contain ".": "${name}"`);
    return leavesOf(child, node === "" ? name : `${node}.${name}`, segments, nodes);
  });
}

export function createTable(tree: RouteTree, { base = "", mode = "path" }: RouteOptions) {
  const prefix = base.replace(/\/+$/, "");
  const leaves = leavesOf(tree, "", [], []);
  const byName = new Map(leaves.map((leaf) => [leaf.name, leaf]));
  if (byName.has("missing")) throw new Error('"missing" is the name of the page for unknown URLs, so choose another');
  const shapes = new Map<string, string>();
  for (const { name, segments } of leaves) {
    const shape = segments.map((segment) => (isParam(segment) ? ":" : segment)).join("/");
    const other = shapes.get(shape);
    if (other !== undefined) throw new Error(`"${other}" and "${name}" have the same URL: /${segments.join("/")}`);
    shapes.set(shape, name);
  }
  // Compared from the left, a fixed word comes before a param. Only those of the same length can fit the same URL,
  // and comparing the others as well would leave the order undefined.
  const inOrder = leaves.toSorted((a, b) => {
    if (a.segments.length !== b.segments.length) return a.segments.length - b.segments.length;
    const at = a.segments.findIndex((segment, i) => isParam(segment) !== isParam(b.segments[i]!));
    return at < 0 ? 0 : isParam(a.segments[at]!) ? 1 : -1;
  });

  const missing = (path: string, extra: PageExtra): AnyPage => ({ name: "missing", params: { path }, ...extra });

  /** Whether the page fits the tree. A saved one may be from before the tree changed. */
  const isKnown = ({ name, params }: AnyPage): boolean =>
    name === "missing"
      ? typeof params.path === "string"
      : (byName
          .get(name)
          ?.nodes.at(-1)!
          .params.every((param) => typeof params[param] === "string") ?? false);

  function placeIn(url: URL): Place {
    if (mode === "path") return url;
    const [, pathname = "", search = "", hash = ""] = /^#?([^?#]*)(\?[^#]*)?(#.*)?$/.exec(url.hash)!;
    return { pathname: pathname || "/", search, hash };
  }

  function find(parts: readonly (string | null)[]): Pick<AnyPage, "name" | "params"> | null {
    for (const { name, segments } of inOrder) {
      if (segments.length !== parts.length || parts.includes(null)) continue;
      if (!segments.every((segment, i) => isParam(segment) || segment === parts[i])) continue;
      const params = segments.flatMap((segment, i) => (isParam(segment) ? [[segment.slice(1), parts[i]!]] : []));
      return { name, params: Object.fromEntries(params) };
    }
    return null;
  }

  function parse(url: URL): AnyPage {
    const { pathname, search, hash } = placeIn(url);
    const extra = { query: Object.fromEntries(new URLSearchParams(search)), hash: decode(hash.slice(1)) ?? "" };
    const start = mode === "path" ? prefix : "";
    if (pathname !== start && !pathname.startsWith(`${start}/`)) return missing(pathname, extra);
    const parts = split(pathname.slice(start.length)).map(decode);
    const page = find(parts) ?? find(withoutFile(parts));
    return page ? { ...page, ...extra } : missing(pathname, extra);
  }

  /** The path of the page if a URL is the address of its file, such as /about.html. */
  function tidy(url: URL): string | null {
    if (mode === "hash" || !url.pathname.startsWith(`${prefix}/`)) return null;
    const parts = split(url.pathname.slice(prefix.length)).map(decode);
    const page = find(parts) ? null : find(withoutFile(parts));
    return page && pathOf({ ...page, query: {}, hash: "" });
  }

  function pathOf({ name, params }: AnyPage): string {
    // What starts with "//" would be the address of another site.
    if (name === "missing") return params.path!.replace(/^[/\\]+/, "/");
    const leaf = byName.get(name);
    if (!leaf) throw new Error(`There is no page named "${name}"`);
    const parts = leaf.segments.map((segment) => {
      if (!isParam(segment)) return encodeURIComponent(segment);
      const value = params[segment.slice(1)];
      // These would change which page the URL is of.
      if (value === undefined || value === "" || value === "." || value === "..") {
        throw new Error(`"${value}" cannot be used for ${segment} of the page "${name}"`);
      }
      return encodeURIComponent(value);
    });
    return `${mode === "path" ? prefix : ""}/${parts.join("/")}`;
  }

  function format(page: AnyPage): string {
    const search = new URLSearchParams(page.query).toString();
    const hash = page.hash === "" ? "" : `#${encodeURI(page.hash)}`;
    return `${mode === "hash" ? `${prefix}/#` : ""}${pathOf(page)}${search && `?${search}`}${hash}`;
  }

  /** The nodes a page is in, from the top. Before the first page is decided, only the top. */
  function levelsOf(page: AnyPage | null): readonly Level[] {
    const nodes = (page && byName.get(page.name)?.nodes) ?? [{ node: "", params: [] }];
    return nodes.map(({ node, params }) => ({
      node,
      key: params.map((param) => encodeURIComponent(page!.params[param]!)).join("&"),
      params: Object.fromEntries(params.map((param) => [param, page!.params[param]!])),
    }));
  }

  /** Whether a URL is of the app, rather than of something else on the same site. */
  function isInside({ pathname, hash }: URL): boolean {
    if (mode === "path") return pathname === prefix || pathname.startsWith(`${prefix}/`);
    return pathname === `${prefix}/` && (hash === "" || hash.startsWith("#/"));
  }

  function isHeading(url: URL): boolean {
    // After "#/", the browser finds nothing to go to by itself.
    if (mode === "hash") return false;
    return url.hash !== "" && url.pathname === location.pathname && url.search === location.search;
  }

  return {
    leaves,
    isKnown,
    parse,
    tidy,
    format,
    levelsOf,
    isInside,
    isHeading,
    placeOf: (): Place => placeIn(new URL(location.href)),
  };
}
