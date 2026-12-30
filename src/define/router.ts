import type { SendContext } from "./context.ts";
import type { Command, EventMessage } from "./message.ts";
import type { Scenario } from "./scenario.ts";
import type { Ask, Source } from "./source.ts";
import type { Moved } from "./step.ts";
import type { Store } from "./store.ts";

/** What `goTo` returns. */
export interface GoTo<S> {
  readonly kind: "goTo";
  readonly page: { readonly name: string };
  readonly ok: ($: SendContext<S>) => Moved;
  readonly fail: ($: SendContext<S>, error: unknown) => Moved;
}

/** What `preload` returns. */
export interface Preload {
  readonly kind: "preload";
  readonly page: { readonly name: string };
}

/** What an app needs from a router. `telmajs/router` makes it, so apps without pages don't include that code. */
export interface RouterPart {
  /** Holds the current page. It is placed outside `root`, so every scenario and query can reach it. */
  readonly store: Store<any>;
  /** Runs the scenarios of the current page. Its owner is the root of the app. */
  readonly scenarioFor: (root: Store<any>) => Scenario<any>;
  /** The request to move to another page. */
  readonly request: EventMessage<any>;
  /** Whether moving from one page to another ends what is running at path. */
  readonly isEnding: (path: string, from: unknown, to: unknown) => boolean;
  /** Loads the views a page needs. `undefined` if they are all here. */
  readonly load: (page: any) => Promise<void> | undefined;
  /** The page that a link or the back button asked for, while its view is being loaded. */
  readonly loading: Source<unknown>;
  /** Changes the page. */
  readonly navigate: Command<any>;
  /** Where `redirect` sends someone who goes to a page. The page itself if nowhere else, and `null` if it is to wait. */
  readonly resolve: (page: any, ask: Ask) => any;
  /** Remembers a page to go to once `redirect` no longer says to wait. */
  readonly hold: Command<any>;
}

/** A definition made with `createRouter`. Pass it to `createApp`. */
export interface Router {
  readonly part: RouterPart;
  /** Lists the URL of every page, to make a static site. */
  readonly urls: () => Promise<string[]>;
}
