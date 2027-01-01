---
'@fuzdev/fuz_code': patch
---

fix: a diff pairs the removed and added lines of a change by the pairs of neighboring chars they share, which takes less time on most diffs, and longer on some large changes that were paired by position

- lines that share only scattered chars, like `return named;` and `throw new Error('no');`, no longer pair, so they get no emphasis
- re-indented lines pair with the lines they were, however deep the new indentation
- a large change, past about 35 lines a side, no longer pairs its lines by position. Past a few hundred, each line pairs only with lines near its own position in the change
- a pair of long lines with more than 512 changed chars is emphasized from its first difference to its last
