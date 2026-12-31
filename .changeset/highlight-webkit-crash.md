---
'@fuzdev/fuz_code': patch
---

fix: `CodeHighlight` and `CodeTextarea` no longer crash the page in WebKit 26.5

`HighlightManager` registers the theme's highlights in the order of `highlight_priorities`, all with the same `priority`, and leaves them in `CSS.highlights` when they empty
