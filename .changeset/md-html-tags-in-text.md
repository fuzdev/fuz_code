---
'@fuzdev/fuz_code': patch
---

fix: Markdown and HTML highlighting take less text for tags

- in Markdown, a `<script>`, `<style>`, `<title>`, or `<textarea>` after other text on its line is only a tag, and no longer takes the lines after it
- a tag name starts with an ASCII letter, so `a <- b` and `<_a>` are text. XML and Svelte are unchanged
