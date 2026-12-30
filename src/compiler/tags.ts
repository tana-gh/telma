// The elements of HTML and SVG.
import type { Node } from "./ast.ts";
import type { ChildItem } from "./jsx.ts";

export const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
/** Elements where comments are treated as text, so a marker for a hole can't be placed. */
export const RAW_TEXT = new Set(["textarea", "title", "script", "style"]);
/** Elements whose name also exists in HTML. */
export const SHARED = new Set(["a", "script", "style", "title"]);
export const SVG_ONLY = new Set(
  (
    "animate animateMotion animateTransform circle clipPath defs desc ellipse feBlend feColorMatrix " +
    "feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight " +
    "feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode " +
    "feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence filter " +
    "foreignObject g image line linearGradient marker mask metadata mpath path pattern polygon polyline " +
    "radialGradient rect set stop switch symbol text textPath tspan use view"
  ).split(" "),
);

export const isTag = (name: Node) => name.type === "JSXIdentifier" && /^[a-z]/.test(name.name);

/** Decides between HTML and SVG from the names of the elements in a series. */
export function spaceOf(items: readonly ChildItem[]): "html" | "svg" | null {
  const tags = items.flatMap((item) => {
    const name = item.kind === "element" ? item.node.openingElement.name : null;
    return name && isTag(name) ? [name.name as string] : [];
  });
  if (tags.some((tag) => SVG_ONLY.has(tag))) return "svg";
  return tags.some((tag) => tag !== "svg" && !SHARED.has(tag)) ? "html" : null;
}

/** Whether the user can change the attribute too, so that it has to be kept matched to the state. */
export const isControl = (tag: string, name: string): boolean =>
  name === "value"
    ? tag === "input" || tag === "textarea"
    : (name === "checked" && tag === "input") || (name === "open" && tag === "details");
