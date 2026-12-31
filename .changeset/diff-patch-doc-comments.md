---
'@fuzdev/fuz_code': patch
---

fix: in TS and JS, a hunk of a diff made from a patch (`create_diff_patch_source`, or `CodeDiff` with `hunks`) that starts inside a doc comment is highlighted as one
