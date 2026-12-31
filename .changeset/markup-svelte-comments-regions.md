---
'@fuzdev/fuz_code': patch
---

fix: HTML highlighting, in Markdown too, ends comments and unquoted attribute values where HTML does

- a comment closes at `<!-->`, `<!--->`, and `--!>`
- an unquoted attribute value keeps its `=` and quotes (`href=/x?a=1`, `onclick=alert('x')`)
