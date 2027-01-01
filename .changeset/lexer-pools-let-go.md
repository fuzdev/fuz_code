---
'@fuzdev/fuz_code': patch
---

fix: lexing one very deeply nested TS or bash text no longer holds its memory for the life of the process, over 100 bytes for each char
