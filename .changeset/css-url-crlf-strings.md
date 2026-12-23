---
'@fuzdev/fuz_code': patch
---

fix: CSS highlighting no longer reads `/*` in an unquoted `url(/img/*.png)` as a comment that takes the rules after it, and CSS and JSON strings continue past an escaped CRLF as they do past an escaped LF
