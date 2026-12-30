import type { App } from "./app.ts";
import type { EventMessage } from "./define/message.ts";
import type { Source } from "./define/source.ts";
import type { ScrollOptions } from "./scroll.ts";
import { follow } from "./url/follow.ts";

export type { ScrollOptions } from "./scroll.ts";

/** How to turn pages into URLs and back. R is the type of a page. */
export interface UrlOptions<R> {
  /** The current page. While it is `null`, because it isn't decided yet, the URL is left alone. */
  route: Source<R | null>;
  /** A request to go somewhere, made by a link or the back button. */
  request: EventMessage<R>;
  /** `format(parse(url))` must always be a string for the same page. */
  parse: (url: URL) => R;
  /** Returns a path. */
  format: (route: R) => string;
  /**
   * Scrolls the window after moving: to the top of a new page, to the heading that `#` points to, or to where the
   * reader was when going back, forward or reloading. If only the part after `?` changes, it stays where it is.
   * By default, nothing is scrolled except by the browser itself.
   */
  scroll?: boolean | ScrollOptions<R>;
}
/**
 * Keeps the page and the URL in step.
 *
 * - When the page changes, changes the URL and adds it to the history.
 * - Going back or forward, or opening a URL, doesn't change the page directly but emits `request`.
 *   If the page still hasn't changed after that, the request is taken as declined and the URL is put back.
 * - Links work the same way. Those with `target`, `download` or `rel="external"`, those to other sites, and
 *   clicks that open another tab, such as with Ctrl held, are left to the browser.
 * - Moving later to a destination that was declined goes back to that history entry instead of adding one.
 *
 * ```ts
 * syncUrl(app, { route, request: NavigateRequested, parse: parseRoute, format: formatRoute });
 * ```
 */
export function syncUrl<R>(app: App, options: UrlOptions<R>): () => void {
  return follow(app, options).stop;
}
