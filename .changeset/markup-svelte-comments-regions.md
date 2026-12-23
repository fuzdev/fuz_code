---
'@fuzdev/fuz_code': patch
---

fix: HTML highlighting closes a comment at `<!-->`, `<!--->`, and `--!>` and keeps quotes in an unquoted attribute value (`onclick=alert('x')`), Svelte highlighting ends a self-closing `<script />` or `<style />` at its tag, reads `<Script>` and `<Style>` as components, ends an unquoted value at `<` and a backtick, reads an attribute expression that starts with a regex (`b={/}/.test(c)}`) to its own brace, and no longer slows down quadratically on a line of expressions whose `/` starts no regex, and diffs no longer take `<style-guide>` for a `<style>`
