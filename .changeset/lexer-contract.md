---
'@fuzdev/fuz_code': minor
---

break: `TokenTypeRegistry` has no `info` method, so read `infos[id]`

A custom lexer no longer has to leave `lexer.pos` at the end of its window, or at the brace in `lex_to_brace`. Nothing read it.
