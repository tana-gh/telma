import { bind } from "telmajs";
import { For, Show, view } from "telmajs/dom";
import { SearchIcon } from "./icons.tsx";
import { results, search, SearchDismissed, SearchRequested, selected, SelectionMoved } from "./scenarios.ts";
import { Query } from "./state.ts";

const MOVES: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export const SearchButton = view(({ emit }) => (
  <button type="button" class="search-button" aria-label="Search" title="Search" onClick={() => emit(SearchRequested)}>
    <SearchIcon />
    <span>Search</span>
    <kbd>Ctrl K</kbd>
  </button>
));

const Results = view(({ ask }) => (
  <div
    id="results"
    role="listbox"
    aria-label="Results"
    ref={(_, { watch }) =>
      watch(
        () => ask(selected)?.id,
        (id) => id && document.getElementById(id)?.scrollIntoView({ block: "nearest" }),
      )
    }
  >
    <For each={ask(results)} key={(found) => found.id}>
      {(found) => (
        <a
          id={found().id}
          role="option"
          tabindex={-1}
          aria-selected={ask(selected)?.id === found().id}
          href={found().url}
        >
          <strong>{found().title}</strong>
          <Show when={found().page}>{(page) => <small>{page()}</small>}</Show>
          <span>{found().excerpt}</span>
        </a>
      )}
    </For>
  </div>
));

const Status = view(({ ask }) => {
  const message = () => {
    const { step } = ask(search);
    if (step === "loading") return "Loading…";
    if (step === "failed") return "The search couldn't be loaded. Close it and try again.";
    if (!ask(Query).text.trim()) return "Type to search the documentation.";
    return ask(results).length ? "" : "Nothing was found.";
  };
  return (
    <p class="search-status" role="status">
      {message()}
    </p>
  );
});

export const SearchDialog = view(({ ask, emit }) => (
  <Show when={ask(search).step !== "closed"}>
    <dialog
      modal
      class="search"
      aria-label="Search"
      onCancel={() => emit(SearchDismissed)}
      onClick={(e) => {
        const { target, currentTarget } = e;
        // The dialog itself is hit only outside its contents. A link to where the reader already is moves nowhere.
        if (target === currentTarget || (target as Element).closest("a")) emit(SearchDismissed);
      }}
    >
      <div class="search-box">
        <input
          type="text"
          enterkeyhint="go"
          autofocus
          autocomplete="off"
          spellcheck={false}
          placeholder="Search"
          aria-label="Search"
          role="combobox"
          aria-expanded="true"
          aria-controls="results"
          aria-activedescendant={ask(selected)?.id}
          value={bind(Query, "text")}
          onKeydown={(e) => {
            if (e.isComposing) return;
            const by = MOVES[e.key];
            if (by) emit(SelectionMoved, by);
            // The same as clicking the link, so that its page is loaded beforehand.
            else if (e.key === "Enter") document.getElementById(ask(selected)?.id ?? "")?.click();
            else return;
            e.preventDefault();
          }}
        />
        <button type="button" onClick={() => emit(SearchDismissed)}>
          Close
        </button>
      </div>
      <Status />
      <Results />
    </dialog>
  </Show>
));
