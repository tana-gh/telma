// How the names and params of pages follow from the tree of URLs.
import type { ScenarioTaking } from "../define/scenario.ts";
import type { Ask } from "../define/source.ts";
import type { Rendered } from "../dom/types.ts";

/** One part of the tree passed to `defineRoutes`. */
export interface RouteNode {
  /** The part of the path that is added here, such as `"articles/:id"`. `""` adds nothing. */
  readonly path: string;
  /** What comes below. A node with children isn't a page itself. For a page at the same path, give a child `path: ""`. */
  readonly children?: { readonly [name: string]: RouteNode };
}

/** The top of the tree. */
export interface RouteTree extends RouteNode {
  readonly path: "/";
  readonly children: { readonly [name: string]: RouteNode };
}

export type Flat<T> = { readonly [K in keyof T]: T[K] };

export type ParamsIn<P extends string> = P extends `${infer A}/${infer B}`
  ? ParamsIn<A> & ParamsIn<B>
  : P extends `:${infer N}`
    ? { readonly [K in N]: string }
    : {};

export type PathOf<T> = T extends { readonly path: infer P extends string } ? ParamsIn<P> : {};

/** The part of a page that the tree doesn't list. When only this changes, the page's scenarios go on. */
export interface PageExtra {
  /** What is after `?`. If a name is repeated, only the last one is kept. */
  readonly query: Readonly<Record<string, string>>;
  /** What is after `#`, without `#`. */
  readonly hash: string;
}

/** The pages below a node: those without children, named by their place in the tree, such as `"articles.detail"`. */
type PagesIn<C, Prefix extends string = "", Outer = {}> = {
  readonly [K in keyof C & string]: C[K] extends { readonly children: infer D }
    ? PagesIn<D, `${Prefix}${K}.`, Outer & PathOf<C[K]>>
    : { readonly name: `${Prefix}${K}`; readonly params: Flat<Outer & PathOf<C[K]>> };
}[keyof C & string];

export type KnownPage<T extends RouteTree> = PagesIn<T["children"]>;

/** A page: its name in the tree, its params, and what is after `?` and `#`. URLs that fit nothing are `"missing"`. */
export type Page<T extends RouteTree = RouteTree> = (
  | KnownPage<T>
  | { readonly name: "missing"; readonly params: { readonly path: string } }
) &
  PageExtra;

type ParamsOf<T extends RouteTree, N> = Extract<KnownPage<T>, { readonly name: N }>["params"];

export type PageArgs<T extends RouteTree, N> =
  {} extends ParamsOf<T, N>
    ? [params?: {}, extra?: Partial<PageExtra>]
    : [params: ParamsOf<T, N>, extra?: Partial<PageExtra>];

type Component = (props: {}) => Rendered;

/** A view of a page, or a function that imports it. An imported file should have the view as its default export. */
export type PageView = Component | (() => Promise<{ readonly default: Component } | Component>);

interface NodeContents<Params, Root extends RouteTree> {
  /**
   * Sends people elsewhere before a page at this node or below it is shown, such as to sign in. Return the page to go
   * to, `null` to go on as asked, or `"wait"` if that isn't known yet; it is then called again when what it read changes.
   *
   * It is called on every move, but not while a page is shown, so nothing being typed is lost. It only guides people:
   * the server must still check who may have the data.
   */
  readonly redirect?: (ask: Ask, page: Page<Root>) => Page<Root> | "wait" | null;
  /**
   * Run while the page is at this node or below it. They end on leaving it, and start anew if a param up to here changes.
   * The entry step is given those params.
   */
  readonly scenarios?: readonly ScenarioTaking<Flat<Params>>[];
}

/** What belongs to a node. A page must have a `view`. */
export type Contents<T, Outer = {}, Root extends RouteTree = RouteTree> = T extends { readonly children: infer C }
  ? NodeContents<Outer & PathOf<T>, Root> & {
      /** What surrounds the pages below. It shows them where it has `<RouterView />`. */
      readonly view?: PageView;
      readonly children: { readonly [K in keyof C]: Contents<C[K], Outer & PathOf<T>, Root> };
    }
  : NodeContents<Outer & PathOf<T>, Root> & {
      readonly view: PageView;
      /** Lists the params of every page of this kind. Needed only by `urls` of the router, if there are params. */
      readonly paths?: () => ListOf<Flat<Outer & PathOf<T>>> | Promise<ListOf<Flat<Outer & PathOf<T>>>>;
    };

type ListOf<P> = readonly P[];
