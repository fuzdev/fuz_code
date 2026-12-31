---
'@fuzdev/fuz_code': patch
---

fix: in HTML and Svelte, a diff made from a patch's hunks (`create_diff_patch_source`, or `CodeDiff` with `hunks`) no longer takes a tag like `<style-guide>` for a `<style>`
