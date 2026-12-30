import type { SendContext } from "../define/context.ts";
import type { GoTo, Preload } from "../define/router.ts";
import type { Moved } from "../define/step.ts";
import type { Page } from "./types.ts";

/**
 * Moves to a page once its view is loaded, from a step. Until then the previous page stays, along with this step.
 *
 * - `ok` runs together with the move, so nothing ever sees one without the other. If the view is already loaded,
 *   that is right away.
 * - `fail` runs if the view couldn't be loaded. The page doesn't change.
 *
 * Like `Navigate`, it doesn't ask other scenarios. If a link or the back button asks for another page in the
 * meantime, that later request is dealt with first. After a restore, the view is loaded again.
 *
 * ```ts
 * leaving: ({ original }) => [
 *   goTo(routes.to("list"), {
 *     ok: ($) => $.to("left"),
 *     fail: ($) => $.to("editing", { original, error: "Could not open the list" }),
 *   }),
 * ],
 * ```
 */
export function goTo<S>(
  page: Page,
  handlers: { ok: ($: SendContext<S>) => Moved; fail: ($: SendContext<S>, error: unknown) => Moved },
): GoTo<S> {
  return { kind: "goTo", page, ...handlers };
}

/**
 * Starts loading the view of a page on entering the step, without moving there. Write it in a step that comes before
 * `goTo`, so that there is less to wait for by then. It may also be shared by several steps with `during`.
 *
 * Nothing happens if it fails, as `goTo` and links try again. Loading goes on even after the step is left.
 *
 * ```ts
 * saving: ({ article }) => [
 *   preload(routes.to("list")),
 *   run(saveArticle, article, { ... }),
 * ],
 * ```
 */
export function preload(page: Page): Preload {
  return { kind: "preload", page };
}
