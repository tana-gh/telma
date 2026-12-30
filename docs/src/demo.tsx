// The examples running in frames, and their code. scripts/markdown.ts puts these in articles.
import { type Children, type RefTools, view } from "telmajs/dom";
import { CopyButton } from "./code.tsx";
import { CodeExpanded, DemoReported } from "./scenarios.ts";
import { Demos, type DemoReport, Expanded, Preferences } from "./state.ts";

const summaryOf = (steps: DemoReport["steps"]) =>
  Object.entries(steps)
    .map(([scenario, steps]) => `${scenario}: ${steps.join(", ")}`)
    .join(" · ");

/** height is about how tall the example is, so that little moves once it is known. */
export const Demo = view<{ name: string; height: string }>(({ ask, emit }, { name, height }) => {
  const src = `${import.meta.env.BASE_URL}demos/${name}/`;
  const running = () => ask(Demos).running[name];

  function connect(frame: HTMLIFrameElement, { watch }: RefTools) {
    const receive = ({ source, origin, data }: MessageEvent) => {
      if (source !== frame.contentWindow || origin !== location.origin) return;
      emit(DemoReported, { name, report: data as DemoReport });
    };
    window.addEventListener("message", receive);
    frame.contentWindow!.postMessage("report", location.origin);
    watch(
      () => ask(Preferences).theme,
      (theme) => {
        const root = frame.contentDocument?.documentElement;
        if (root) root.style.colorScheme = theme;
      },
    );
    return () => window.removeEventListener("message", receive);
  }

  return (
    <figure class="demo">
      <iframe src={src} title="The example" loading="lazy" height={running()?.height ?? height} ref={connect} />
      <p class="without-scripts">Turn on JavaScript to try the example here.</p>
      <figcaption>
        <span>{summaryOf(running()?.steps ?? {})}</span>
        <span class="moved">{running()?.moved ?? ""}</span>
        <a href={src} target="_blank">
          Open in a new tab, with devtools
        </a>
      </figcaption>
    </figure>
  );
});

/** The lines that define one step. Marked while the example is in it. */
export const StepLines = view<{ demo: string; scenario: string; step: string; children: Children }>(
  ({ ask }, { demo, scenario, step, children }) => {
    const isCurrent = () => ask(Demos).running[demo]?.steps[scenario]?.includes(step) ?? false;
    return (
      <span
        class={["step", { current: isCurrent() }]}
        ref={(lines, { watch }) =>
          // Where the code scrolls by itself, bring the step into view. The page itself never moves.
          watch(isCurrent, (isCurrent) => {
            const box = lines.closest("pre")!;
            if (isCurrent && ask(Demos).running[demo]?.moved) box.scrollTop = lines.offsetTop - 40;
          })
        }
      >
        {children}
      </span>
    );
  },
);

/** Code too long to show all at once. */
export const LongCode = view<{ id: string; lines: string; children: Children }>(
  ({ ask, emit }, { id, lines, children }) => {
    const isWhole = () => ask(Expanded).ids.includes(id);
    return (
      <div class={["code", "long", { whole: isWhole() }]}>
        {children}
        <CopyButton id={id} />
        <button type="button" class="expand" hidden={isWhole()} onClick={() => emit(CodeExpanded, id)}>
          Show all {lines} lines
        </button>
      </div>
    );
  },
);
