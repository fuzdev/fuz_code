---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting reads `<<` in `((…))` and `$((…))` as a shift instead of a heredoc that swallows the lines after it, takes a heredoc's whole delimiter word (`<<EOF-1`, `<<'EOF-1'`, `<<\EOF`), no longer closes `<<-` on a delimiter indented by spaces, leaves `\$z` in a heredoc unstyled, and reads `$10` as `$1` and a `0`
