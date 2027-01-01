---
'@fuzdev/fuz_code': patch
---

fix: Svelte highlighting reads more attributes, blocks, and components as Svelte does

- a quoted attribute value ends outside its expressions (`class="{x ? "a" : "b"} c"`), `b={x}{y}` is one value, and an unquoted value ends before `/>`, `<`, and a backtick
- an attribute expression that starts with a regex (`b={/}/.test(c)}`) ends at its own brace
- `{#key}` is styled as a block, and `{:else  if}` as one keyword whatever its whitespace
- `{#each items as Item[] as item}` splits at the last `as`, `{#each items satisfies Item[] as item}` splits, and in a styler with no ts lexer `{#await p.then(f) then v}` splits at the `then` after the call
- `<script />` and `<style />` end at their tag, and `<Script>` and `<Style>` are components
- a line of many expressions whose `/` starts no regex takes linear time instead of quadratic
