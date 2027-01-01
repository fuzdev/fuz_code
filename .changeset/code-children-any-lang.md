---
'@fuzdev/fuz_code': patch
---

fix: `Code` and `CodeHighlight` call their `children` snippet when `lang` is `null` or not registered too, as `CodeDiff` does

`Code` passes it the escaped text. Without a language, a non-breaking space now renders as a space, as it does in highlighted code.
