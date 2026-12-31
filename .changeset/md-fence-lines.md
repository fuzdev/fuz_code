---
'@fuzdev/fuz_code': patch
---

fix: Markdown highlighting gets more fence lines right

- a fence closes at backticks with spaces or tabs after them
- a line that starts with a one-line triple-backtick code span opens no fence, and in a diff made from a patch's hunks it no longer makes the next hunk start inside one
