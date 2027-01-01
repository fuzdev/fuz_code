---
'@fuzdev/fuz_code': patch
---

fix: in the split view of `CodeDiff`, a selection made with the mouse stays in the column it starts in, where it took in both and copied each unchanged line twice

Each split cell has the class of its side, `diff_a` or `diff_b`.
