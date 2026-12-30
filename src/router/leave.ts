// Moving to a page with another template, which only loading a new document can do.
import { TEMPLATES, templateOf, type TemplateInfo } from "../template-of.ts";

/**
 * Whether showing the page at a URL needs another template than the one this document was made from.
 * Not if the document is at that URL already, as when a static host answers with 404.html.
 */
export function isElsewhere(path: string): boolean {
  const text = globalThis.document?.querySelector(`meta[name="${TEMPLATES}"]`)?.getAttribute("content");
  if (!text) return false;
  const { own, all } = JSON.parse(text) as TemplateInfo;
  const { pathname } = new URL(path, location.origin);
  return pathname !== location.pathname && templateOf(pathname, all) !== own;
}
