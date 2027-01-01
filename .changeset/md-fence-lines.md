---
'@fuzdev/fuz_code': patch
---

fix: Markdown highlighting finds fences by CommonMark's rules

- a fence can be in a list item, indented up to three spaces, or made of tildes, and its info word can have blanks before it
- a fence closes at a marker with spaces or tabs after it, indented up to three spaces. In a list item, one that never closes ends with the item
- a line that starts with a one-line triple-backtick code span opens no fence
- a diff made from a patch's hunks finds the same fences, so a hunk that starts inside one in a list is styled as its code
- in such a diff, a bare fence right after a line of text closes one opened above the hunk, unless the hunk's next fence is bare too and no blank line follows it

Fences in a blockquote, or on the same line as a list marker, are still text.
