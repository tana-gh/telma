// The page that lists the articles.
import { For, view } from "telmajs/dom";
import { routes } from "./routes.ts";
import { Articles } from "./state.ts";

export default view(({ ask }) => (
  <>
    <h1 tabindex={-1} autofocus>
      Articles
    </h1>
    <ul>
      <For each={ask(Articles).items ?? []} key={(article) => article.id}>
        {(article) => (
          <li>
            <a href={routes.url("edit", { id: String(article().id) })}>{article().title}</a>
          </li>
        )}
      </For>
    </ul>
  </>
));
