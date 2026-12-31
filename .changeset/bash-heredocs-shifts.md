---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting gets more heredocs right

- `<<` in `((…))` and `$((…))` is a shift, not a heredoc that takes the lines after it
- the delimiter is the whole word (`<<EOF-1`, `<<'EOF-1'`, `<<\EOF`, `<<$$'q'`), and an empty line closes `<<''`
- a delimiter indented by spaces doesn't close `<<-`, and one on a line that a trailing backslash joined to the text before it doesn't close an unquoted heredoc
- `\$z` in a heredoc is no variable, and variables after a `${…}` that spans lines are styled
- with CRLF line endings, the `heredoc` token holds the opener, as with LF
