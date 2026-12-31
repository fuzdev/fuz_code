---
'@fuzdev/fuz_code': patch
---

fix: `svelte_preprocess_fuz_code` compiles two more usages to the right content

- a ternary's condition keeps its grouping, so `content={(a ? b : c) ? 'x' : 'y'}` picks the right string
- a `CodeDiff` with `{-Infinity}` as its `context_lines` or `max_cost` no longer gets the rows of the same diff with `{Infinity}`
