// Views: what surrounds every page. The pages themselves are in list.tsx and edit.tsx.
import { Switch, view, type Children } from "telmajs/dom";
import { RouterView } from "telmajs/router";
import { RetryPressed } from "./messages.ts";
import { routes } from "./routes.ts";
import { fetching } from "./scenario.ts";

const Loading = view(() => <p role="status">Loading…</p>);

export const LayoutView = view(({ ask, emit }) => (
  <main>
    <Switch on={ask(fetching)}>
      {{
        loading: () => <Loading />,
        failed: () => (
          <>
            <p role="alert">Could not load</p>
            <button onClick={() => emit(RetryPressed)}>Try again</button>
          </>
        ),
        ready: () => <RouterView loading={<Loading />} />,
      }}
    </Switch>
  </main>
));

export const NotFoundView = view<{ children: Children }>((_, { children }) => (
  <>
    <h1 tabindex={-1} autofocus>
      {children}
    </h1>
    <p>
      <a href={routes.url("list")}>Back to list</a>
    </p>
  </>
));
