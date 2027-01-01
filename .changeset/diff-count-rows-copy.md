---
'@fuzdev/fuz_code': patch
---

fix: text copied from a diff leaves out its "N unchanged lines" rows with `elide: 'omit'` and between `hunks`, as it did with the other values of `elide`
