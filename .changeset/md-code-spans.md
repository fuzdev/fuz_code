---
'@fuzdev/fuz_code': patch
---

fix: Markdown highlighting finds code spans where CommonMark does

- a span can cross the lines of its paragraph, list item, or blockquote, so the text after one that wraps is no longer styled as code
- a span closes at a run of as many backticks as opened it (``` ``a`b`` ```), and an escaped backtick opens none
- emphasis no longer closes inside a code span
