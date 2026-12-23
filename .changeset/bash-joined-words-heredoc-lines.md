---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting reads word characters right after an expansion, a string, or an escaped char as part of its word (`$1done`, `${1}0>f`), no longer starts a comment at a `#` after an escaped blank (`a\ #b`), no longer closes a heredoc on a line that a trailing backslash joined to the text before it, expands the rest of a heredoc line after a `${…}` that spans lines, and takes linear time on a long heredoc body with no `$`
