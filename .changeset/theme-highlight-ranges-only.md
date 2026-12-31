---
'@fuzdev/fuz_code': minor
---

break: `theme_highlight.css` has only the `::highlight()` rules, so import it beside `theme.css` and not instead of it

A browser without the CSS Custom Highlight API ignored every color rule in the file, the ones for `CodeHighlight`'s HTML fallback included, because each listed a `::highlight()` too.
