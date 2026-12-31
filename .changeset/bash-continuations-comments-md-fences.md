---
'@fuzdev/fuz_code': patch
---

fix: bash highlighting gets more words and comments right

- word characters right after an expansion, a string, or an escaped char, or after a line continuation that splits a word, are part of the word before them, so the `done` of `${x}done`, of `"a"done`, and of `$1\` with `done` on the next line is no keyword, and the `0` of `${1}0>f` is no file descriptor
- a positional parameter is one digit: `$10` is `$1` and a `0`, and `$1done` is `$1` and plain text
- a `#` starts a comment right after `;`, `|`, `&`, `<`, `>`, `(`, an opening backtick, or the `)` of a subshell or a `case` pattern (`(a)#c`). Inside `((…))`, `[[ … ]]`, and patterns like `!(#*)` it still takes a blank before it
- a `#` after an escaped blank (`a\ #b`) starts no comment
- a line continuation between `function` and the name keeps the name a function
