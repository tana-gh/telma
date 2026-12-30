---
description: Turn your code into diagrams of its flows, and lists of what each message affects.
---

# Flow diagrams and effects

This analyzes your code without running it, and turns it into diagrams and lists. You can also see the diagrams in the [devtools](./devtools.md). The command prints everything as Markdown, including the list of effects.

```sh
npx telma flow src --out flow.md
```

- **Flow diagrams**: For each scenario, a Mermaid diagram of what leads to which step and which commands are sent. You can print them without installing `mermaid`, and view them on GitHub, for example.
- **Effects**: For each message, lists where it is sent, which scenarios wait for it, what state changes, and which views are affected. Input connected with `bind` is listed in the same way for each store.
- **Things to check**: Lists any `$.trySend` that isn't followed by `locked`, messages that are never sent, events that no scenario waits for, stores that can't be edited because there is no `editable`, and steps that nothing moves to.
- **Could not be read**: Places in the code that couldn't be analyzed, such as a destination that is computed. What is listed here is missing from the other results.

## Reading a diagram

This is the checkout scenario of [Logging in again](../examples/reauth.md), where the login can expire during a payment. Arrows are labeled `trigger [condition] / commands sent`. A dotted arrow is a move made on restore, or means staying in the same step. An arrow waiting for a condition on a value reads like "condition met [total >= goal]". The condition on an arrow that goes to `locked` says "refused".

```mermaid [Checkout with a login that can expire]
flowchart TD
  s0(["idle"])
  s3((("done")))
  subgraph g1["lock cart"]
    s1["paying<br/>run pay"]
    s2["reauth<br/>own loginForm<br/>call login"]
  end
  s0 -.->|"AddPressed / AddItem"| s0
  s0 -->|"CheckoutPressed"| s1
  s1 -->|"pay succeeded / ClearCart"| s3
  s1 -->|"pay failed [error instanceof SessionExpired]"| s2
  s1 -->|"pay failed [!(error instanceof SessionExpired)]"| s0
  s2 -->|"login ended in done"| s1
  s2 -->|"login ended in cancelled"| s0
```

- Long conditions are numbered and written below the diagram. If there are too many combinations, it says "complex condition".
- If an event is waited for in four or more steps, and in at least half of them, the diagram shows only some of its arrows and a table lists them all.
- The values of conditions aren't examined, so there may be arrows for combinations that never actually happen.
- A view that shows only values received as arguments, such as `item()`, isn't listed under "Views affected". The view that read the state with `ask` is.
- Only `import`s with relative paths are followed. Aliases such as `@/` aren't supported.
