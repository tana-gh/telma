// Series of nodes, and the comments that mark them in the HTML from the server.
import { cursor, Mismatch, moveCursor, serving } from "./drawing.ts";

export const TEXT = 3;
const COMMENT = 8;
export const FRAGMENT = 11;

export const isMark = (node: Node | null, start: string): node is Comment =>
  node?.nodeType === COMMENT && node.nodeValue!.startsWith(start);

export const isOpen = (node: Node | null): node is Comment => isMark(node, "[");

export function closeOf(open: Node): Comment {
  let depth = 0;
  for (let node: Node | null = open; node; node = node.nextSibling) {
    if (isOpen(node)) depth++;
    else if (isMark(node, "]") && --depth === 0) return node;
  }
  throw new Mismatch("the end of a part is missing");
}

/** What is between "[" and "]" counts as one node. */
export const endOf = (node: Node): Node => (isOpen(node) ? closeOf(node) : node);

export const make = (): Pick<Document, "createComment" | "createTextNode" | "createDocumentFragment"> =>
  serving ?? document;

/** Puts nodes between "[" and "]" on the server. */
export const enclosed = (...nodes: Node[]): Node[] => [make().createComment("["), ...nodes, make().createComment("]")];

/** Existing nodes in place of a DocumentFragment. */
interface Series {
  readonly firstChild: Node;
  readonly lastChild: Node;
  readonly isSeries: true;
}

export const seriesOf = (firstChild: Node, lastChild: Node): Node =>
  ({ firstChild, lastChild, isSeries: true }) satisfies Series as unknown as Node;

/** Has body pick up everything between open and its "]". */
export function adoptInside(open: Node | null, body: () => void): void {
  if (!isOpen(open)) throw new Mismatch("the start of a part is missing");
  const close = closeOf(open);
  const saved = cursor;
  moveCursor(open.nextSibling);
  body();
  if (cursor !== close) throw new Mismatch("there are extra elements");
  moveCursor(saved);
}

/** A series of nodes placed in the document. The nodes in between may be added or removed. */
export interface Range {
  readonly first: Node;
  readonly last: Node;
}

/** Call this before inserting into the document. Inserting empties the DocumentFragment. */
export const rangeOf = (node: Node): Range =>
  node.nodeType === FRAGMENT || (node as unknown as Partial<Series>).isSeries
    ? { first: node.firstChild!, last: node.lastChild! }
    : { first: node, last: node };

export function nodesOf({ first, last }: Range): ChildNode[] {
  const nodes = [first as ChildNode];
  for (let node = first; node !== last; nodes.push(node as ChildNode)) node = node.nextSibling!;
  return nodes;
}

export const removeRange = (range: Range) => nodesOf(range).forEach((node) => node.remove());
