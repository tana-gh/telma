// Reading the syntax tree of JSX.
import { childNodes, type Node } from "./ast.ts";
import { CompileError } from "./error.ts";
import { escape } from "../html.ts";

const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/i;

/** Returns the JSX not contained in other JSX, in the order it is written. */
export function outermostJsx(node: Node): Node[] {
  if (node.type === "JSXElement" || node.type === "JSXFragment") return [node];
  return childNodes(node)
    .flatMap(outermostJsx)
    .sort((a, b) => a.start - b.start);
}

/** Reading state is always a call, such as ask() or item(), so an expression without calls never changes. */
export function hasCall(node: Node): boolean {
  return (
    ["CallExpression", "NewExpression", "TaggedTemplateExpression"].includes(node.type) ||
    childNodes(node).some(hasCall)
  );
}

export function attributeName(attribute: Node): string {
  if (attribute.type === "JSXSpreadAttribute") {
    throw new CompileError("{...value} cannot be written here", attribute.start);
  }
  if (attribute.name.type !== "JSXIdentifier") {
    throw new CompileError("Attributes with a namespace are not supported", attribute.start);
  }
  return attribute.name.name;
}

/** The expression inside {}. */
export function contentOf(container: Node): Node {
  if (container.type !== "JSXExpressionContainer") {
    throw new CompileError('Write attribute values as "..." or {}', container.start);
  }
  if (container.expression.type === "JSXEmptyExpression") {
    throw new CompileError("There is no value inside {}", container.start);
  }
  return container.expression;
}

export function literal(node: Node): string | number | boolean | null | undefined {
  if (node.type === "Literal" && (node.value === null || typeof node.value !== "object")) {
    return node.value;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return undefined;
}

/** Turns an attribute value written as "..." into a JavaScript string. */
export function stringOf(node: Node): string {
  if (ENTITY.test(node.value)) {
    throw new CompileError('Write values that contain character references as {"..."}', node.start);
  }
  return JSON.stringify(node.value);
}

export type ChildItem =
  | { kind: "text"; html: string; start: number }
  | { kind: "hole" | "element"; node: Node; start: number };

/** Turns children into a list that matches the DOM nodes one to one. */
export function childrenOf(parent: Node): ChildItem[] {
  const items: ChildItem[] = [];
  const addText = (html: string, start: number) => {
    if (html === "") return;
    const last = items.at(-1);
    // The browser merges adjacent text into one node.
    if (last?.kind === "text") last.html += html;
    else items.push({ kind: "text", html, start });
  };
  for (const child of parent.children as Node[]) {
    switch (child.type) {
      case "JSXText":
        addText(escapeRaw(trimLines(child.value)), child.start);
        break;
      case "JSXElement":
        items.push({ kind: "element", node: child, start: child.start });
        break;
      case "JSXExpressionContainer": {
        if (child.expression.type === "JSXEmptyExpression") break; // A comment
        const fixed = literal(child.expression);
        if (fixed === undefined) {
          items.push({ kind: "hole", node: child.expression, start: child.start });
        } else if (fixed !== null) addText(escape(String(fixed)), child.start);
        break;
      }
      case "JSXFragment":
        // The wrapper has no meaning, so put its contents in its place.
        for (const item of childrenOf(child)) {
          if (item.kind === "text") addText(item.html, item.start);
          else items.push(item);
        }
        break;
      default:
        throw new CompileError("This syntax is not supported", child.start);
    }
  }
  return items;
}

/** The contents of <style> and <script>, where the browser doesn't turn character references back into characters. */
export function rawChildrenOf(node: Node, tag: string): ChildItem[] {
  let text = "";
  for (const child of node.children as Node[]) {
    if (child.type === "JSXText") {
      if (ENTITY.test(child.value)) {
        throw new CompileError(`Write text in <${tag}> that contains character references as {"..."}`, child.start);
      }
      text += trimLines(child.value);
      continue;
    }
    if (child.type === "JSXExpressionContainer" && child.expression.type === "JSXEmptyExpression") continue;
    const fixed = child.type === "JSXExpressionContainer" ? literal(child.expression) : undefined;
    if (fixed === undefined) throw new CompileError(`<${tag}> can only contain text`, child.start);
    if (fixed !== null) text += String(fixed);
  }
  if (new RegExp(`</${tag}|<!--`, "i").test(text)) {
    throw new CompileError(
      `<${tag}> cannot contain "</${tag}" or "<!--", since the browser would misread where it ends`,
      node.start,
    );
  }
  return text === "" ? [] : [{ kind: "text", html: text, start: node.start }];
}

/** Removes whitespace containing line breaks, following the rules of JSX. */
function trimLines(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  return lines
    .map((line, i) => {
      let trimmed = line.replace(/\t/g, " ");
      if (i > 0) trimmed = trimmed.replace(/^ +/, "");
      if (i < lines.length - 1) trimmed = trimmed.replace(/ +$/, "");
      return trimmed;
    })
    .filter((line) => line !== "")
    .join(" ");
}

/** Character references in the original code mean the same in HTML, so leave them as they are. */
const escapeRaw = (text: string) =>
  text.replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, "&amp;").replace(/</g, "&lt;");
export const quoteRaw = (text: string) => escapeRaw(text).replace(/"/g, "&quot;");
