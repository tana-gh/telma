// What the articles use besides plain HTML. scripts/markdown.ts puts these in.
import { type Children, For, view } from "telmajs/dom";
import { CopyPressed, copying, PackageManagerChosen } from "./scenarios.ts";
import { PACKAGE_MANAGERS, type PackageManager } from "./site.ts";
import { Preferences } from "./state.ts";

const LABELS = { idle: "Copy", copying: "Copy", copied: "Copied", failed: "Couldn't copy" };

export const CopyButton = view<{ id: string }>(({ ask, emit }, { id }) => {
  const label = () => {
    const { step, data } = ask(copying);
    return step !== "idle" && data.id === id ? LABELS[step] : LABELS.idle;
  };
  return (
    <button
      type="button"
      class="copy"
      onClick={(e) => {
        const text = e.currentTarget.parentElement!.querySelector("pre")!.textContent;
        emit(CopyPressed, { id, text });
      }}
    >
      {label()}
    </button>
  );
});

export const PackageManagers = view(({ ask, emit }) => (
  <div class="choices" role="group" aria-label="Package manager">
    <For each={PACKAGE_MANAGERS} key={(name) => name}>
      {(name) => (
        <button
          type="button"
          aria-pressed={ask(Preferences).packageManager === name()}
          onClick={() => emit(PackageManagerChosen, name())}
        >
          {name()}
        </button>
      )}
    </For>
  </div>
));

export const ForPackageManager = view<{ name: PackageManager; children: Children }>(({ ask }, { name, children }) => (
  <div hidden={ask(Preferences).packageManager !== name}>{children}</div>
));
