import type { HistoryEntry } from "./app.ts";

/** Lists the history as what happened, where it led, and what changed. */
export function formatHistory(history: readonly HistoryEntry[]): string {
  return history.map(formatEntry).join("\n");
}

function formatEntry({ seq, cause, messages, moves, changed, blocked }: HistoryEntry): string {
  const lines = [`#${seq} ${cause.type} ${cause.name}`];
  const inner = messages.filter(
    (m, i) => !(i === 0 && (cause.type === "send" || cause.type === "emit") && m.name === cause.name),
  );
  if (inner.length) lines.push(`   sent: ${inner.map((m) => m.name).join(", ")}`);
  for (const { scenario, from, to } of moves) {
    lines.push(from === null ? `   started: ${scenario} ${to}` : `   moved: ${scenario} ${from} -> ${to}`);
  }
  if (blocked) {
    const reason =
      blocked.reason === "locked"
        ? `locked by ${blocked.by}`
        : blocked.reason === "readonly"
          ? "this step does not accept input"
          : "the target does not exist";
    const waiting = blocked.reason === "locked" && blocked.waiting;
    lines.push(`   ${waiting ? "waiting" : "refused"}: ${reason}`);
  }
  if (changed.length) lines.push(`   changed: ${changed.join(", ")}`);
  return lines.join("\n");
}
