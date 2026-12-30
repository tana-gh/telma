/** The place in the app that a link leads to. `null` if target isn't in a link, or the browser is to follow it by itself. */
export function insideLinkAt(
  target: EventTarget | null,
  isInside: (url: URL) => boolean,
): { link: Element; to: URL } | null {
  const link = target instanceof Element ? target.closest("a") : null;
  // Unlike in HTML, an SVG <a> doesn't hold its destination as a string, so work it out from the attribute.
  const href = link?.getAttribute("href") ?? null;
  const to = href === null ? null : URL.parse(href, document.baseURI);
  if (!link || !to || to.origin !== location.origin || !isInside(to)) return null;
  const frame = link.getAttribute("target");
  if (frame && frame !== "_self") return null;
  return link.hasAttribute("download") || link.relList.contains("external") ? null : { link, to };
}
