import { ROUTING } from "../runtime/paths.ts";
import type { Edge, Flow, Message, Scenario, Sender, Step, Store, Trigger, View } from "./flow.ts";

const OUTCOMES = { ok: "succeeded", fail: "failed", restore: "on restore" };

function labelOf(on: Trigger): string {
  switch (on.kind) {
    case "event":
      return on.message.name;
    case "enter":
      return "immediately";
    case "unlocked":
      return `${on.store.name} unlocked`;
    case "value":
      return "condition met";
    case "elapsed":
      return `${on.value} ms passed`;
    case "reached":
      return `${on.value} reached`;
    case "listen":
      return `${on.source} ${on.outcome === "next" ? "value" : "failed"}`;
    case "run":
      return `${on.task} ${OUTCOMES[on.outcome]}`;
    case "goTo":
      return on.outcome === "ok" ? `${on.page} loaded` : `${on.page} failed to load`;
    case "call":
      return `${on.name} ended in ${on.exit}`;
  }
}

const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];
const code = (text: string) => (text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``);
const isRestore = (on: Trigger) => on.kind === "run" && on.outcome === "restore";

// ---- Flow diagrams ----

/** How long a condition can be and still be written on an arrow of the diagram. */
const MAX_CONDITION = 40;

/** Replaces characters that Mermaid treats as symbols inside strings. */
const quote = (lines: readonly string[]) =>
  `"${lines.map((line) => line.replace(/[#"<>&`]/g, (c) => `#${c.codePointAt(0)};`)).join("<br/>")}"`;

/** The diagram of a scenario, and notes on what doesn't fit in it. `...` in the strings stands for code. */
export interface ScenarioReport {
  readonly name: string;
  readonly location: string;
  /** Mermaid code. The element for a step is named "s" plus its index in steps. */
  readonly diagram: string;
  readonly steps: readonly string[];
  /** Conditions shown only as numbers in the diagram. */
  readonly notes: readonly string[];
  /** Every path for the events left out of the diagram. */
  readonly tables: readonly Table[];
}

export interface Table {
  readonly caption: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface Report {
  readonly scenarios: readonly ScenarioReport[];
  readonly findings: readonly string[];
  readonly unread: readonly string[];
}

export function report(flow: Flow): Report {
  return {
    scenarios: flow.scenarios.map(reportScenario),
    findings: findings(flow),
    unread: flow.unread.map(({ location, text }) => `${location}: ${text}`),
  };
}

function reportScenario(scenario: Scenario): ScenarioReport {
  const { name, location } = scenario;
  const common = commonEvents(scenario);
  const { diagram, notes } = renderDiagram(scenario, keptEdges(scenario, common));
  return {
    name,
    location,
    diagram,
    steps: scenario.steps.map((step) => step.name),
    notes: notes.map((note, i) => `condition ${i + 1}: ${code(note)}`),
    tables: common.map((message) => tableOf(scenario, message)),
  };
}

export function renderScenario(scenario: Scenario): string {
  const { diagram, notes, tables } = reportScenario(scenario);
  const parts = [`\`\`\`mermaid\n${diagram}\n\`\`\``];
  if (notes.length > 0) parts.push(notes.map((note) => `- ${note}`).join("\n"));
  for (const { caption, head, rows } of tables) {
    const line = (cells: readonly string[]) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
    parts.push([caption, "", line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n"));
  }
  return parts.join("\n\n");
}

/** Events that so many steps wait for that drawing them would crowd the diagram with arrows. */
function commonEvents({ steps }: Scenario): Message[] {
  const open = steps.filter((step) => !step.end);
  const events = open.flatMap(({ edges }) =>
    unique(edges.flatMap(({ on }) => (on.kind === "event" ? [on.message] : []))),
  );
  return unique(events).filter((message) => {
    const count = events.filter((other) => other === message).length;
    return count >= 4 && count * 2 >= open.length;
  });
}

/**
 * The paths to draw. Leaves out common, but keeps one path to each step that would otherwise seem unreachable.
 */
function keptEdges({ steps, start }: Scenario, common: readonly Message[]): Set<Edge> {
  const isCommon = ({ on }: Edge) => on.kind === "event" && common.includes(on.message);
  const kept = new Set(steps.flatMap(({ edges }) => edges.filter((edge) => !isCommon(edge))));
  for (;;) {
    const reached = reachedFrom(start, steps, (edge) => kept.has(edge));
    const next = steps
      .filter(({ name }) => reached.has(name))
      .flatMap(({ edges }) => edges)
      .find((edge) => edge.to !== null && !reached.has(edge.to) && !kept.has(edge));
    if (!next) return kept;
    kept.add(next);
  }
}

function reachedFrom(
  start: string | null,
  steps: readonly Step[],
  follows: (edge: Edge) => boolean = () => true,
): Set<string | null> {
  const reached = new Set([start]);
  // A Set also goes on to what is added during the loop.
  for (const at of reached) {
    for (const edge of steps.find((step) => step.name === at)?.edges ?? []) {
      if (edge.to !== null && follows(edge)) reached.add(edge.to);
    }
  }
  return reached;
}

function renderDiagram({ steps, start }: Scenario, kept: ReadonlySet<Edge>): { diagram: string; notes: string[] } {
  const ids = new Map(steps.map((step, i) => [step.name, `s${i}`]));
  const lines = ["flowchart TD"];
  const notes: string[] = [];

  const held = (step: Step) => [
    ...[...step.locks].map((m) => `lock ${m.name}`),
    ...[...step.owns].map((m) => `own ${m.name}`),
    ...[...step.editables].map((m) => `editable ${m.name}`),
  ];
  const nodeOf = (step: Step, omit: readonly string[]) => {
    const text = quote([
      step.name,
      ...held(step).filter((line) => !omit.includes(line)),
      ...step.runs.map((task) => `run ${task}`),
      ...step.preloads.map((page) => `preload ${page}`),
      ...step.goesTo.map((page) => `go to ${page}`),
      ...step.listens.map((source) => `listen ${source}`),
      ...step.calls.map(({ name, items }) => `${items ? "callEach" : "call"} ${name}`),
    ]);
    const id = ids.get(step.name);
    if (step.end) return `${id}(((${text})))`;
    return step.name === start ? `${id}([${text}])` : `${id}[${text}]`;
  };
  const conditionOf = ({ when }: Edge) => {
    if (when === "") return "";
    if (when === null) return " [complex condition]";
    if (when.length <= MAX_CONDITION) return ` [${when}]`;
    if (!notes.includes(when)) notes.push(when);
    return ` [condition ${notes.indexOf(when) + 1}]`;
  };

  for (const group of unique(steps.map((step) => step.group))) {
    const members = steps.filter((step) => step.group === group);
    if (group === null) {
      members.forEach((step) => lines.push(`  ${nodeOf(step, [])}`));
      continue;
    }
    // What all of them share is written on the group.
    const common = held(members[0]!).filter((line) => members.every((m) => held(m).includes(line)));
    lines.push(`  subgraph g${group}[${quote([common.length ? common.join(", ") : "during"])}]`);
    members.forEach((step) => lines.push(`    ${nodeOf(step, common)}`));
    lines.push("  end");
  }

  for (const step of steps) {
    const arrows = new Map<string, { to: string; dotted: boolean; labels: Set<string> }>();
    for (const edge of step.edges) {
      if (!kept.has(edge)) continue;
      const { on, sends } = edge;
      // Leave out paths that just stay without doing anything, if there is somewhere else to go.
      const only = step.edges.every((other) => other.on !== on || other.to === null);
      if (edge.to === null && sends.length === 0 && !only) continue;
      const to = edge.to ?? step.name;
      const dotted = edge.to === null || isRestore(on);
      const key = `${to} ${dotted}`;
      if (!arrows.has(key)) arrows.set(key, { to, dotted, labels: new Set() });
      const changes = sends.length ? ` / ${sends.map((m) => m.name).join(", ")}` : "";
      arrows.get(key)!.labels.add(labelOf(on) + conditionOf(edge) + changes);
    }
    for (const { to, dotted, labels } of arrows.values()) {
      const target = ids.get(to) ?? "unknown";
      if (target === "unknown") lines.push(`  unknown{${quote(["?"])}}`);
      const arrow = dotted ? "-.->" : "-->";
      lines.push(`  ${ids.get(step.name)} ${arrow}|${quote([...labels])}| ${target}`);
    }
  }
  return { diagram: lines.join("\n"), notes };
}

function tableOf({ steps }: Scenario, message: Message): Table {
  const waiting = steps
    .map((step) => ({
      name: step.name,
      edges: step.edges.filter(({ on }) => on.kind === "event" && on.message === message),
    }))
    .filter(({ edges }) => edges.length > 0);
  const sends = waiting.some(({ edges }) => edges.some((edge) => edge.sends.length > 0));

  // Steps that behave exactly the same are written together.
  const groups = new Map<string, { names: string[]; rows: string[][] }>();
  for (const { name, edges } of waiting) {
    const rows = edges.map(({ when, to, sends: sent }) => [
      when === null ? "complex condition" : when && code(when),
      to === null ? "stays" : code(to),
      ...(sends ? [sent.map((m) => code(m.name)).join(", ")] : []),
    ]);
    const key = JSON.stringify(rows);
    const group = groups.get(key);
    if (group) group.names.push(name);
    else groups.set(key, { names: [name], rows });
  }
  const rest = steps.filter((s) => !s.end && !waiting.some(({ name }) => name === s.name));
  const others = rest.length ? ` Steps that do not wait for it: ${rest.map((s) => code(s.name)).join(", ")}.` : "";
  return {
    caption: `Many steps wait for ${code(message.name)}, so the diagram shows only some of its paths.${others}`,
    head: ["Step", "Condition", "Next", ...(sends ? ["Commands"] : [])],
    rows: [...groups.values()].flatMap(({ names, rows }) =>
      rows.map((row, i) => [i === 0 ? names.map(code).join(", ") : "", ...row]),
    ),
  };
}

// ---- Effects ----

interface Effects {
  /** The names of what changes, and the commands that cause it. */
  readonly changes: Map<string, Set<string>>;
  readonly views: Set<View>;
}

/** Whether store is target or one of its descendants. */
function covers(target: Store, store: Store, seen = new Set<Store>()): boolean {
  if (target === store) return true;
  if (seen.has(target)) return false;
  seen.add(target);
  return [...target.children].some((child) => covers(child, store, seen));
}

/** What a message, or input to a store, changes. */
function effectsOf(flow: Flow, cause: Message | Store): Effects {
  const changes: Effects["changes"] = new Map();
  const views = new Set<View>();
  const change = (what: string, by: string | null, reads: (view: View) => boolean) => {
    if (!changes.has(what)) changes.set(what, new Set());
    if (by !== null) changes.get(what)!.add(by);
    flow.views.filter(reads).forEach((view) => views.add(view));
  };

  const command = ({ owner, name }: Message) => {
    if (owner) write(owner, name);
  };
  const write = (owner: Store, by: string | null) => {
    change(owner.name === ROUTING ? "the page" : code(owner.name), by, ({ reads }) => reads.stores.has(owner));
    wake((on) => on.kind === "value" && on.reads.stores.has(owner));
    if (owner.name === ROUTING) {
      for (const scenario of flow.pageScenarios) {
        change(`whether ${code(scenario.name)} is running`, by, ({ reads }) => reads.scenarios.has(scenario));
      }
    }
    // What callEach runs is added and removed as the list changes.
    for (const { steps } of flow.scenarios) {
      for (const { scenario, items } of steps.flatMap((step) => step.calls)) {
        if (!scenario || !items?.stores.has(owner)) continue;
        change(`the set of running ${code(scenario.name)}`, by, ({ reads }) => reads.scenarios.has(scenario));
      }
    }
  };
  const seen = new Set<Edge>();
  /** What may run next because a change makes its condition hold. */
  const wake = (matches: (on: Trigger) => boolean) => {
    for (const scenario of flow.scenarios) {
      for (const step of scenario.steps) {
        for (const edge of step.edges) if (matches(edge.on)) move(scenario, step, edge);
      }
    }
  };
  const move = (scenario: Scenario, from: Step, edge: Edge) => {
    if (seen.has(edge)) return;
    seen.add(edge);
    for (const sent of edge.sends) if (sent.kind === "command") command(sent);
    if (edge.to === null) return;
    change(`the position of ${code(scenario.name)}`, null, ({ reads }) => reads.scenarios.has(scenario));
    wake((on) => on.kind === "value" && on.reads.scenarios.has(scenario));
    const to = scenario.steps.find((step) => step.name === edge.to);
    if (!to) return;

    // What only one of the steps has appears or disappears with the move.
    const differs = <T>(a: Iterable<T>, b: Iterable<T>) => {
      const [x, y] = [new Set(a), new Set(b)];
      return [...x].filter((v) => !y.has(v)).concat([...y].filter((v) => !x.has(v)));
    };
    for (const target of differs(from.locks, to.locks)) {
      change(`the lock on ${code(target.name)}`, null, ({ reads }) =>
        [...reads.locks].some((read) => covers(target, read)),
      );
      wake(
        (on) =>
          (on.kind === "unlocked" && from.locks.has(target) && covers(target, on.store)) ||
          (on.kind === "value" && [...on.reads.locks].some((read) => covers(target, read))),
      );
    }
    for (const target of differs(from.editables, to.editables)) {
      change(`whether ${code(target.name)} accepts input`, null, ({ reads }) =>
        [...reads.editables].some((read) => covers(target, read)),
      );
      wake((on) => on.kind === "value" && [...on.reads.editables].some((read) => covers(target, read)));
    }
    for (const owned of differs(from.owns, to.owns)) {
      change(`whether ${code(owned.name)} exists`, null, ({ reads }) => reads.stores.has(owned));
    }
    const calls = (step: Step) => step.calls.flatMap((c) => (c.scenario ? [c.scenario] : []));
    for (const called of differs(calls(from), calls(to))) {
      change(`whether ${code(called.name)} exists`, null, ({ reads }) => reads.scenarios.has(called));
    }

    // On reaching an exit, the caller runs next.
    if (to.end) {
      for (const [caller, step, exit] of exitsOf(flow, scenario, to.name)) move(caller, step, exit);
    }
  };

  if (!("kind" in cause)) write(cause, null);
  else if (cause.owner) write(cause.owner, null);
  for (const scenario of flow.scenarios) {
    for (const step of scenario.steps) {
      for (const edge of step.edges) {
        if (edge.on.kind === "event" && edge.on.message === cause) move(scenario, step, edge);
      }
    }
  }
  return { changes, views };
}

/** The paths callers take when scenario ends at exit. */
function exitsOf(flow: Flow, scenario: Scenario, exit: string): [Scenario, Step, Edge][] {
  return flow.scenarios.flatMap((caller) =>
    caller.steps.flatMap((step) =>
      step.edges
        .filter(({ on }) => on.kind === "call" && on.scenario === scenario && on.exit === exit)
        .map((edge): [Scenario, Step, Edge] => [caller, step, edge]),
    ),
  );
}

function senderText(sender: Sender): string {
  switch (sender.kind) {
    case "view":
      return code(sender.view) + (sender.passed ? " (passed on)" : "");
    case "scenario":
      return `${code(sender.scenario.name)} at ${code(sender.step)} (${labelOf(sender.on)})`;
    case "router":
      return "the router";
    case "other":
      return `${sender.location}${sender.via ? ` (${code(sender.via)})` : ""}`;
  }
}

function waitTexts(flow: Flow, message: Message): string[] {
  return flow.scenarios.flatMap((scenario) =>
    scenario.steps.flatMap((step) => {
      const edges = step.edges.filter(({ on }) => on.kind === "event" && on.message === message);
      if (edges.length === 0) return [];
      const targets = unique(edges.map(({ to }) => (to === null ? "stays" : code(to))));
      const exits = edges.flatMap(({ to }) =>
        to !== null && scenario.steps.some((s) => s.name === to && s.end) ? exitsOf(flow, scenario, to) : [],
      );
      const after = unique(
        exits.map(
          ([caller, from, { to }]) =>
            `${code(caller.name)} at ${code(from.name)} → ${to === null ? "stays" : code(to)}`,
        ),
      );
      const rest = after.length ? `, then ${after.join(", ")}` : "";
      return [`${code(scenario.name)} at ${code(step.name)} → ${targets.join(" / ")}${rest}`];
    }),
  );
}

const listOf = (label: string, items: readonly string[]) =>
  items.length === 0
    ? [`- ${label}: none`]
    : items.length === 1
      ? [`- ${label}: ${items[0]}`]
      : [`- ${label}:`, ...items.map((item) => `  - ${item}`)];

function effectLines(flow: Flow, cause: Message | Store): string[] {
  const { changes, views } = effectsOf(flow, cause);
  return [
    ...listOf("Changes", [...[...changes].map(([what, by]) => what + (by.size ? ` (${[...by].join(", ")})` : ""))]),
    `- Views affected: ${[...views].map(({ name }) => code(name)).join(", ") || "none"}`,
  ];
}

/** Stores connected to an input with bind. */
const boundStores = (flow: Flow): Store[] => unique(flow.views.flatMap(({ binds }) => [...binds]));

/** The steps that accept input to store. */
const editableSteps = (flow: Flow, store: Store): string[] =>
  flow.scenarios.flatMap(({ name, steps }) =>
    steps
      .filter(({ editables }) => [...editables].some((target) => covers(target, store)))
      .map((step) => `${code(name)} at ${code(step.name)}`),
  );

function renderInput(flow: Flow, store: Store): string {
  const views = flow.views.filter(({ binds }) => binds.has(store));
  return [
    `### Input to ${store.name}`,
    "",
    ...listOf(
      "Entered in",
      views.map(({ name }) => code(name)),
    ),
    ...listOf("Accepted by", editableSteps(flow, store)),
    ...effectLines(flow, store),
  ].join("\n");
}

function renderMessage(flow: Flow, message: Message): string {
  return [
    `### ${message.name}`,
    "",
    `${message.kind === "command" ? "Command" : "Event"} (${message.location})`,
    "",
    ...listOf("Sent by", unique(message.senders.map(senderText))),
    ...(message.kind === "event" ? listOf("Awaited by", waitTexts(flow, message)) : []),
    ...effectLines(flow, message),
  ].join("\n");
}

// ---- Things to check ----

/** Every scenario that callEach runs, including those called from them. */
function eachScenarios({ scenarios }: Flow): { direct: Set<Scenario>; all: Set<Scenario> } {
  const called = (steps: readonly Step[], onlyEach: boolean) =>
    steps.flatMap(({ calls }) =>
      calls.flatMap(({ scenario, items }) => (scenario && (items || !onlyEach) ? [scenario] : [])),
    );
  const direct = new Set(scenarios.flatMap(({ steps }) => called(steps, true)));
  const all = new Set(direct);
  // A Set also goes on to what is added during the loop.
  for (const { steps } of all) for (const scenario of called(steps, false)) all.add(scenario);
  return { direct, all };
}

function findings(flow: Flow): string[] {
  const waited = new Set(
    flow.scenarios.flatMap(({ steps }) =>
      steps.flatMap(({ edges }) => edges.map(({ on }) => (on.kind === "event" ? on.message : null))),
    ),
  );
  const found: string[] = [];
  for (const { location, text } of flow.unsettled) {
    found.push(
      `If a lock refuses ${text} (${location}), the scenario carries on without applying it. Continue it with to or stay, and then locked`,
    );
  }
  const each = eachScenarios(flow);
  for (const { scenario, location } of flow.keyless) {
    if (!each.direct.has(scenario)) continue;
    found.push(
      `${code(scenario.name)}, read at ${location}, is run by callEach. Choose which one to read with ${code(`maybe(${scenario.name}, key)`)}`,
    );
  }
  for (const { name, location, steps } of [...each.all]) {
    for (const owned of unique(steps.flatMap((step) => [...step.owns]))) {
      if (owned.each) continue;
      found.push(
        `${code(name)} (${location}) is run by callEach, so own cannot place ${code(owned.name)}. Define it with storeEach and choose one with at`,
      );
    }
  }
  for (const store of boundStores(flow)) {
    if (editableSteps(flow, store).length > 0) continue;
    found.push(
      `${code(store.name)} is connected to an input with bind, but no step contains ${code(`editable(${store.name})`)}, so nothing can be entered`,
    );
  }
  for (const message of flow.messages) {
    const name = `${code(message.name)} (${message.location})`;
    if (message.senders.length === 0) found.push(`${name} is never sent`);
    if (message.kind === "event" && !waited.has(message) && !message.senders.some((s) => s.kind === "router")) {
      found.push(`No scenario waits for ${name}`);
    }
  }
  for (const { name, location, start, steps } of flow.scenarios) {
    const reached = reachedFrom(start, steps);
    if (start === null || reached.has("?")) continue; // Can't tell if some destinations couldn't be read.
    for (const step of steps) {
      if (!reached.has(step.name)) {
        found.push(`Nothing moves to ${code(step.name)} of ${code(name)} (${location})`);
      }
    }
  }
  return found;
}

// ---- The whole report ----

export function render(flow: Flow): string {
  const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join("\n") || "None";
  const inputs = boundStores(flow);
  const sections = [
    "# Flow diagrams and effects",
    "## Scenarios",
    ...flow.scenarios.map((scenario) => `### ${scenario.name}\n\n${scenario.location}\n\n${renderScenario(scenario)}`),
    "## Messages",
    ...flow.messages.map((message) => renderMessage(flow, message)),
    ...(inputs.length > 0 ? ["## Inputs", ...inputs.map((store) => renderInput(flow, store))] : []),
    "## Things to check",
    list(findings(flow)),
    "## Could not be read",
    list(flow.unread.map(({ location, text }) => `${location}: ${text}`)),
  ];
  return `${sections.join("\n\n")}\n`;
}
