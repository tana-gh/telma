---
description: How long updates take, which browsers work, and what Telma does not support yet.
---

# Performance and limitations

## Performance

These are medians in milliseconds, measured in Chrome with a production build. The layout and painting that follow aren't included.

| A table with three dynamic parts per row | 1,000 rows | 5,000 rows |
|---|---|---|
| Create | 3.2 | 22.1 |
| Add 1 row at the top | 0.6 | 3.3 |
| Remove 1 row | 0.3 | 2.3 |
| Swap 2 rows | 0.5 | 3.6 |
| Change 1 row | 0.2 | 2.3 |
| Change the selection | 0.2 | 1.3 |
| Unrelated change | 0.0 | 0.0 |
| Delete all | 2.1 | 11.3 |

| 1,000 scenarios run by `callEach`, each with its own store | Time |
|---|---|
| Start all | 10.6 |
| Move all to another step at once | 11.7 |
| Move 1 | 1.5 |
| Unrelated change | 0.2 |

| The table with 1,000 rows, on the server | Time |
|---|---|
| Make the HTML | 2.9 |
| Take it over in the browser | 2.2 |

The numbers depend on your environment. Measure them again with `pnpm bench` in the Telma repository.

With long lists, the browser's layout can take more time than Telma itself. The CSS property `content-visibility: auto` skips layout for rows that are off screen. See [the style sheet of the board example](https://github.com/tana-gh/telma/blob/main/examples/board/style.css).

## Browsers

Telma is tested in current versions of Chrome, Firefox and WebKit, the engine of Safari. Its code is ES2024, and nothing is added to make it work in older browsers.

## Limitations

Rendering on the server doesn't support the following yet.

- Sending the HTML a little at a time (streaming)
- Setting the attributes of `<html>` and `<body>`, such as `lang`, from the state
