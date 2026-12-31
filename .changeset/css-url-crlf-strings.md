---
'@fuzdev/fuz_code': patch
---

fix: CSS highlighting no longer loses the selectors and braces after an unquoted url that holds a `/*` (`url(/img/*.png)`) or an escaped `)` (`url(a\)b)`)
