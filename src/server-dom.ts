/**
 * The few parts of the DOM that views use, for building HTML on the server.
 * Templates are HTML that the compiler generated, so their form is known and errors needn't be considered.
 */
import type { ServerDocument } from "./dom/drawing.ts";
import { escape } from "./html.ts";

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const TOKEN = /<!--(.*?)-->|<\/([^\s>]+)>|<([^\s>]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)>|([^<]+)/gs;
/** Contents that are text as it is, up to the end tag. */
const RAW_TEXT = new Set(["style", "script"]);
const ATTRIBUTE = /([^\s=]+)(?:="([^"]*)")?/g;

/** Whether text written in a template and a value are the same. Named references other than these aren't recognized. */
const isSame = (written: string, value: string) =>
  written
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&") === value;

abstract class ServerNode {
  abstract readonly nodeType: number;
  parentNode: ServerNode | null = null;
  previousSibling: ServerNode | null = null;
  nextSibling: ServerNode | null = null;
  firstChild: ServerNode | null = null;
  lastChild: ServerNode | null = null;

  abstract toHtml(): string;

  protected inner(): string {
    let html = "";
    for (let node = this.firstChild; node; node = node.nextSibling) html += node.toHtml();
    return html;
  }

  remove(): void {
    const { parentNode: parent, previousSibling: previous, nextSibling: next } = this;
    if (!parent) return;
    if (previous) previous.nextSibling = next;
    else parent.firstChild = next;
    if (next) next.previousSibling = previous;
    else parent.lastChild = previous;
    this.parentNode = this.previousSibling = this.nextSibling = null;
  }

  insertBefore<N extends ServerNode>(node: N, before: ServerNode | null): N {
    if (node instanceof ServerFragment) {
      while (node.firstChild) this.insertBefore(node.firstChild, before);
      return node;
    }
    node.remove();
    const previous = before ? before.previousSibling : this.lastChild;
    node.parentNode = this;
    node.previousSibling = previous;
    node.nextSibling = before;
    if (previous) previous.nextSibling = node;
    else this.firstChild = node;
    if (before) before.previousSibling = node;
    else this.lastChild = node;
    return node;
  }

  append(...nodes: ServerNode[]): void {
    for (const node of nodes) this.insertBefore(node, null);
  }

  replaceWith(...nodes: ServerNode[]): void {
    for (const node of nodes) this.parentNode!.insertBefore(node, this);
    this.remove();
  }

  // Events never happen on the server.
  addEventListener(): void {}
  removeEventListener(): void {}
}

class ServerFragment extends ServerNode {
  readonly nodeType = 11;
  toHtml() {
    return this.inner();
  }
}

class ServerText extends ServerNode {
  readonly nodeType = 3;
  /** Text from a template is already HTML. */
  html: string;
  constructor(html: string) {
    super();
    this.html = html;
  }
  set nodeValue(value: string) {
    this.html = escape(value);
  }
  toHtml() {
    return this.html;
  }
}

class ServerComment extends ServerNode {
  readonly nodeType = 8;
  nodeValue: string;
  constructor(value: string) {
    super();
    this.nodeValue = value;
  }
  toHtml() {
    return `<!--${this.nodeValue}-->`;
  }
}

class ServerElement extends ServerNode {
  readonly nodeType = 1;
  readonly localName: string;
  /** Values are already HTML. */
  readonly attributes: Map<string, string>;
  // Set by views, and turned into attributes or contents in the HTML.
  value: string | undefined = undefined;
  checked: boolean | undefined = undefined;
  open: boolean | undefined = undefined;

  constructor(name: string, attributes: ReadonlyMap<string, string>) {
    super();
    this.localName = name;
    this.attributes = new Map(attributes);
  }

  get type(): string {
    return this.getAttribute("type") ?? "";
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  setAttribute(name: string, value: string): void {
    // The name may come from {...value}. The browser refuses these too, and in HTML they could add other elements.
    if (!/^[^\s\0"'<>/=]+$/.test(name))
      throw new Error(`${JSON.stringify(name)} cannot be used as the name of an attribute`);
    this.attributes.set(name, escape(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  toggleAttribute(name: string, enabled: boolean): void {
    if (enabled) this.attributes.set(name, "");
    else this.attributes.delete(name);
  }

  get options(): ServerOption[] {
    const found: ServerOption[] = [];
    const visit = (parent: ServerNode) => {
      for (let node = parent.firstChild; node; node = node.nextSibling) {
        if (node instanceof ServerElement && node.localName === "option") found.push(new ServerOption(node));
        else visit(node);
      }
    };
    visit(this);
    return found;
  }

  toHtml(): string {
    const { localName: tag, value } = this;
    let contents: string | undefined;
    if (this.checked !== undefined) this.toggleAttribute("checked", this.checked);
    if (this.open !== undefined) this.toggleAttribute("open", this.open);
    if (value !== undefined) {
      if (tag === "select") for (const option of this.options) option.selected = option.has(value);
      // The browser drops the first line break of a <textarea>.
      else if (tag === "textarea") contents = `\n${escape(value)}`;
      else this.setAttribute("value", value);
    }
    let html = `<${tag}`;
    for (const [name, value] of this.attributes) html += value === "" ? ` ${name}` : ` ${name}="${value}"`;
    return VOID.has(tag) ? `${html}>` : `${html}>${contents ?? this.inner()}</${tag}>`;
  }
}

class ServerOption {
  readonly #element: ServerElement;
  constructor(element: ServerElement) {
    this.#element = element;
  }
  has(value: string): boolean {
    return isSame(this.#written, value);
  }
  get #written(): string {
    const { attributes } = this.#element;
    if (attributes.has("value")) return attributes.get("value")!;
    let text = "";
    for (let node = this.#element.firstChild; node; node = node.nextSibling) {
      if (node instanceof ServerText) text += node.html;
    }
    return text.trim().replace(/\s+/g, " ");
  }
  get value(): string {
    return this.#written
      .replace(/&lt;/g, "<")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  }
  get selected(): boolean {
    return this.#element.hasAttribute("selected");
  }
  set selected(selected: boolean) {
    this.#element.toggleAttribute("selected", selected);
  }
}

/** A template, read once and copied each time it is used. */
type Plan = readonly (
  | string
  | { comment: string }
  | { tag: string; attributes: Map<string, string>; children: Plan }
)[];
const plans = new Map<string, Plan>();

function read(html: string): Plan {
  const root: Plan = [];
  const parents = [root as Plan[number][]];
  const token = new RegExp(TOKEN);
  for (let match = token.exec(html); match; match = token.exec(html)) {
    const [, comment, close, tag, attributes = "", text] = match;
    const siblings = parents.at(-1)!;
    if (close !== undefined) parents.pop();
    else if (text !== undefined) siblings.push(text);
    else if (tag === undefined) siblings.push({ comment: comment ?? "" });
    else {
      const children: Plan[number][] = [];
      const pairs = [...attributes.matchAll(ATTRIBUTE)].map(([, name, value = ""]) => [name!, value] as const);
      siblings.push({ tag, attributes: new Map(pairs), children });
      if (RAW_TEXT.has(tag)) {
        const end = html.indexOf(`</${tag}>`, token.lastIndex);
        if (end > token.lastIndex) children.push(html.slice(token.lastIndex, end));
        token.lastIndex = end;
      }
      if (!VOID.has(tag)) parents.push(children);
    }
  }
  return root;
}

function copyInto(parent: ServerNode, plan: Plan): void {
  for (const item of plan) {
    if (typeof item === "string") parent.append(new ServerText(item));
    else if ("comment" in item) parent.append(new ServerComment(item.comment));
    else {
      const element = new ServerElement(item.tag, item.attributes);
      copyInto(element, item.children);
      parent.append(element);
    }
  }
}

export const serverDocument = {
  createComment: (value: string) => new ServerComment(value),
  createTextNode: (value: string) => new ServerText(escape(value)),
  createDocumentFragment: () => new ServerFragment(),
  build(html: string, fragment: boolean) {
    let plan = plans.get(html);
    if (!plan) plans.set(html, (plan = read(html)));
    const holder = new ServerFragment();
    copyInto(holder, plan);
    if (fragment) return holder;
    const element = holder.firstChild!;
    element.remove();
    return element;
  },
} as unknown as ServerDocument;

export function htmlOf(node: Node): string {
  return (node as unknown as ServerNode).toHtml();
}
