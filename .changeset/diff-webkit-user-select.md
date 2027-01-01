---
'@fuzdev/fuz_code': patch
---

fix: in WebKit, text copied from a diff leaves out the line numbers, elision summaries, and expand rows, and a page's select-all leaves out the text behind a `CodeTextarea`, without a build that adds the `-webkit-` prefix to the CSS
