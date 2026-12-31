---
'@fuzdev/fuz_code': patch
---

fix: in a `CodeDiff` with `elide="expand"` and a `children` snippet, revealing the last hidden lines of a region with a focused expand control moves focus to the next expand control, or else the previous one, instead of to the diff's root
