// Reading what each view reads and sends.
import { basename } from "node:path";
import type { Node } from "../../compiler/ast.ts";
import { isFunction } from "../project.ts";
import type { ApiCall, Definitions } from "./definitions.ts";
import { type ReadFinder, readsOf } from "./reads.ts";
import type { View } from "./types.ts";

export function createViews(
  { project, report, quote, storeOf, messagesOf }: Definitions,
  { addReads, follow }: ReadFinder,
) {
  const views = new Map<Node, View>();

  function readView(call: ApiCall): void {
    const { node, args, frame } = call;
    const parent = project.parentOf(node);
    const name =
      parent?.type === "VariableDeclarator" && parent.id.type === "Identifier"
        ? parent.id.name
        : basename(project.fileOf(node)).replace(/\.\w+$/, "");
    const view: View = { name, location: project.locationOf(node), reads: readsOf(), binds: new Set() };
    views.set(node, view);
    const render = args[0] && project.resolve(args[0], frame);
    if (render?.kind !== "node" || !isFunction(render.node)) {
      report(node, `Cannot read the body of view ${name}`);
      return;
    }
    const type = node.typeArguments?.params[0];
    const inner = new Map([...render.frame, [render.node, [{ role: "view" }, { role: "typed", type }]]]);
    follow(render.node, inner, {
      onAsk: (source, frame) => addReads(view.reads, source, frame),
      onBind: (node, frame) => {
        const store = storeOf(node, frame);
        if (!store) {
          report(node, `Cannot tell which store ${quote(node)} binds to`);
          return;
        }
        view.binds.add(store);
        view.reads.stores.add(store);
        view.reads.editables.add(store);
      },
      onSend: (node, frame) => {
        for (const { senders } of messagesOf(node, frame)) {
          if (!senders.some((s) => s.kind === "view" && s.view === name)) {
            senders.push({ kind: "view", view: name, passed: false });
          }
        }
      },
    });
  }

  return { views, readView };
}
