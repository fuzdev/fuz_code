---
'@fuzdev/fuz_code': patch
---

fix: highlighting keeps `=` in an unquoted HTML attribute value (`href=/x?a=1`), ends a Svelte attribute value outside its expressions (`class="{x ? "a" : "b"} c"`), keeps `b={x}{y}` as one Svelte value and ends an unquoted one before `/>`, splits `{#each items as Item[] as item}` at the last `as`, styles `{#key}` as a block and `{:else  if}` as one keyword whatever its whitespace, splits `{#await p.then(f) then v}` at the `then` after the call in a styler with no ts lexer, and no longer reads a Markdown line that starts with a one-line triple-backtick span as a fence
