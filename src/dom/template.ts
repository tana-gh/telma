// Static HTML, and filling the holes in it.
import type { Ask } from "../define/source.ts";
import { adopting, cursor, Mismatch, moveCursor, serving } from "./drawing.ts";
import { adoptInside, enclosed, endOf, FRAGMENT, isMark, isOpen, make, seriesOf, TEXT } from "./nodes.ts";
import type { Rendered, Scope, View } from "./types.ts";
import { isRendered, viewIn } from "./view.ts";

/** <style> and <script> with their contents, in which "<" doesn't start an element. $1 is the start tag. */
const RAW_CONTENTS = /(<(style|script)(?:\s+[^\s=>]+(?:="[^"]*")?)*>)[^]*?<\/\2>/g;

/** Static HTML. It is parsed only the first time and cloned after that. */
export function template(html: string): () => HTMLElement;
/** Anything other than a single element is cloned as a DocumentFragment. svg is for what goes inside <svg>. */
export function template(html: string, fragment: boolean, svg?: boolean): () => Node;
export function template(html: string, fragment = false, svg = false): () => Node {
  let source: Node | undefined;
  return () => {
    if (serving) return serving.build(html, fragment);
    if (!source) {
      const holder = document.createElement("template");
      holder.innerHTML = svg ? `<svg>${html}</svg>` : html;
      const { content } = holder;
      if (svg) content.replaceChildren(...content.firstChild!.childNodes);
      // For things like a <tr> directly under <table>, the browser adds elements and the holes shift.
      const written = html.replace(RAW_CONTENTS, "$1").match(/<[a-z]/gi)?.length ?? 0;
      if (content.querySelectorAll("*").length !== written) {
        throw new Error(`The browser changed the structure because of nesting that is not valid HTML: ${html}`);
      }
      source = fragment ? content : content.firstElementChild!;
    }
    return adopting ? pickUp(source) : document.importNode(source, true);
  };
}

/** Picks up the existing nodes for a template. */
function pickUp(source: Node): Node {
  const first = cursor;
  const expected = (source.nodeType === FRAGMENT ? source.firstChild! : source).nodeName.toLowerCase();
  if (!first) throw new Mismatch(`<${expected}> is missing`);
  if (source.nodeType !== FRAGMENT) {
    if (first.nodeName !== source.nodeName) {
      throw new Mismatch(`there is <${first.nodeName.toLowerCase()}> where <${expected}> should be`);
    }
    moveCursor(first.nextSibling);
    return first;
  }
  let last = endOf(first);
  for (let i = 1; i < source.childNodes.length; i++) {
    if (!last.nextSibling) throw new Mismatch("some elements are missing");
    last = endOf(last.nextSibling);
  }
  moveCursor(last.nextSibling);
  return seriesOf(first, last);
}

/** Follows child indexes from root. */
export function at(root: Node, ...path: number[]): any {
  if (adopting) return adoptedAt(root, path);
  let node = root;
  for (const index of path) {
    node = node.firstChild!;
    for (let i = 0; i < index; i++) node = node.nextSibling!;
  }
  return node;
}

function adoptedAt(root: Node, path: readonly number[]): Node {
  let parent = root;
  for (const index of path) {
    let node: Node | null = parent.firstChild;
    for (let i = 0; i < index && node; i++) node = endOf(node).nextSibling;
    // Empty text leaves nothing in the HTML.
    if (!node && index === 0 && parent.nodeType === 1) node = parent.appendChild(document.createTextNode(""));
    if (!node) throw new Mismatch("some elements are missing");
    parent = node;
  }
  return parent;
}

/** Replaces a marker with an empty text node. */
export function hole(marker: ChildNode): Text {
  if (adopting) {
    if (!isOpen(marker)) throw new Mismatch("the place for text is missing");
    const next = marker.nextSibling!;
    return next.nodeType === TEXT ? (next as Text) : marker.parentNode!.insertBefore(document.createTextNode(""), next);
  }
  const node = make().createTextNode("");
  if (serving) {
    marker.replaceWith(...enclosed(node));
    return node;
  }
  marker.replaceWith(node);
  return node;
}

/** Text that is the only child of an element needs no markers. At the top of a series, it would merge with what is next to it. */
function lone(node: Node): Node {
  if (adopting && node.nodeType !== TEXT) return hole(node as ChildNode);
  // With several children, the compiler has already called hole.
  if (serving && node.parentNode!.nodeType === FRAGMENT && !isOpen(node.previousSibling))
    return hole(node as ChildNode);
  return node;
}

export function setText(node: Node, value: unknown): void {
  if (isRendered(value)) {
    throw new Error("An element returned from a function call cannot be placed in {}. Use Show or Switch");
  }
  if (typeof value === "function" || (typeof value === "object" && value !== null)) {
    throw new Error("A {} in JSX has a value that cannot be shown as text. Did you forget ask() or ()?");
  }
  node.nodeValue = value === null || value === undefined ? "" : String(value);
}

/** Puts a value that never changes in place of a marker. Builds it if it is an element; otherwise makes it text. */
export function insert(scope: Scope, marker: ChildNode, value: unknown): void {
  if (isRendered(value)) place(scope, marker, value as Rendered);
  else if (Array.isArray(value)) {
    let markers: ChildNode[] = [];
    if (adopting) {
      adoptInside(marker, () => {
        for (; cursor && !isMark(cursor, "]"); moveCursor(endOf(cursor).nextSibling)) markers.push(cursor as ChildNode);
      });
      if (markers.length !== value.length) throw new Mismatch("the number of children differs");
    } else {
      markers = value.map(() => make().createComment(""));
      if (serving) marker.replaceWith(...enclosed(...markers));
      else marker.replaceWith(...(markers.length ? markers : [document.createTextNode("")]));
    }
    markers.forEach((each, i) => insert(scope, each, value[i]));
  } else setText(marker.nodeType === TEXT ? lone(marker) : hole(marker), value);
}

export function text(scope: Scope, place: Node, compute: (ask: Ask) => unknown): void {
  const node = lone(place);
  scope.watch(compute, (value) => setText(node, value));
}

/** Replaces a marker with another view. */
export function place(scope: Scope, marker: ChildNode, view: Rendered | View): void {
  if (adopting) {
    adoptInside(marker, () => viewIn(view)(scope));
    return;
  }
  const node = viewIn(view)(scope);
  marker.replaceWith(...(serving ? enclosed(node) : [node]));
}
