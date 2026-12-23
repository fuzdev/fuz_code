---
'@fuzdev/fuz_code': patch
---

fix: `CodeDiff` moves focus to the next expand control, else the previous one, when a `children` snippet re-renders the rows, `CodeTextarea` keeps its highlights aligned below a word longer than the line and shows its `placeholder`, and `svelte_preprocess_fuz_code` no longer reuses the rows of `{Infinity}` for `{-Infinity}` in `context_lines` and `max_cost`
