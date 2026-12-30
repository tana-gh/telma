// The attributes of one element.
import type { Node } from "./ast.ts";
import { CompileError } from "./error.ts";
import { compute, value } from "./expression.ts";
import { attributeName, contentOf, hasCall, literal, quoteRaw, stringOf } from "./jsx.ts";
import type { Chunk } from "./print.ts";
import { isControl } from "./tags.ts";
import { escape } from "../html.ts";

/** Writes a call to a function of telmajs/dom/internal. */
export type Call = (name: string, ...args: Chunk[][]) => void;

/** What the attributes of an element turn into. target refers to the element. */
export interface Attributes {
  readonly html: string;
  /** Before the children. */
  setUp(call: Call, target: () => Chunk[]): void;
  /** Once the options and children are all there. */
  finish(call: Call, target: () => Chunk[]): void;
}

/** prefix is the name that telmajs/dom/internal is imported as. */
export function attributesOf(node: Node, prefix: string): Attributes {
  const { name, attributes } = node.openingElement;
  const tag = name.name as string;
  let html = "";
  const events: [string, Node][] = [];
  const dynamic: [string, Node][] = [];
  const actions: string[] = [];
  let selected: Chunk[] | null = null;
  const seen = new Set<string>();
  let reference: Node | null = null;
  // With a spread, which one comes last is only known at runtime. Pass them in the order they are written.
  const hasSpread = (attributes as Node[]).some((a) => a.type === "JSXSpreadAttribute");
  const parts: Chunk[] = [];
  let spreading = false;
  for (const attribute of attributes as Node[]) {
    if (attribute.type === "JSXSpreadAttribute") {
      parts.push(" ", ...value(attribute.argument), ",");
      spreading = true;
      continue;
    }
    const key = attributeName(attribute);
    if (seen.has(key)) throw new CompileError(`Duplicate attribute ${key}`, attribute.start);
    seen.add(key);
    const v = attribute.value as Node | null;
    const handlerOf = (): Node => {
      if (v?.type === "JSXExpressionContainer") return contentOf(v);
      throw new CompileError(`${key} takes a function`, attribute.start);
    };
    const part = (...chunks: Chunk[]) => parts.push(` { ${JSON.stringify(key)}: `, ...chunks, " },");
    // Not attributes, but things to do when the element appears.
    if (key === "autofocus" || (key === "modal" && tag === "dialog")) {
      const enabled = v === null || (v.type === "JSXExpressionContainer" && literal(contentOf(v)));
      if (typeof enabled !== "boolean") {
        throw new CompileError(`${key} can only be true or false`, attribute.start);
      }
      if (hasSpread) part(String(enabled));
      else if (enabled) actions.push(key);
    } else if (key === "ref") {
      reference = handlerOf();
      if (hasSpread) part("(", ...value(reference), ")");
    } else if (/^on[A-Z]/.test(key)) {
      const handler = handlerOf();
      if (hasSpread) part("(", ...value(handler), ")");
      else events.push([key.slice(2).toLowerCase(), handler]);
    } else if (tag === "select" && key === "value" && v !== null) {
      selected = v.type === "Literal" ? ["() => ", stringOf(v)] : compute(contentOf(v));
      if (hasSpread) part(...selected);
    } else if (hasSpread && v?.type === "JSXExpressionContainer" && literal(contentOf(v)) === undefined) {
      const content = contentOf(v);
      part(...(hasCall(content) ? compute(content) : ["(", ...value(content), ")"]));
    } else if (spreading) {
      // The value goes into the HTML; only what an earlier spread set needs to be canceled.
      part(`${prefix}.asWritten`);
      writeFixed(key, v);
    } else if (v === null || v.type === "Literal" || literal(contentOf(v)) !== undefined) {
      writeFixed(key, v);
    } else dynamic.push([key, contentOf(v)]);
  }

  function writeFixed(key: string, v: Node | null): void {
    if (v === null) html += ` ${key}=""`;
    else if (v.type === "Literal") html += ` ${key}="${quoteRaw(v.value)}"`;
    else {
      const fixed = literal(contentOf(v));
      if (typeof fixed === "boolean" && key.startsWith("aria-")) html += ` ${key}="${fixed}"`;
      else if (fixed === true) html += ` ${key}=""`;
      else if (fixed !== null && fixed !== false) html += ` ${key}="${escape(String(fixed))}"`;
    }
  }

  return {
    html,
    setUp(call, target) {
      for (const [type, handler] of events) {
        call("on", target(), [JSON.stringify(type)], value(handler));
      }
      for (const [key, content] of dynamic) {
        const quoted = [JSON.stringify(key)];
        if (isControl(tag, key)) {
          const bound = content.type === "CallExpression" && content.callee.name === "bind";
          if (bound && key === "checked" && / type="radio"/.test(html)) {
            throw new CompileError(
              "bind cannot be used for checked on a radio button. Read the value, and emit an event in onChange",
              content.start,
            );
          }
          const syncOn = key === "open" ? "toggle" : key === "value" && seen.has("onInput") ? "input" : "change";
          call("control", ["_s"], target(), quoted, compute(content), [JSON.stringify(syncOn)]);
        } else if (key === "class") {
          call("className", ["_s"], target(), hasCall(content) ? compute(content) : value(content));
        } else if (hasCall(content)) call("attr", ["_s"], target(), quoted, compute(content));
        else call("setAttr", target(), quoted, value(content));
      }

      for (const action of actions) {
        if (action === "modal") call("modal", ["_s"], target());
        else call("focus", ["_s"], target());
      }
    },
    finish(call, target) {
      if (hasSpread) call("attributes", ["_s"], target(), ["[", ...parts, " ]"]);
      else {
        if (selected) call("select", ["_s"], target(), selected);
        if (reference) call("reference", ["_s"], target(), value(reference));
      }
    },
  };
}
